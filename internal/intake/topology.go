package intake

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

const stabilitySchema = `
CREATE TABLE topology_versions(
 id INTEGER PRIMARY KEY,space TEXT NOT NULL REFERENCES spaces(id),project TEXT NOT NULL,owner TEXT NOT NULL,
 title TEXT NOT NULL,at INTEGER NOT NULL,until INTEGER,reason TEXT NOT NULL,payload BLOB NOT NULL);
CREATE UNIQUE INDEX topology_head ON topology_versions(space,project) WHERE until IS NULL;
CREATE INDEX topology_time ON topology_versions(space,owner,at DESC);
CREATE TABLE agent_cost(space TEXT NOT NULL,host TEXT NOT NULL,at INTEGER NOT NULL,rss INTEGER NOT NULL,cpu REAL,span REAL NOT NULL,
 PRIMARY KEY(space,host,at),FOREIGN KEY(space,host) REFERENCES devices(workspace,host)) WITHOUT ROWID;
CREATE INDEX cost_age ON agent_cost(at);
CREATE TRIGGER reset_cost AFTER UPDATE OF credential ON devices WHEN OLD.credential IS NOT NEW.credential BEGIN
 DELETE FROM agent_cost WHERE space=NEW.workspace AND host=NEW.host;
END;
ALTER TABLE deliveries ADD COLUMN accepted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE deliveries ADD COLUMN receipt INTEGER NOT NULL DEFAULT 0;
PRAGMA user_version=8;`

type topology struct {
	Title string
	Nodes []*resource
	Edges []discovery.Edge
}
type versionInfo struct {
	ID, At, Until int64
	Title, Reason string
	Archived      bool
}

func seedVersions(tx *sql.Tx) error {
	var spaces []string
	e := scanRows(tx, "SELECT DISTINCT space FROM projects", func(r *sql.Rows) error {
		var s string
		if err := r.Scan(&s); err != nil {
			return err
		}
		spaces = append(spaces, s)
		return nil
	})
	if e != nil {
		return e
	}
	for _, space := range spaces {
		if e = captureVersions(tx, space, "baseline", time.Now().Unix()); e != nil {
			return e
		}
	}
	return nil
}

// Keep the merged source available in the destination without rewriting past ownership.
func archiveProject(tx *sql.Tx, space, source, target string, now int64) error {
	_, e := tx.Exec(`UPDATE topology_versions SET owner=(SELECT id FROM projects WHERE space=? AND title=?),
 until=coalesce(until,?) WHERE space=? AND owner=?`, space, target, now, space, source)
	return e
}

func captureVersions(tx *sql.Tx, space, reason string, now int64) error {
	c, e := readCatalog(tx, space)
	if e != nil {
		return e
	}
	projects := map[string]*topology{}
	for _, p := range c.Projects {
		projects[p.Title] = &topology{p.Title, []*resource{}, []discovery.Edge{}}
	}
	byKey := map[string]*resource{}
	for _, r := range c.Resources {
		byKey[r.Key] = r
		for _, name := range r.Projects {
			t := projects[name]
			t.Nodes = append(t.Nodes, r)
		}
	}
	for _, edge := range c.Edges {
		for _, name := range byKey[edge.From].Projects {
			for _, other := range byKey[edge.To].Projects {
				if name == other {
					t := projects[name]
					t.Edges = append(t.Edges, edge)
					break
				}
			}
		}
	}
	for _, p := range c.Projects {
		raw, err := json.Marshal(projects[p.Title])
		if err != nil {
			return err
		}
		var last []byte
		err = tx.QueryRow("SELECT payload FROM topology_versions WHERE space=? AND project=? AND until IS NULL", space, p.ID).Scan(&last)
		if err != nil && err != sql.ErrNoRows {
			return err
		}
		if bytes.Equal(raw, last) {
			continue
		}
		if _, e = tx.Exec("UPDATE topology_versions SET until=? WHERE space=? AND project=? AND until IS NULL", now, space, p.ID); e != nil {
			return e
		}
		if _, e = tx.Exec("INSERT INTO topology_versions(space,project,owner,title,at,reason,payload) VALUES(?,?,?,?,?,?,?)", space, p.ID, p.ID, p.Title, now, reason, raw); e != nil {
			return e
		}
	}
	return nil
}

func (b *board) versions(tx *sql.Tx, space, id string) error {
	return scanRows(tx, `SELECT id,at,coalesce(until,0),title,reason,project<>owner FROM topology_versions WHERE space=? AND owner=? AND at<=? AND (until IS NULL OR until>? OR until=at) ORDER BY at DESC,id DESC LIMIT 201`, func(r *sql.Rows) error {
		var v versionInfo
		if err := r.Scan(&v.ID, &v.At, &v.Until, &v.Title, &v.Reason, &v.Archived); err != nil {
			return err
		}
		if len(b.Versions) < 200 {
			b.Versions = append(b.Versions, v)
		} else {
			b.MoreVersions = true
		}
		return nil
	}, space, id, b.To, b.From)
}
func (b *board) snapshot(tx *sql.Tx, space string, in input) error {
	var raw []byte
	query := "SELECT id,payload FROM topology_versions WHERE space=? AND owner=? AND at<=? AND (until IS NULL OR until>?) AND project=owner ORDER BY at DESC,id DESC LIMIT 1"
	args := []any{space, in.Target, in.Cursor, in.Cursor}
	if in.Version != 0 {
		query = "SELECT id,payload FROM topology_versions WHERE space=? AND owner=? AND at<=? AND (until IS NULL OR until>? OR (until=at AND at=?)) AND id=?"
		args = append(args, in.Cursor, in.Version)
	}
	err := tx.QueryRow(query, args...).Scan(&b.Version, &raw)
	if err == sql.ErrNoRows && in.Version == 0 {
		return nil
	}
	if err == sql.ErrNoRows {
		return conflict
	}
	if err != nil {
		return err
	}
	if err = json.Unmarshal(raw, &b.Topology); err != nil {
		return err
	}
	return b.frame(tx, space, string(raw), in.Cursor)
}
