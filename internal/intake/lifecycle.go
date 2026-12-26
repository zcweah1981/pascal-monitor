package intake

import (
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"strings"
)

// Keep stable resource keys for samples, incident history and replay. Only
// an explicit choice on a fresh discovery can return a key to active use.
const lifecycleSchema = `
CREATE TABLE resource_lifecycle(
 space TEXT NOT NULL,resource TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('archived','removed')),
 at BIGINT NOT NULL,actor TEXT NOT NULL,monitored BIGINT NOT NULL CHECK(monitored IN (0,1)),
 PRIMARY KEY(space,resource),FOREIGN KEY(space,resource) REFERENCES resources(space,key));
CREATE VIEW active_resources AS SELECT r.* FROM resources r WHERE NOT EXISTS
 (SELECT 1 FROM resource_lifecycle l WHERE l.space=r.space AND l.resource=r.key);
`

type lifecycle struct {
	Status, Actor string
	At            int64
	Monitored     bool
}

type impact struct {
	Projects, Checks, Dependencies, Probes, OpenEvents int
	Digest                                             string
}

// Bind the review to the actor, membership, version, object and current
// consequences. The write transaction rechecks all of these independently.
func (o *overview) lifecycleAction(tx *sql.Tx, op string, in input, now int64) error {
	if in.Operation != "archive" && in.Operation != "remove" {
		return badBody
	}
	if in.Operation == "remove" && o.Role != "owner" {
		return invalid
	}
	var status string
	var generation int64
	a := &impact{}
	e := tx.QueryRow(`SELECT s.generation,coalesce(l.status,''),
 (SELECT count(*) FROM project_resources WHERE space=r.space AND resource=r.key),
 (SELECT count(*) FROM checks WHERE space=r.space AND resource=r.key),
 (SELECT count(*) FROM dependencies WHERE space=r.space AND (source=r.key OR target=r.key)),
 (SELECT count(*) FROM probe_targets WHERE space=r.space AND resource=r.key),
 (SELECT count(*) FROM incidents WHERE space=r.space AND resource=r.key AND ended=0)
 FROM resources r JOIN spaces s ON s.id=r.space
 LEFT JOIN resource_lifecycle l ON l.space=r.space AND l.resource=r.key
 WHERE r.space=? AND r.key=?`, o.Space, in.Target).Scan(&generation, &status, &a.Projects, &a.Checks, &a.Dependencies, &a.Probes, &a.OpenEvents)
	if e == sql.ErrNoRows {
		return conflict
	}
	if e != nil {
		return e
	}
	if generation != in.Generation || in.Operation == "archive" && status != "" || in.Operation == "remove" && status != "archived" {
		return conflict
	}
	raw, _ := json.Marshal([]any{o.Space, o.User, o.Role, in.Target, in.Operation, generation, a})
	a.Digest = hex.EncodeToString(digest(string(raw)))
	o.Impact = a
	if op == "lifecycle-preview" {
		return nil
	}
	if a.Digest != in.Digest {
		return conflict
	}
	if in.Operation == "archive" {
		watched := 0
		if a.Checks > 0 {
			watched = 1
		}
		if strings.HasPrefix(in.Target, platformPrefix) {
			return conflict
		}
		if e = archiveResource(tx, o.Space, in.Target, o.User, watched, now); e != nil {
			return e
		}
	} else {
		for _, q := range []string{
			"DELETE FROM project_resources WHERE space=? AND resource=?",
			"DELETE FROM probe_targets WHERE space=? AND resource=?",
			"DELETE FROM http_assertions WHERE space=? AND resource=?",
			"DELETE FROM protocols WHERE space=? AND resource=?",
			"DELETE FROM registrations WHERE space=? AND resource=?",
			"DELETE FROM scoped_policies WHERE space=? AND scope='resource' AND target=?",
		} {
			if _, e = tx.Exec(q, o.Space, in.Target); e != nil {
				return e
			}
		}
		if _, e = tx.Exec("UPDATE resource_lifecycle SET status='removed',at=?,actor=?,monitored=0 WHERE space=? AND resource=?", now, o.User, o.Space, in.Target); e != nil {
			return e
		}
	}
	return o.changed(tx, "resource-"+in.Operation, in.Target, now)
}

func (o *overview) checkReactivation(tx *sql.Tx, scan *scanView, now int64) error {
	type marker struct {
		status string
		at     int64
	}
	inactive := map[string]marker{}
	var online bool
	err := scanRows(tx, `SELECT l.resource,l.status,l.at,coalesce(d.heartbeat,0)>? FROM resource_lifecycle l
 JOIN resources r ON r.space=l.space AND r.key=l.resource
 JOIN devices d ON d.workspace=r.space AND d.host=r.host
 WHERE l.space=? AND r.host=?`, func(r *sql.Rows) error {
		var k string
		var m marker
		if e := r.Scan(&k, &m.status, &m.at, &online); e != nil {
			return e
		}
		inactive[k] = m
		return nil
	}, now-90, o.Space, scan.Graph.Host)
	if err != nil {
		return err
	}
	for _, row := range o.Plan.Rows {
		m, found := inactive[row.Key]
		selected := row.Mode == "monitor" || row.Mode == "record"
		if row.Reactivate != (selected && found) {
			return conflict
		}
		if !row.Reactivate {
			continue
		}
		if m.status == "removed" && o.Role != "owner" {
			return invalid
		}
		if !online || scan.Received <= m.at || scan.Graph.CollectedAt.Unix() <= m.at {
			return conflict
		}
	}
	return nil
}

func archiveResource(tx *sql.Tx, space, key, actor string, watched int, now int64) error {
	var e error
	if _, e = tx.Exec("INSERT INTO resource_lifecycle VALUES(?,?,'archived',?,?,?)", space, key, now, actor, watched); e != nil {
		return e
	}
	if _, e = tx.Exec("DELETE FROM job_monitors WHERE space=? AND resource=?", space, key); e != nil {
		return e
	}
	if _, e = tx.Exec("DELETE FROM checks WHERE space=? AND resource=?", space, key); e != nil {
		return e
	}
	if _, e = tx.Exec("DELETE FROM dependencies WHERE space=? AND (source=? OR target=?)", space, key, key); e != nil {
		return e
	}
	// Do not cancel a notification for a different live member of a group.
	if _, e = tx.Exec(`UPDATE deliveries SET status='cancelled' WHERE space=? AND status='pending' AND cluster<>'' AND cluster IN
  (SELECT cluster FROM incidents WHERE space=? AND resource=? AND ended=0)
  AND NOT EXISTS(SELECT 1 FROM incidents i WHERE i.space=deliveries.space AND i.cluster=deliveries.cluster AND i.ended=0 AND i.resource<>?)`, space, space, key, key); e != nil {
		return e
	}
	if _, e = tx.Exec("UPDATE incidents SET ended=?,phase='disabled' WHERE space=? AND resource=? AND ended=0", now, space, key); e != nil {
		return e
	}
	return nil
}
