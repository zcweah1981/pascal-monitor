package intake

import (
	"database/sql"
	"encoding/json"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
	"github.com/zcweah1981/pascal-monitor/internal/webprobe"
)

const probeSchema = `
CREATE TABLE probes(
 space TEXT NOT NULL REFERENCES spaces(id),name TEXT NOT NULL,title TEXT NOT NULL,serial TEXT NOT NULL UNIQUE,
 issuer TEXT NOT NULL,code BLOB UNIQUE,expires INTEGER NOT NULL,credential BLOB UNIQUE,
 paired INTEGER NOT NULL DEFAULT 0,beat INTEGER NOT NULL DEFAULT 0,control TEXT NOT NULL DEFAULT '',
 gap INTEGER NOT NULL DEFAULT 0,recovered INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(space,name));
CREATE TABLE probe_targets(
 space TEXT NOT NULL,name TEXT NOT NULL,resource TEXT NOT NULL,lease BLOB UNIQUE,deadline INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(space,name,resource),FOREIGN KEY(space,name) REFERENCES probes(space,name) ON DELETE CASCADE,
 FOREIGN KEY(space,resource) REFERENCES resources(space,key));
CREATE INDEX probe_target_key ON probe_targets(space,resource);
CREATE TABLE probe_samples(
 space TEXT NOT NULL,serial TEXT NOT NULL,resource TEXT NOT NULL,at INTEGER NOT NULL,payload BLOB NOT NULL,
 PRIMARY KEY(space,serial,resource,at),FOREIGN KEY(space,resource) REFERENCES resources(space,key)) WITHOUT ROWID;
CREATE INDEX probe_age ON probe_samples(space,at);
CREATE TRIGGER reset_probe_target AFTER DELETE ON checks WHEN OLD.kind IN ('http','tls','dns') BEGIN
 UPDATE probe_targets SET lease=NULL,deadline=0 WHERE space=OLD.space AND resource=OLD.resource;
END;
CREATE TRIGGER change_probe_target AFTER UPDATE OF since ON checks WHEN OLD.kind IN ('http','tls','dns') BEGIN
 UPDATE probe_targets SET lease=NULL,deadline=0 WHERE space=OLD.space AND resource=OLD.resource;
END;
PRAGMA user_version=9;`

type observer struct {
	ID, Host, Title, State, Control    string
	Heartbeat, Expires, Gap, Recovered int64
	Targets                            []string
}
type vantage struct {
	Host, Title, State string
	Latest             *point
}

func (o *overview) manageProbe(tx *sql.Tx, op string, in input, now int64) error {
	if !discovery.ValidIdentifier(in.Host) {
		return badBody
	}
	if op == "probe-revoke" {
		res, e := tx.Exec("DELETE FROM probes WHERE space=? AND name=? AND serial=?", o.Space, in.Host, in.Target)
		if e != nil {
			return e
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return conflict
		}
		if _, e = tx.Exec(`UPDATE deliveries SET status='cancelled' WHERE space=? AND status='pending' AND cluster IN
   (SELECT cluster FROM incidents WHERE space=? AND rule=? AND ended=0)`, o.Space, o.Space, "probe:"+in.Host); e != nil {
			return e
		}
		_, e = tx.Exec("UPDATE incidents SET ended=?,phase='disabled' WHERE space=? AND rule=? AND ended=0", now, o.Space, "probe:"+in.Host)
		return e
	}
	if !validProject(in.Title) || len(in.Resources) < 1 || len(in.Resources) > 16 {
		return badBody
	}
	if _, e := tx.Exec("DELETE FROM probes WHERE space=? AND code IS NOT NULL AND expires<=?", o.Space, now); e != nil {
		return e
	}
	o.Code = secret()
	res, e := tx.Exec(`INSERT INTO probes(space,name,title,serial,issuer,code,expires)
  SELECT ?,?,?,?,?,?,? WHERE (SELECT generation FROM spaces WHERE id=?)=?
  AND (SELECT count(*) FROM probes WHERE space=?)<16 ON CONFLICT(space,name) DO NOTHING`,
		o.Space, in.Host, in.Title, secret()[:24], o.User, digest(o.Code), now+300, o.Space, in.Generation, o.Space)
	if e != nil {
		return e
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return conflict
	}
	seen := map[string]bool{}
	for _, key := range in.Resources {
		if seen[key] {
			return badBody
		}
		seen[key] = true
		var q webprobe.Job
		e = tx.QueryRow(`SELECT c.kind,coalesce(p.scheme,'https'),json_extract(CAST(r.node AS TEXT),'$.name')
   FROM resources r JOIN checks c ON c.space=r.space AND c.resource=r.key
   LEFT JOIN protocols p ON p.space=c.space AND p.resource=c.resource
   WHERE r.space=? AND r.key=? AND c.kind IN ('http','tls','dns')`, o.Space, key).Scan(&q.Kind, &q.Scheme, &q.Domain)
		if e == sql.ErrNoRows {
			return conflict
		}
		if e != nil {
			return e
		}
		q.SplitName()
		if !q.Valid() {
			return badBody
		}
		if _, e = tx.Exec("INSERT INTO probe_targets(space,name,resource) VALUES(?,?,?)", o.Space, in.Host, key); e != nil {
			return e
		}
	}
	return nil
}

func readObservers(tx *sql.Tx, space string, c *catalog, index map[string]*resource, now int64) error {
	return scanRows(tx, `SELECT p.serial,p.name,p.title,p.paired,p.beat,p.expires,p.control,p.gap,p.recovered,coalesce(t.resource,''),coalesce(c.seconds,0),s.payload
 FROM probes p LEFT JOIN probe_targets t ON t.space=p.space AND t.name=p.name
 LEFT JOIN checks c ON c.space=t.space AND c.resource=t.resource AND c.kind IN ('http','tls','dns')
 LEFT JOIN probe_samples s ON s.space=p.space AND s.serial=p.serial AND s.resource=t.resource AND s.at=(
  SELECT max(at) FROM probe_samples WHERE space=p.space AND serial=p.serial AND resource=t.resource AND at>=c.since)
 WHERE p.space=? AND (p.credential IS NOT NULL OR p.expires>?) ORDER BY p.name,t.resource`, func(row *sql.Rows) error {
		p := observer{Targets: []string{}}
		var key string
		var paired, seconds int64
		var raw []byte
		if err := row.Scan(&p.ID, &p.Host, &p.Title, &paired, &p.Heartbeat, &p.Expires, &p.Control, &p.Gap, &p.Recovered, &key, &seconds, &raw); err != nil {
			return err
		}
		p.State = deviceState(false, p.Heartbeat, now)
		if p.Expires > 0 {
			p.State = "pending"
		} else if p.Heartbeat == 0 && now-paired >= 90 {
			p.State = "offline"
		}
		if len(c.Probes) == 0 || c.Probes[len(c.Probes)-1].Host != p.Host {
			c.Probes = append(c.Probes, p)
		}
		if key == "" {
			return nil
		}
		current := &c.Probes[len(c.Probes)-1]
		current.Targets = append(current.Targets, key)
		if index[key] == nil {
			return nil
		}
		v := vantage{Host: p.Host, Title: p.Title, State: p.State}
		switch {
		case seconds == 0:
			v.Latest = &point{State: "unknown", Text: "检查已停用"}
		case p.State == "offline":
			v.Latest = &point{State: "unknown", Text: "探针离线"}
		case raw != nil:
			if err := json.Unmarshal(raw, &v.Latest); err != nil {
				return err
			}
			if now-v.Latest.At > seconds*2+30 || v.Latest.At < p.Recovered {
				v.Latest = &point{State: "unknown", Text: "等待新读数"}
			}
		}
		index[key].Vantages = append(index[key].Vantages, v)
		return nil
	}, space, now)
}

func (o *overview) probeHistory(tx *sql.Tx, in input, now int64) error {
	var serial string
	e := tx.QueryRow(`SELECT p.serial FROM probes p JOIN probe_targets t ON t.space=p.space AND t.name=p.name
 WHERE p.space=? AND p.name=? AND t.resource=? AND p.credential IS NOT NULL`, o.Space, in.Host, in.Target).Scan(&serial)
	if e == sql.ErrNoRows {
		return conflict
	}
	if e != nil {
		return e
	}
	return scanRows(tx, `SELECT payload FROM probe_samples WHERE space=? AND serial=? AND resource=? AND at>=? ORDER BY at`, func(row *sql.Rows) error {
		var raw []byte
		var p point
		if err := row.Scan(&raw); err != nil {
			return err
		}
		if err := json.Unmarshal(raw, &p); err != nil {
			return err
		}
		o.History = append(o.History, p)
		return nil
	}, o.Space, serial, in.Target, now-86400)
}
