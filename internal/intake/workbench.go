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
	Name                           string
	Version                        int64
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
	Versions             []versionInfo
	MoreVersions         bool
	Version              int64
	Topology             *topology
	Active               []incident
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
	if in.Revision != 1 && in.Revision != 24 && in.Revision != 168 && in.Revision != 720 && in.Revision != 2160 {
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
		return b.snapshot(tx, o.Space, in)
	}
	if e = b.versions(tx, o.Space, in.Target); e != nil {
		return e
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
	e = scanRows(tx, `SELECT m.resource,p.title FROM project_resources m JOIN active_resources a ON a.space=m.space AND a.key=m.resource JOIN project_resources r ON r.resource=m.resource AND r.space=m.space JOIN projects p ON p.space=r.space AND p.id=r.project WHERE m.space=? AND m.project=?`, func(row *sql.Rows) error {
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
 SELECT i.*,CASE WHEN i.opened<? THEN coalesce(nullif(i.initial,''),i.message) ELSE '' END prior_title
 FROM incidents i WHERE i.space=? AND (i.ended=0 OR i.ended>=?)
 ), steps AS (
 SELECT opened stamp,resource,id,'触发' action,coalesce(nullif(initial,''),message) message,rule,0 seq FROM faults
 UNION ALL SELECT a.at,f.resource,f.id,a.action,f.prior_title,f.rule,a.id FROM faults f JOIN incident_actions a ON f.id=a.incident
 UNION ALL SELECT ended,resource,id,CASE phase WHEN 'disabled' THEN '停用' ELSE '恢复' END,prior_title,rule,9223372036854775807 FROM faults WHERE ended>0
 ), matching AS (
 SELECT s.*,CASE WHEN stamp<v.at OR stamp=v.until THEN 0 ELSE v.id END version,json_extract(n.value,'$.name') name,
 row_number() OVER (PARTITION BY stamp,s.id,seq ORDER BY v.project=v.owner DESC,v.id DESC) AS priority
 FROM steps s JOIN topology_versions v ON v.space=? AND v.owner=? AND (v.at<=s.stamp OR v.reason='baseline')
 AND (v.until IS NULL OR s.stamp<v.until OR (s.stamp=v.until AND s.action='停用'))
 JOIN json_each(v.payload,'$.Nodes') n ON json_extract(n.value,'$.key')=s.resource
 WHERE stamp BETWEEN ? AND ?
 ) SELECT stamp,resource,id,action,message,rule,version,name FROM matching WHERE priority=1
 ORDER BY stamp DESC,seq DESC,id LIMIT 501`, func(row *sql.Rows) error {
		var t transition
		if err := row.Scan(&t.At, &t.Key, &t.ID, &t.Action, &t.Message, &t.Rule, &t.Version, &t.Name); err != nil {
			return err
		}
		b.Timeline = append(b.Timeline, t)
		return nil
	}, b.From, o.Space, b.From, o.Space, in.Target, b.From, now)
	if len(b.Timeline) > 500 {
		b.Truncated = true
		b.Timeline = b.Timeline[:500]
	}
	return e
}

// A point must have been both measured and received at the chosen time.
// Never fill a gap with live telemetry or a later bucket average.
func (b *board) frame(tx *sql.Tx, space, raw string, at int64) error {
	b.Frame = map[string]point{}
	if e := scanRows(tx, `SELECT i.id,i.resource,i.rule,i.opened,i.cluster FROM incidents i JOIN json_each(?,'$.Nodes') n ON json_extract(n.value,'$.key')=i.resource
 WHERE i.space=? AND i.opened<=? AND (i.ended=0 OR i.ended>?)`, func(r *sql.Rows) error {
		var i incident
		if err := r.Scan(&i.ID, &i.Key, &i.Rule, &i.Opened, &i.Cluster); err != nil {
			return err
		}
		b.Active = append(b.Active, i)
		return nil
	}, raw, space, at, at); e != nil {
		return e
	}
	return scanRows(tx, `WITH members AS (
 SELECT ? space,json_extract(value,'$.key') resource,json_extract(value,'$.host') host,json_extract(value,'$.checks[0].kind') kind,json_extract(value,'$.checks[0].seconds') seconds FROM json_each(?,'$.Nodes') WHERE json_array_length(value,'$.checks')>0
 ),offline AS (
 SELECT DISTINCT r.host FROM incidents i JOIN resources r ON i.space=r.space AND i.resource=r.key
 WHERE i.space=? AND i.rule='offline' AND i.opened<=? AND (i.ended=0 OR i.ended>?)
 )
 SELECT m.resource,m.kind,m.seconds,m.host IN (SELECT host FROM offline),s.payload,
 EXISTS(SELECT 1 FROM incidents i WHERE i.space=m.space AND i.resource=m.resource AND i.rule='expiry' AND i.opened<=? AND (i.ended=0 OR i.ended>?))
 FROM members m
 LEFT JOIN samples s ON s.space=m.space AND s.resource=m.resource AND s.at=(
 SELECT at FROM samples WHERE space=m.space AND resource=m.resource AND at<=? AND received<=? ORDER BY at DESC LIMIT 1)
 `, func(row *sql.Rows) error {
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
		case offline && (kind == "host" || kind == "systemd" || kind == "container" || kind == "database"):
			p = point{State: "unknown", Text: "设备离线"}
		case expiry:
			p = point{State: "bad", Text: "域名到期告警中"}
		case p.At == 0 || at-p.At > max(90, 2*sec):
			p = point{State: "unknown", Text: "无有效历史采样"}
		}
		b.Frame[key] = p
		return nil
	}, space, raw, space, at, at, at, at, at, at)
}
