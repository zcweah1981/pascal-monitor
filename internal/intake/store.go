// Package intake accepts outbound Agent connections. It never executes host operations.
package intake

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"sync/atomic"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
	"github.com/zcweah1981/pascal-monitor/internal/hosting"
)

type Store struct {
	readyReader   *sql.DB
	hostingClient hosting.Client
	*sql.DB
	dir                    string
	postgres               bool
	backed, checked        atomic.Int64
	backupError            atomic.Value
	now                    func() time.Time
	channels               map[string]channels
	channelKey             []byte
	lastPrune, rdapRefresh int64
	registries             map[string]string
}

var invalid = errors.New("invalid intake request")
var stale = errors.New("stale snapshot")

// A graph is an immutable discovery proposal, not a set of active monitors.
// Keep the original validated snapshot and the derived graph together.
const schema = `
CREATE TABLE invitations(
 workspace TEXT NOT NULL, host TEXT NOT NULL, code BLOB UNIQUE NOT NULL, expires INTEGER NOT NULL,
 PRIMARY KEY(workspace,host));
CREATE TABLE devices(
 workspace TEXT NOT NULL, host TEXT NOT NULL, credential BLOB UNIQUE, paired INTEGER NOT NULL, heartbeat INTEGER,
 PRIMARY KEY(workspace,host));
CREATE TABLE scans(
 workspace TEXT NOT NULL, host TEXT NOT NULL, revision INTEGER NOT NULL,
 collected INTEGER NOT NULL, received INTEGER NOT NULL, snapshot BLOB NOT NULL, topology BLOB NOT NULL,
 PRIMARY KEY(workspace,host,revision),
 FOREIGN KEY(workspace,host) REFERENCES devices(workspace,host));
PRAGMA user_version=1;`

func sqliteFile(file string) url.URL {
	u := url.URL{Scheme: "file", Path: filepath.ToSlash(file)}
	if runtime.GOOS == "windows" {
		u.Path = "/" + u.Path
	}
	return u
}

func Open(dir string) (*Store, error) {
	dir, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	st, err := os.Lstat(dir)
	if err != nil || !st.IsDir() || runtime.GOOS != "windows" && st.Mode().Perm()&0077 != 0 {
		return nil, invalid
	}
	if _, err = os.Lstat(filepath.Join(dir, "postgres.id")); !os.IsNotExist(err) {
		return nil, invalid
	}
	file := filepath.Join(dir, "intake.sqlite")
	f, err := os.OpenFile(file, os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	f.Close()
	st, err = os.Lstat(file)
	if err != nil || !st.Mode().IsRegular() || runtime.GOOS != "windows" && st.Mode().Perm()&0077 != 0 {
		return nil, invalid
	}
	u := sqliteFile(file)
	u.RawQuery = "_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)&_txlock=immediate"
	db := sql.OpenDB(&sqliteConnector{dsn: u.String()})
	db.SetMaxOpenConns(1)
	if err = migrate(db); err != nil {
		db.Close()
		return nil, err
	}
	// Monitoring and retention share the sole writer. Readiness must still read
	// committed data while a background transaction owns that connection.
	u.RawQuery = "mode=ro&_pragma=query_only(1)&_pragma=busy_timeout(800)"
	reader := sql.OpenDB(&sqliteConnector{dsn: u.String()})
	reader.SetMaxOpenConns(1)
	return &Store{DB: db, readyReader: reader, now: time.Now, dir: dir}, nil
}

func (db *Store) Close() error {
	if db.readyReader != nil {
		return errors.Join(db.readyReader.Close(), db.DB.Close())
	}
	return db.DB.Close()
}

// Open limits SQLite to one connection. Change FK mode outside the
// transaction only for the table rebuild, then verify before commit.
func migrate(db *sql.DB) (err error) {
	var old int
	if err = db.QueryRow("PRAGMA user_version").Scan(&old); err != nil {
		return err
	}
	if old < 12 {
		if _, err = db.Exec("PRAGMA foreign_keys=OFF; PRAGMA legacy_alter_table=ON"); err != nil {
			return err
		}
		defer func() {
			_, restore := db.Exec("PRAGMA legacy_alter_table=OFF; PRAGMA foreign_keys=ON")
			if err == nil {
				err = restore
			}
		}()
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var version int
	if err = tx.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		return err
	}
	switch version {
	case 0:
		if _, err = tx.Exec(schema); err != nil {
			return err
		}
		fallthrough
	case 1:
		if _, err = tx.Exec(consoleSchema); err != nil {
			return err
		}
		fallthrough
	case 2:
		if _, err = tx.Exec(catalogSchema); err != nil {
			return err
		}
		fallthrough
	case 3:
		if _, err = tx.Exec(taskSchema); err != nil {
			return err
		}
		fallthrough
	case 4:
		if _, err = tx.Exec(monitorSchema); err != nil {
			return err
		}
		fallthrough
	case 5:
		if _, err = tx.Exec(policySchema); err != nil {
			return err
		}
		fallthrough
	case 6:
		if _, err = tx.Exec(workbenchSchema); err != nil {
			return err
		}
		fallthrough
	case 7:
		if _, err = tx.Exec(stabilitySchema); err != nil {
			return err
		}
		fallthrough
	case 8:
		if _, err = tx.Exec(fleetSchema + probeSchema); err != nil {
			return err
		}
		fallthrough
	case 9:
		if _, err = tx.Exec(rescanSchema); err != nil {
			return err
		}
		fallthrough
	case 10:
		if _, err = tx.Exec(lifecycleSchema + "PRAGMA user_version=11;"); err != nil {
			return err
		}
		fallthrough
	case 11:
		if _, err = tx.Exec(webSchema); err != nil {
			return err
		}
		var broken int
		if err = tx.QueryRow("SELECT EXISTS(SELECT 1 FROM pragma_foreign_key_check)").Scan(&broken); err != nil {
			return err
		}
		if broken != 0 {
			return invalid
		}
		fallthrough
	case 12:
		if _, err = tx.Exec(assertionSchema + "PRAGMA user_version=13;"); err != nil {
			return err
		}
		fallthrough
	case 13:
		if _, err = tx.Exec(hostedSchema + "PRAGMA user_version=14;"); err != nil {
			return err
		}
		fallthrough
	case 14:
		if _, err = tx.Exec(jobSchema + "PRAGMA user_version=15;"); err != nil {
			return err
		}
		fallthrough
	case 15:
		if err = migratePlatforms(tx); err != nil {
			return err
		}
		if _, err = tx.Exec("PRAGMA user_version=16"); err != nil {
			return err
		}
		fallthrough
	case 16:
		if _, err = tx.Exec(environmentSchema + "PRAGMA user_version=17;"); err != nil {
			return err
		}
		fallthrough
	case 17:
		if _, err = tx.Exec(deskSchema + "PRAGMA user_version=18;"); err != nil {
			return err
		}
		fallthrough
	case 18:
		if _, err = tx.Exec(gapSchema + "PRAGMA user_version=19;"); err != nil {
			return err
		}
		fallthrough
	case 19:
	default:
		return invalid
	}
	if version < 8 {
		if err = seedVersions(tx); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func secret() string {
	var b [32]byte
	rand.Read(b[:])
	return hex.EncodeToString(b[:])
}

func digest(s string) []byte {
	h := sha256.Sum256([]byte(s))
	return h[:]
}

func (db *Store) Invite(space, host string) (string, error) {
	tx, err := db.Begin()
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	code, err := issueCode(tx, space, host, "", db.now())
	if err != nil {
		return "", err
	}
	return code, tx.Commit()
}

func issueCode(db *sql.Tx, space, host, issuer string, now time.Time) (string, error) {
	if !discovery.ValidIdentifier(space) || !discovery.ValidIdentifier(host) {
		return "", invalid
	}
	code := secret()
	_, err := db.Exec("DELETE FROM invitations WHERE expires<=?", now.Unix())
	if err != nil {
		return "", err
	}
	// A cancelled or expired invitation must not label a later, unrelated host.
	if _, err = db.Exec(`DELETE FROM host_profiles WHERE space=? AND host=?
 AND NOT EXISTS(SELECT 1 FROM devices WHERE workspace=space AND host=host_profiles.host)
 AND NOT EXISTS(SELECT 1 FROM invitations WHERE workspace=space AND host=host_profiles.host)`, space, host); err != nil {
		return "", err
	}
	_, err = db.Exec(`INSERT INTO invitations(workspace,host,code,expires,issuer) VALUES(?,?,?,?,?)
 ON CONFLICT(workspace,host) DO UPDATE SET code=excluded.code,expires=excluded.expires,issuer=excluded.issuer`, space, host, digest(code), now.Add(5*time.Minute).Unix(), issuer)
	if err != nil {
		return "", err
	}
	return code, nil
}

func (db *Store) Revoke(space, host string) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = revokeDevice(tx, space, host); err != nil {
		return err
	}
	return tx.Commit()
}

// Extend the v5 credential boundary to native service checks without replacing
// existing database triggers.
func resetUnits(tx *sql.Tx, space, host string) error {
	now := time.Now().Unix()
	const keys = `SELECT c.resource FROM checks c JOIN resources r ON r.space=c.space AND r.key=c.resource WHERE c.space=? AND r.host=? AND c.kind='systemd'`
	if _, e := tx.Exec("UPDATE incidents SET phase='disabled',ended=? WHERE space=? AND ended=0 AND resource IN ("+keys+")", now, space, space, host); e != nil {
		return e
	}
	_, e := tx.Exec("UPDATE checks SET since=? WHERE space=? AND kind='systemd' AND resource IN ("+keys+")", now+1, space, space, host)
	return e
}
func revokeDevice(tx *sql.Tx, space, host string) error {
	if _, err := tx.Exec("DELETE FROM invitations WHERE workspace=? AND host=?", space, host); err != nil {
		return err
	}
	if _, err := tx.Exec("UPDATE devices SET credential=NULL WHERE workspace=? AND host=?", space, host); err != nil {
		return err
	}
	return resetUnits(tx, space, host)
}

func (db *Store) pair(host, code string) (string, error) {
	tx, err := db.Begin()
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var space string
	now := db.now().Unix()
	err = tx.QueryRow("DELETE FROM invitations WHERE code=? AND host=? AND expires>? RETURNING workspace", digest(code), host, now).Scan(&space)
	if err != nil {
		return "", err
	}
	token := secret()
	_, err = tx.Exec(`INSERT INTO devices VALUES(?,?,?,?,NULL)
 ON CONFLICT(workspace,host) DO UPDATE SET credential=excluded.credential,paired=excluded.paired,heartbeat=NULL`, space, host, digest(token), now)
	if err != nil {
		return "", err
	}
	if err = resetUnits(tx, space, host); err != nil {
		return "", err
	}
	return token, tx.Commit()
}

type Status struct {
	Workspace string             `json:"workspace"`
	Host      string             `json:"host"`
	State     string             `json:"state"`
	Heartbeat int64              `json:"heartbeat,omitempty"`
	Revision  int                `json:"revision"`
	Received  int64              `json:"received,omitempty"`
	Topology  *discovery.Preview `json:"topology,omitempty"`
}

func (db *Store) Status(space, host string, revision int) (Status, error) {
	s := Status{Workspace: space, Host: host}
	var revoked bool
	err := db.QueryRow("SELECT credential IS NULL,coalesce(heartbeat,0) FROM devices WHERE workspace=? AND host=?", space, host).Scan(&revoked, &s.Heartbeat)
	if err != nil {
		return s, err
	}
	s.State = deviceState(revoked, s.Heartbeat, db.now().Unix())
	var graph []byte
	err = db.QueryRow(`SELECT revision,received,topology FROM scans WHERE workspace=? AND host=? AND (?=0 OR revision=?) ORDER BY revision DESC LIMIT 1`, space, host, revision, revision).Scan(&s.Revision, &s.Received, &graph)
	if errors.Is(err, sql.ErrNoRows) && revision == 0 {
		return s, nil
	}
	if err != nil {
		return s, err
	}
	err = json.Unmarshal(graph, &s.Topology)
	return s, err
}

func (db *Store) save(token string, s discovery.Snapshot) (int, error) {
	now := db.now()
	if age := now.Sub(s.CollectedAt); age > 5*time.Minute || age < -30*time.Second {
		return 0, stale
	}
	graph, err := discovery.Classify(s)
	if err != nil {
		return 0, invalid
	}
	tx, err := db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	var space, host string
	if err = tx.QueryRow("SELECT workspace,host FROM devices WHERE credential=?", digest(token)).Scan(&space, &host); err != nil {
		return 0, err
	}
	if host != s.Host {
		return 0, invalid
	}
	var rev int
	var last int64
	var previous []byte
	err = tx.QueryRow("SELECT revision,collected,snapshot FROM scans WHERE workspace=? AND host=? ORDER BY revision DESC LIMIT 1", space, host).Scan(&rev, &last, &previous)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return 0, err
	}
	collected := s.CollectedAt.UnixNano()
	// Store capture time separately so identical periodic scans share one revision.
	payload, err := scanPayload(s)
	if err != nil {
		return 0, err
	}
	same := bytes.Equal(previous, payload)
	// Older releases stored Docker enumeration order verbatim.
	var prior discovery.Snapshot
	if !same && rev > 0 {
		if err = json.Unmarshal(previous, &prior); err != nil {
			return 0, err
		}
		canonical, err := scanPayload(prior)
		if err != nil {
			return 0, err
		}
		same = bytes.Equal(canonical, payload)
	}
	if collected < last || collected == last && !same {
		return 0, stale
	}
	if collected == last {
		return rev, nil
	}
	// Identical fresh captures reuse the revision and clear FirstSeen.
	// A replay already returned above and cannot promote a container.
	if !same {
		seen := map[string]bool{}
		for _, v := range prior.Services {
			seen[v.Instance] = true
		}
		for i, n := range graph.Candidates {
			if n.Kind == "container" && n.Evidence == "no-compose-labels" && !n.Recommended && n.Instance != "" && !seen[n.Instance] {
				graph.Candidates[i].FirstSeen = true
			}
		}
	}
	topology, err := json.Marshal(graph)
	if err != nil {
		return 0, err
	}
	if same {
		_, err = tx.Exec("UPDATE scans SET collected=?,received=?,topology=? WHERE workspace=? AND host=? AND revision=?", collected, now.Unix(), topology, space, host, rev)
	} else {
		rev++
		_, err = tx.Exec("INSERT INTO scans VALUES(?,?,?,?,?,?,?)", space, host, rev, collected, now.Unix(), payload, topology)
	}
	if err != nil {
		return 0, err
	}
	// An old or replayed snapshot must not satisfy a later request. A fresh
	// observation with unchanged content does, without creating a revision.
	if _, err = tx.Exec(`UPDATE scan_requests SET awaiting=0,
 completed=CASE WHEN requested_ns/1000000000>? AND requested_ns<=? THEN ? ELSE 0 END,revision=?
 WHERE space=? AND host=? AND completed=0 AND (awaiting=1 OR requested_ns/1000000000>?)`,
		now.Unix()-rescanTTL, collected, now.Unix(), rev, space, host, now.Unix()-rescanTTL); err != nil {
		return 0, err
	}
	return rev, tx.Commit()
}
