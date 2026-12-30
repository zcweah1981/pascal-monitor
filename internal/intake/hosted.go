package intake

import (
	"context"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"github.com/zcweah1981/pascal-monitor/internal/hosting"
	"slices"
	"time"
)

const hostedSchema = `CREATE TABLE hosted_apps(
 space TEXT NOT NULL, id TEXT NOT NULL, project TEXT NOT NULL, provider TEXT NOT NULL,
 identity TEXT NOT NULL, sealed BYTEA NOT NULL, snapshot BYTEA NOT NULL,
 checked BIGINT NOT NULL, attempted BIGINT NOT NULL, issue TEXT NOT NULL,
 PRIMARY KEY(space,id),UNIQUE(space,identity),
 FOREIGN KEY(space,project) REFERENCES projects(space,id));`

type hostedAccess = hosting.Access
type hostedApp struct {
	ID, Project, Provider, Issue string
	Checked, Attempted           int64
	Snapshot                     hosting.Snapshot
}
type hostedPreview struct {
	bound    string
	Digest   string `json:",omitempty"`
	Choices  []hosting.Choice
	Snapshot *hosting.Snapshot
	Issue    string
}

func readHosted(tx *sql.Tx, space string, c *catalog, now int64) error {
	return scanRows(tx, "SELECT id,project,provider,snapshot,checked,attempted,issue FROM hosted_apps WHERE space=? ORDER BY provider,id", func(row *sql.Rows) error {
		var app hostedApp
		var raw []byte
		if e := row.Scan(&app.ID, &app.Project, &app.Provider, &raw, &app.Checked, &app.Attempted, &app.Issue); e != nil {
			return e
		}
		if e := json.Unmarshal(raw, &app.Snapshot); e != nil {
			return e
		}
		if app.Issue == "" && now-app.Checked > 600 {
			app.Issue = "stale"
		}
		c.Hosted = append(c.Hosted, app)
		return nil
	}, space)
}
func hostedAAD(space, id string) []byte { return []byte("hosted\x00" + space + "\x00" + id) }
func (db *Store) openAccess(space, id string, sealed []byte) (hosting.Access, error) {
	var a hosting.Access
	box, e := db.box()
	if e != nil {
		return a, e
	}
	b, e := box.Open(nil, nil, sealed, hostedAAD(space, id))
	if e != nil || json.Unmarshal(b, &a) != nil || !a.Valid() {
		return a, invalid
	}
	return a, nil
}
func hostedIssue(e error) string {
	switch e {
	case nil:
		return ""
	case hosting.Denied:
		return "denied"
	case hosting.Limited:
		return "limited"
	case hosting.Missing:
		return "missing"
	default:
		return "unavailable"
	}
}

// Renewal changes only the token. Resolve provider scope and environment from
// the saved binding before sending the new token to a provider.
func (db *Store) renewalTarget(tx *sql.Tx, in *input) error {
	if in.Access == nil || in.Access.Scope != "" || in.Operation != "" || in.Source != "" || in.Access.Provider == "database" {
		return badBody
	}
	var raw, sealed []byte
	err := tx.QueryRow(`SELECT snapshot,sealed FROM hosted_apps WHERE space=? AND project=? AND id=? AND provider=?
 AND EXISTS(SELECT 1 FROM spaces WHERE id=? AND generation=?)`, in.Space, in.Name, in.Target, in.Access.Provider, in.Space, in.Generation).Scan(&raw, &sealed)
	if err == sql.ErrNoRows {
		return conflict
	}
	if err != nil {
		return err
	}
	a, err := db.openAccess(in.Space, in.Target, sealed)
	if err != nil {
		return err
	}
	var snap hosting.Snapshot
	if a.Provider != in.Access.Provider || json.Unmarshal(raw, &snap) != nil {
		return conflict
	}
	in.Group = snap.Alias
	in.connection = snap.Connection
	a.Token = in.Access.Token
	in.Access = &a
	in.Source, in.Target, in.Operation = in.Target, snap.ID, snap.Env
	return nil
}

// No database lock is held while contacting providers. Recheck session and role before returning data.
func (db *Store) connectHosted(o *overview, op, session string, in input) error {
	if in.Access == nil || !in.Access.Valid() {
		return badBody
	}
	ctx, cancel := context.WithTimeout(context.Background(), 14*time.Second)
	defer cancel()
	v := db.fetchHosted(ctx, o.Space, op, in)
	tx, e := db.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	now := db.now().Unix()
	var gen int64
	if e = tx.QueryRow(`SELECT w.generation,m.role FROM spaces w JOIN members m ON m.space=w.id JOIN sessions s ON m.name=s.name WHERE w.id=? AND m.role IN ('owner','admin') AND s.id=? AND s.expires>? AND s.name=?`, o.Space, digest(session), now, o.User).Scan(&gen, &o.Role); e != nil {
		return e
	}
	o.Hosted = v
	if op == "desk-refresh" || op == "desk-add" && v.Issue == "" {
		if e = db.deskAction(tx, o, op, in, now); e != nil {
			return e
		}
		return tx.Commit()
	}
	if op != "hosted-bind" && op != "hosted-renew" || v.Issue != "" {
		return nil
	}
	if gen != in.Generation {
		return conflict
	}
	if e = db.bindHosted(tx, o, op, in, v, now); e != nil {
		return e
	}
	return tx.Commit()
}
func (db *Store) fetchHosted(ctx context.Context, space, op string, in input) *hostedPreview {
	p := db.hostingClient.Open(ctx, *in.Access)
	p.DatabaseProfiles(db.dir, space)
	list, e := p.List()
	v := &hostedPreview{}
	if op == "hosted-list" {
		v.Choices = list
	} else if e == nil {
		for _, c := range list {
			if c.ID == in.Target && c.Env == in.Operation {
				var snap hosting.Snapshot
				snap, e = p.Snapshot(c)
				if e == nil {
					if op == "desk-add" || op == "hosted-bind" || op == "hosted-renew" {
						snap.TokenExpires = p.TokenExpiry()
					}
					v.Snapshot = &snap
					// Deployment state can move while reviewing. A different domain set or environment requires a fresh review.
					domains := slices.Clone(snap.Domains)
					slices.Sort(domains)
					evidence, _ := json.Marshal([]any{in.Access.Provider, in.Access.Scope, snap.Choice, domains})
					v.Digest = hex.EncodeToString(digest(string(evidence)))
				}
				break
			}
		}
		if v.Snapshot == nil && e == nil {
			e = hosting.Missing
		}
	}
	v.Issue = hostedIssue(e)
	if e == hosting.Timeout {
		v.Issue = "timeout"
	}
	return v
}
func (db *Store) bindHosted(tx *sql.Tx, o *overview, op string, in input, v *hostedPreview, now int64) error {
	if op == "hosted-bind" {
		if (in.Digest != "" || in.Name == "" || in.PreviewID != "") && in.Digest != v.Digest {
			return conflict
		}
		if in.Name == "" {
			if !businessTitle(in.Title) || v.Snapshot.Env == "dns" {
				return badBody
			}
			in.Name = secret()[:24]
			result, err := tx.Exec("INSERT INTO projects VALUES(?,?,?) ON CONFLICT(space,title) DO NOTHING", o.Space, in.Name, in.Title)
			if err != nil {
				return err
			}
			if n, err := result.RowsAffected(); err != nil || n != 1 {
				return conflict
			}
		}
	}
	a := in.Access
	id := secret()[:24]
	if op == "hosted-renew" {
		id = in.Source
		v.Snapshot.Alias = in.Group
		v.Snapshot.Connection = in.connection
		if a.Provider == "supabase_public" && v.Snapshot.State != "HEALTHY" && v.Snapshot.State != "AUTH_ONLY" {
			v.Issue = "unavailable"
			if v.Snapshot.State == "RESTRICTED" {
				v.Issue = "denied"
			}
			return nil
		}
	}
	identity := hex.EncodeToString(digest(a.Provider + "\x00" + v.Snapshot.Project + "\x00" + in.Target + "\x00" + in.Operation))
	box, e := db.box()
	if e != nil {
		return e
	}
	b, _ := json.Marshal(a)
	sealed := box.Seal(nil, nil, b, hostedAAD(o.Space, id))
	raw, _ := json.Marshal(v.Snapshot)
	var r sql.Result
	if op == "hosted-renew" {
		r, e = tx.Exec(`UPDATE hosted_apps SET sealed=?,snapshot=?,checked=?,attempted=?,issue=''
 WHERE space=? AND project=? AND id=? AND provider=? AND identity=?`, sealed, raw, now, now, o.Space, in.Name, id, a.Provider, identity)
	} else {
		r, e = tx.Exec(`INSERT INTO hosted_apps SELECT ?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM projects WHERE space=? AND id=?) AND (SELECT count(*) FROM hosted_apps WHERE space=?)<50 ON CONFLICT DO NOTHING`, o.Space, id, in.Name, a.Provider, identity, sealed, raw, now, now, "", o.Space, in.Name, o.Space)
	}
	if e != nil {
		return e
	}
	if n, _ := r.RowsAffected(); n != 1 {
		return conflict
	}
	if op == "hosted-bind" {
		v.bound = id
		if e = addPlatform(tx, o.Space, in.Name, id, a.Provider, *v.Snapshot, now); e != nil {
			return e
		}
		if e = validateStage(tx, o.Space, in.Name, in.Name, ""); e != nil {
			return e
		}
	}
	if e = db.record(tx, o.Space, platformPrefix+id, platformPoint(*v.Snapshot, "", now), now); e != nil {
		return e
	}
	if op == "hosted-renew" {
		if e = db.incident(tx, o.Space, platformPrefix+id, "authorization", false, "平台授权已恢复", now); e != nil {
			return e
		}
	}
	if op == "hosted-bind" && in.PreviewID != "" {
		// Commit the platform and reviewed HTTPS endpoints together. Never infer a runtime call from DNS.
		if e = o.catalogAction(tx, "web-confirm", input{PreviewID: in.PreviewID}, now); e != nil {
			return e
		}
		if o.Plan.replayed || o.Plan.Scheme != "https" {
			return conflict
		}
		var title string
		if e = tx.QueryRow("SELECT title FROM projects WHERE space=? AND id=?", o.Space, in.Name).Scan(&title); e != nil {
			return e
		}
		for i, n := range o.Plan.Web {
			if !slices.Contains(v.Snapshot.Domains, n.Name) || !slices.Contains(o.Plan.Rows[i].Projects, title) {
				return conflict
			}
		}
		if e = audit(tx, now, o.User, o.Space, op, a.Provider+" "+id); e != nil {
			return e
		}
	} else if e = o.changed(tx, op, a.Provider+" "+id, now); e != nil {
		return e
	}
	return nil
}

func revokeHosted(tx *sql.Tx, o overview, in input, now int64) error {
	r, e := tx.Exec("DELETE FROM hosted_apps WHERE space=? AND id=? AND project=?", o.Space, in.Target, in.Name)
	if e != nil {
		return e
	}
	if n, _ := r.RowsAffected(); n != 1 {
		return conflict
	}
	if e = archiveResource(tx, o.Space, platformPrefix+in.Target, o.User, 1, now); e != nil {
		return e
	}
	if e = o.changed(tx, "resource-archive", platformPrefix+in.Target, now); e != nil {
		return e
	}
	if e = audit(tx, now, o.User, o.Space, "hosted-revoke", in.Target); e != nil {
		return e
	}
	return tx.Commit()
}

func (db *Store) pollHosted(ctx context.Context) {
	for range 5 {
		if ctx.Err() != nil {
			return
		}
		var space, id string
		var raw, sealed []byte
		now := db.now().Unix()
		e := db.QueryRow("SELECT space,id,sealed,snapshot FROM hosted_apps WHERE attempted<=? AND (issue<>'limited' OR attempted<=?) AND issue NOT IN ('denied','missing') ORDER BY attempted,id LIMIT 1", now-300, now-900).Scan(&space, &id, &sealed, &raw)
		if e != nil {
			return
		}
		a, e := db.openAccess(space, id, sealed)
		var previous hosting.Snapshot
		if e == nil {
			e = json.Unmarshal(raw, &previous)
		}
		if e == nil {
			child, cancel := context.WithTimeout(ctx, 14*time.Second)
			client := db.hostingClient.Open(child, a)
			client.DatabaseProfiles(db.dir, space)
			snap, err := client.Snapshot(previous.Choice)
			cancel()
			e = err
			if e == nil {
				snap.Connection, snap.Alias = previous.Connection, previous.Alias
				snap.TokenExpires = previous.TokenExpires
				raw, _ = json.Marshal(snap)
			}
		}
		if ctx.Err() != nil {
			return
		}
		issue := hostedIssue(e)
		if err := db.savePlatform(space, id, issue, raw, now); err != nil {
			return
		}
	}
}
