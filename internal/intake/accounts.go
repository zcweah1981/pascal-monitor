package intake

import (
	"crypto/pbkdf2"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"errors"
	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

// Existing device workspaces remain inaccessible until explicitly provisioned.
const consoleSchema = `
CREATE TABLE accounts (
 name TEXT PRIMARY KEY, salt TEXT NOT NULL, verifier BLOB NOT NULL,
 activation BLOB UNIQUE, deadline INTEGER NOT NULL DEFAULT 0);
CREATE TABLE spaces (id TEXT PRIMARY KEY, title TEXT NOT NULL);
CREATE TABLE members (
 space TEXT REFERENCES spaces, name TEXT REFERENCES accounts,
 role TEXT NOT NULL CHECK(role IN ('owner','admin','viewer')), PRIMARY KEY(space,name));
CREATE UNIQUE INDEX owner_per_space ON members(space) WHERE role='owner';
CREATE TABLE sessions (id BLOB PRIMARY KEY, name TEXT NOT NULL REFERENCES accounts, expires INTEGER NOT NULL);
CREATE TABLE joins (
 space TEXT REFERENCES spaces, name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','viewer')),
 issuer TEXT NOT NULL, code BLOB NOT NULL UNIQUE, expires INTEGER NOT NULL, PRIMARY KEY(space,name));
CREATE TABLE audit (
 id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, space TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL);
CREATE INDEX audit_by_space ON audit(space,id);
ALTER TABLE invitations ADD COLUMN issuer TEXT NOT NULL DEFAULT '';
PRAGMA user_version=2;`

var username = regexp.MustCompile(`^[a-z0-9][a-z0-9_.-]{2,39}$`)
var unauth = errors.New("authorization required")
var conflict = errors.New("conflict")

const sessionLife = 12 * time.Hour

type input struct {
	connection  string
	WebCheck    *webCheckSpec
	Ports       []agent.Endpoint `json:"ports,omitempty"`
	verified    map[string]*hostedPreview
	Draft       *deskDraft
	Sites       []webSelection `json:"sites,omitempty"`
	Expected    int64          `json:"expected,omitempty"`
	Access      *hostedAccess
	Assertion   *httpAssertion
	Resources   []string
	Hosts       []string
	Group       string
	Tags        []string
	Version     int64 `json:"version,omitempty"`
	Overrides   overrides
	Cursor      int64
	Policy      *policy
	Destination *channels
	JobID       string   `json:"jobId"`
	Operation   string   `json:"operation"`
	Target      string   `json:"target"`
	Source      string   `json:"source"`
	Digest      string   `json:"digest"`
	Space       string   `json:"space"`
	Name        string   `json:"name"`
	Title       string   `json:"title"`
	Standalone  bool     `json:"standalone,omitempty"`
	NewProject  string   `json:"newProject,omitempty"`
	Password    string   `json:"password"`
	NewPassword string   `json:"newPassword"`
	Code        string   `json:"code"`
	Role        string   `json:"role"`
	Host        string   `json:"host"`
	Revision    int64    `json:"revision"`
	Choices     []choice `json:"choices,omitempty"`
	PreviewID   string   `json:"previewId,omitempty"`
	Generation  int64    `json:"generation,omitempty"`
}

func audit(tx *sql.Tx, now int64, user, space, action, target string) error {
	_, err := tx.Exec("INSERT INTO audit(at,actor,space,action,target) VALUES(?,?,?,?,?)", now, user, space, action, target)
	return err
}

func validTitle(title string) bool {
	return strings.TrimSpace(title) != "" && utf8.RuneCountInString(title) <= 48 && !strings.ContainsAny(title, "\r\n\x00")
}

func newSpace(tx *sql.Tx, title, user string) (string, error) {
	if !validTitle(title) {
		return "", badBody
	}
	id := "ws-" + secret()[:24]
	if _, err := tx.Exec("INSERT INTO spaces(id,title) VALUES(?,?)", id, title); err != nil {
		return "", err
	}
	_, err := tx.Exec("INSERT INTO members VALUES(?,?,'owner')", id, user)
	return id, err
}

// OwnerCode is available only from the local CLI. Recovery invalidates all sessions.
func (db *Store) OwnerCode(user, title string, recoverOwner bool) (string, error) {
	if !username.MatchString(user) || !validTitle(title) {
		return "", badBody
	}
	tx, err := db.Begin()
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var space string
	if recoverOwner {
		err = tx.QueryRow("SELECT space FROM members JOIN spaces ON id=space WHERE name=? AND role='owner' AND title=?", user, title).Scan(&space)
		if err != nil {
			return "", err
		}
		if _, err = tx.Exec("DELETE FROM sessions WHERE name=?", user); err != nil {
			return "", err
		}
	} else {
		var n int
		if err = tx.QueryRow("SELECT count(*) FROM accounts").Scan(&n); err != nil {
			return "", err
		}
		if n != 0 {
			return "", conflict
		}
		if _, err = tx.Exec("INSERT INTO accounts(name,salt,verifier) VALUES(?,'',?)", user, []byte{}); err != nil {
			return "", err
		}
		space, err = newSpace(tx, title, user)
		if err != nil {
			return "", err
		}
	}
	code := secret()
	now := db.now()
	if _, err = tx.Exec("UPDATE accounts SET salt='',verifier=?,activation=?,deadline=? WHERE name=?", []byte{}, digest(code), now.Add(7*24*time.Hour).Unix(), user); err != nil {
		return "", err
	}
	if err = audit(tx, now.Unix(), "local", space, "owner-code", user); err != nil {
		return "", err
	}
	return code, tx.Commit()
}

func passwordKey(password, salt string) ([]byte, error) {
	return pbkdf2.Key(sha256.New, password, []byte(salt), 600000, 32)
}

func validPassword(p string) bool {
	return utf8.RuneCountInString(p) >= 12 && len(p) <= 256 && strings.TrimSpace(p) != ""
}

// Perform the expensive derivation outside the single SQLite connection.
// Recheck the verifier, invitation and session inside the write transaction.
func (db *Store) authenticate(op, session string, in input) (string, error) {
	if !validPassword(in.Password) {
		return "", badBody
	}
	if op == "password" {
		if !validPassword(in.NewPassword) || in.Password == in.NewPassword {
			return "", badBody
		}
		if err := db.QueryRow("SELECT name FROM sessions WHERE id=? AND expires>?", digest(session), db.now().Unix()).Scan(&in.Name); err != nil {
			return "", err
		}
	}
	if !username.MatchString(in.Name) {
		return "", badBody
	}
	var salt string
	var stored []byte
	err := db.QueryRow("SELECT salt,verifier FROM accounts WHERE name=?", in.Name).Scan(&salt, &stored)
	missing := errors.Is(err, sql.ErrNoRows)
	if err != nil && !missing {
		return "", err
	}
	setup := salt == ""
	if setup {
		salt = secret()
	}
	key, err := passwordKey(in.Password, salt)
	if err != nil {
		return "", err
	}
	if !setup && subtle.ConstantTimeCompare(stored, key) != 1 {
		return "", unauth
	}
	if setup && (op != "login" || len(in.Code) != 64) {
		return "", unauth
	}
	nextSalt := secret()
	var next []byte
	if op == "password" {
		next, err = passwordKey(in.NewPassword, nextSalt)
		if err != nil {
			return "", err
		}
	}
	tx, err := db.Begin()
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	now := db.now()
	space := ""
	switch {
	case setup && !missing:
		err = tx.QueryRow("UPDATE accounts SET salt=?,verifier=?,activation=NULL,deadline=0 WHERE name=? AND activation=? AND deadline>? RETURNING name", salt, key, in.Name, digest(in.Code), now.Unix()).Scan(&in.Name)
		if err != nil {
			return "", err
		}
	case op == "login" && in.Code != "":
		var role string
		err = tx.QueryRow("DELETE FROM joins WHERE name=? AND code=? AND expires>? RETURNING space,role", in.Name, digest(in.Code), now.Unix()).Scan(&space, &role)
		if err != nil {
			return "", err
		}
		if missing {
			if _, err = tx.Exec("INSERT INTO accounts(name,salt,verifier) VALUES(?,?,?)", in.Name, salt, key); err != nil {
				return "", err
			}
		}
		if _, err = tx.Exec("INSERT INTO members VALUES(?,?,?)", space, in.Name, role); err != nil {
			return "", err
		}
	}
	if err = tx.QueryRow("SELECT name FROM accounts WHERE name=? AND salt=? AND verifier=?", in.Name, salt, key).Scan(&in.Name); err != nil {
		return "", err
	}
	if op == "password" {
		if err = tx.QueryRow("SELECT name FROM sessions WHERE id=? AND name=? AND expires>?", digest(session), in.Name, now.Unix()).Scan(&in.Name); err != nil {
			return "", err
		}
		if _, err = tx.Exec("UPDATE accounts SET salt=?,verifier=? WHERE name=?", nextSalt, next, in.Name); err != nil {
			return "", err
		}
		if _, err = tx.Exec("DELETE FROM sessions WHERE name=?", in.Name); err != nil {
			return "", err
		}
	}
	if _, err = tx.Exec("DELETE FROM sessions WHERE expires<=? OR id=?", now.Unix(), digest(session)); err != nil {
		return "", err
	}
	token := secret()
	if _, err = tx.Exec("INSERT INTO sessions VALUES(?,?,?)", digest(token), in.Name, now.Add(sessionLife).Unix()); err != nil {
		return "", err
	}
	if err = audit(tx, now.Unix(), in.Name, space, op, in.Name); err != nil {
		return "", err
	}
	return token, tx.Commit()
}
