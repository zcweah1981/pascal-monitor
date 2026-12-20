package intake

import (
	"database/sql"
	"encoding/json"
)

const workbenchSchema = `
CREATE TABLE scoped_policies(space TEXT NOT NULL REFERENCES spaces(id),scope TEXT NOT NULL CHECK(scope IN ('project','resource')),target TEXT NOT NULL,config BLOB NOT NULL,PRIMARY KEY(space,scope,target));
CREATE TRIGGER clear_project_policy AFTER DELETE ON projects BEGIN
 DELETE FROM scoped_policies WHERE space=OLD.space AND scope='project' AND target=OLD.id;
END;
ALTER TABLE incidents ADD COLUMN initial TEXT NOT NULL DEFAULT '';
CREATE TRIGGER fault_message AFTER INSERT ON incidents BEGIN
 UPDATE incidents SET initial=NEW.message WHERE id=NEW.id;
END;
CREATE INDEX resource_projects ON project_resources(space,resource,project);
CREATE TABLE incident_actions(id INTEGER PRIMARY KEY,incident TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,at INTEGER NOT NULL,action TEXT NOT NULL);
CREATE INDEX action_time ON incident_actions(incident,at);
CREATE INDEX resource_incidents ON incidents(space,resource,opened);
PRAGMA user_version=7;`

type transition struct {
	At                             int64
	Key, ID, Action, Message, Rule string
}

func visibleFields(p policy) overrides {
	v := overrides{}
	for k, ptr := range p.fields() {
		v[k] = *ptr
	}
	return v
}

type board struct {
	From, To, Generation int64
	Workspace            overrides
	Project              overrides
	Resources            map[string]overrides
	Inherited, Effective map[string]overrides
	Timeline             []transition
	Truncated            bool
	Frame                map[string]point
}

func (o *overview) projectBoard(tx *sql.Tx, in input, now int64) error {
	if in.Revision != 1 && in.Revision != 24 && in.Revision != 168 {
		return badBody
	}
	b := &board{From: now - in.Revision*3600, To: now}
	var name string
	e := tx.QueryRow("SELECT p.title,s.generation FROM projects p JOIN spaces s ON p.space=s.id WHERE p.space=? AND p.id=?", o.Space, in.Target).Scan(&name, &b.Generation)
	if e == sql.ErrNoRows {
		return conflict
	}
	if e != nil {
		return e
	}
	o.Board = b
	if in.Cursor != 0 {
		if in.Cursor < b.From-300 || in.Cursor > now {
			return badBody
		}
		return b.frame(tx, o.Space, in.Target, in.Cursor)
	}
	l, e := loadLevels(tx, o.Space)
	if e != nil {
		return e
	}
	b.Workspace = visibleFields(l.base)
	b.Project = l.projects[name]
	b.Effective = map[string]overrides{}
	b.Inherited = map[string]overrides{}
	b.Resources = map[string]overrides{}
	names := map[string][]string{}
	e = scanRows(tx, `SELECT m.resource,p.title FROM project_resources m JOIN project_resources r ON r.resource=m.resource AND r.space=m.space JOIN projects p ON p.space=r.space AND p.id=r.project WHERE m.space=? AND m.project=?`, func(row *sql.Rows) error {
		var key, title string
		if err := row.Scan(&key, &title); err != nil {
			return err
		}
		names[key] = append(names[key], title)
		return nil
	}, o.Space, in.Target)
	if e != nil {
		return e
	}
	for k, titles := range names {
		b.Inherited[k] = visibleFields(l.resolve("", titles))
		b.Effective[k] = visibleFields(l.resolve(k, titles))
		b.Resources[k] = l.resources[k]
	}
	// End and acknowledgement times may be in range even when the fault began earlier.
	e = scanRows(tx, `WITH faults AS (
 SELECT i.* FROM project_resources m JOIN incidents i ON i.space=m.space AND i.resource=m.resource
 WHERE m.space=? AND m.project=? AND (i.ended=0 OR i.ended>=?)
 ), steps AS (
 SELECT opened stamp,resource,id,'触发' action,coalesce(nullif(initial,''),message) message,rule,0 seq FROM faults
 UNION ALL SELECT a.at,f.resource,f.id,a.action,'',f.rule,a.id FROM faults f JOIN incident_actions a ON f.id=a.incident
 UNION ALL SELECT ended,resource,id,CASE phase WHEN 'disabled' THEN '停用' ELSE '恢复' END,'',rule,9223372036854775807 FROM faults WHERE ended>0
 ) SELECT stamp,resource,id,action,message,rule FROM steps WHERE stamp BETWEEN ? AND ? ORDER BY stamp DESC,seq DESC,id LIMIT 501`, func(row *sql.Rows) error {
		var t transition
		if err := row.Scan(&t.At, &t.Key, &t.ID, &t.Action, &t.Message, &t.Rule); err != nil {
			return err
		}
		b.Timeline = append(b.Timeline, t)
		return nil
	}, o.Space, in.Target, b.From, b.From, now)
	if len(b.Timeline) > 500 {
		b.Truncated = true
		b.Timeline = b.Timeline[:500]
	}
	return e
}

// A point must have been both measured and received at the chosen time.
// Never fill a gap with live telemetry or a later bucket average.
func (b *board) frame(tx *sql.Tx, space, id string, at int64) error {
	b.Frame = map[string]point{}
	return scanRows(tx, `WITH offline AS (
 SELECT DISTINCT r.host FROM incidents i JOIN resources r ON i.space=r.space AND i.resource=r.key
 WHERE i.space=? AND i.rule='offline' AND i.opened<=? AND (i.ended=0 OR i.ended>?)
 )
 SELECT m.resource,c.kind,c.seconds,r.host IN offline,s.payload,
 EXISTS(SELECT 1 FROM incidents i WHERE i.space=m.space AND i.resource=m.resource AND i.rule='expiry' AND i.opened<=? AND (i.ended=0 OR i.ended>?))
 FROM project_resources m JOIN resources r ON m.space=r.space AND m.resource=r.key
 JOIN checks c ON c.space=m.space AND c.resource=m.resource
 LEFT JOIN samples s ON s.space=m.space AND s.resource=m.resource AND s.at=(
 SELECT at FROM samples WHERE space=m.space AND resource=m.resource AND at<=? AND received<=? ORDER BY at DESC LIMIT 1)
 WHERE m.space=? AND m.project=?`, func(row *sql.Rows) error {
		var key, kind string
		var sec int64
		var offline, expiry bool
		var raw []byte
		if e := row.Scan(&key, &kind, &sec, &offline, &raw, &expiry); e != nil {
			return e
		}
		var p point
		if raw != nil {
			if e := json.Unmarshal(raw, &p); e != nil {
				return e
			}
		}
		if p.Seconds > 0 {
			sec = p.Seconds
		}
		switch {
		case offline && (kind == "host" || kind == "container" || kind == "database"):
			p = point{State: "unknown", Text: "设备离线"}
		case expiry:
			p = point{State: "bad", Text: "域名到期告警中"}
		case p.At == 0 || at-p.At > max(90, 2*sec):
			p = point{State: "unknown", Text: "无有效历史采样"}
		}
		b.Frame[key] = p
		return nil
	}, space, at, at, at, at, at, at, space, id)
}
