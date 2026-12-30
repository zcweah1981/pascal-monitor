package intake

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
)

const gapSchema = `
CREATE TABLE IF NOT EXISTS gap_states(space TEXT PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE, enabled BOOLEAN NOT NULL DEFAULT FALSE, body BYTEA);
CREATE TABLE IF NOT EXISTS gap_reads(space TEXT NOT NULL, actor TEXT NOT NULL, revision BIGINT NOT NULL,
 PRIMARY KEY(space,actor), FOREIGN KEY(space,actor) REFERENCES members(space,name) ON DELETE CASCADE);`

type gapState struct {
	CapacityEnabled bool                     `json:",omitempty"`
	Capacity        map[string]capacityState `json:",omitempty"`
	Revision        int64
	Active          map[string]int64
	Pending         map[string]bool
}

func readUnread(tx *sql.Tx, o *overview, b *dailyBrief) error {
	var raw []byte
	var seen int64
	err := tx.QueryRow(`SELECT g.body,coalesce(r.revision,0) FROM gap_states g LEFT JOIN gap_reads r ON r.space=g.space AND r.actor=? WHERE g.space=?`, o.User, o.Space).Scan(&raw, &seen)
	if err == sql.ErrNoRows {
		return nil
	}
	if err != nil || len(raw) == 0 {
		return err
	}
	var s gapState
	if err = json.Unmarshal(raw, &s); err != nil {
		return err
	}
	b.GapRevision = s.Revision
	for _, r := range o.Catalog.Resources {
		if s.Active[r.Key] > seen {
			b.Unread = append(b.Unread, r.Key)
		}
	}
	return nil
}

func gapAction(tx *sql.Tx, o overview, op string, in input, now int64) error {
	if op == "gap-read" {
		var raw []byte
		err := tx.QueryRow("SELECT body FROM gap_states WHERE space=?", o.Space).Scan(&raw)
		if err == sql.ErrNoRows {
			return invalid
		}
		if err != nil {
			return err
		}
		var s gapState
		if json.Unmarshal(raw, &s) != nil || in.Revision < 1 || in.Revision > s.Revision {
			return invalid
		}
		_, err = tx.Exec(`INSERT INTO gap_reads VALUES(?,?,?) ON CONFLICT(space,actor) DO UPDATE SET revision=excluded.revision WHERE gap_reads.revision<excluded.revision`, o.Space, o.User, in.Revision)
		return err
	}
	if o.Role == "viewer" || in.Target != "on" && in.Target != "off" {
		return invalid
	}
	if op == "capacity-notify" {
		if err := setCapacityNotify(tx, o.Space, in.Target == "on"); err != nil {
			return err
		}
		return audit(tx, now, o.User, o.Space, op, in.Target)
	}
	if _, err := tx.Exec(`INSERT INTO gap_states(space,enabled) VALUES(?,?) ON CONFLICT(space) DO UPDATE SET enabled=excluded.enabled`, o.Space, in.Target == "on"); err != nil {
		return err
	}
	return audit(tx, now, o.User, o.Space, op, in.Target)
}

func measured(n *resource) bool {
	return len(n.Checks) > 0 && n.Latest != nil && n.Latest.At > 0 && n.Latest.State != "unknown"
}

// Match coverageMap. Only a unique, measured public check in the same
// project can cover an inventory alias. A failed check still has a reading.
func blindKeys(c *catalog) map[string]bool {
	gaps := map[string]bool{}
	routes := map[string][]string{}
	nodes := map[string]*resource{}
	for _, n := range c.Resources {
		nodes[n.Key] = n
	}
	for _, e := range c.Edges {
		if strings.HasPrefix(e.Evidence, "route:") {
			k := e.From + "\x00" + e.Evidence
			routes[k] = append(routes[k], e.To)
		}
	}
	paths := map[string]int{}
	for _, e := range c.Edges {
		site, via := nodes[e.From], nodes[e.To]
		if !strings.HasPrefix(e.Evidence, "route:") || site == nil || site.Kind != "site" || via == nil || site.Host != via.Host {
			continue
		}
		next := routes[via.Key+"\x00"+e.Evidence]
		app := via
		if len(next) == 1 {
			app = nodes[next[0]]
		}
		if len(next) > 1 || app == nil || app.Host != site.Host || app.Evidence == "proxy-routes" {
			continue
		}
		paths[app.Key]++
	}
	for _, n := range c.Resources {
		if len(n.Checks) > 0 {
			if !n.FirstPending && !measured(n) && !(n.Latest != nil && n.Latest.State == "unknown" && strings.Contains(n.Latest.Text, "按需任务")) {
				gaps[n.Key] = true
			}
			continue
		}
		kind := map[string]string{"domain": "dns", "site": "http", "certificate": "tls"}[n.Kind]
		if kind == "" && len(n.Projects) == 0 && n.Evidence != "proxy-routes" && n.Kind != "host" && paths[n.Key] != 1 {
			continue
		}
		if kind != "" && len(n.Projects) > 0 {
			var peer *resource
			for _, r := range c.Resources {
				if r.Kind != n.Kind || r.Name != n.Name {
					continue
				}
				// An HTTP check must cover every project attached to this source.
				if kind == "http" && ((r.Protocol == "http") != (n.Protocol == "http") ||
					slices.ContainsFunc(n.Projects, func(p string) bool { return !slices.Contains(r.Projects, p) })) {
					continue
				}
				if !slices.ContainsFunc(r.Checks, func(k check) bool { return k.Kind == kind }) || !slices.ContainsFunc(r.Projects, func(p string) bool { return slices.Contains(n.Projects, p) }) {
					continue
				}
				if peer != nil {
					peer = nil
					break
				}
				peer = r
			}
			if peer != nil && measured(peer) {
				continue
			}
		}
		gaps[n.Key] = true
	}
	return gaps
}

func (s *gapState) advance(gaps map[string]bool) int {
	first := s.Active == nil
	if first {
		s.Active = map[string]int64{}
	}
	pending := map[string]bool{}
	count := 0
	for k := range s.Active {
		if !gaps[k] {
			delete(s.Active, k)
		}
	}
	for k := range gaps {
		if first {
			s.Active[k] = 0
			continue
		}
		if _, ok := s.Active[k]; ok {
			continue
		}
		if !s.Pending[k] {
			pending[k] = true
			continue
		}
		if count == 0 {
			s.Revision++
		}
		s.Active[k] = s.Revision
		count++
	}
	s.Pending = pending
	return count
}

func updateGaps(tx *sql.Tx, space string, c *catalog, now int64) error {
	var raw []byte
	var enabled bool
	err := tx.QueryRow("SELECT body,enabled FROM gap_states WHERE space=?", space).Scan(&raw, &enabled)
	if err != nil && err != sql.ErrNoRows {
		return err
	}
	var s gapState
	if len(raw) > 0 {
		if err = json.Unmarshal(raw, &s); err != nil {
			return err
		}
	}
	count := s.advance(blindKeys(c))
	if s.CapacityEnabled {
		if err = s.capacityNotices(tx, space, c, now); err != nil {
			return err
		}
	}
	next, err := json.Marshal(s)
	if err != nil || bytes.Equal(next, raw) {
		return err
	}
	res, err := tx.Exec("INSERT INTO gap_states(space,body) VALUES(?,?) ON CONFLICT(space) DO UPDATE SET body=excluded.body WHERE gap_states.body IS NULL OR gap_states.body=?", space, next, raw)
	if err == nil {
		if n, _ := res.RowsAffected(); n != 1 {
			return conflict
		}
	}
	if err != nil {
		return err
	}
	if count > 0 && enabled {
		return enqueue(tx, space, fmt.Sprintf("新增监控盲区 · %d 项连续两次未获得有效读数。请在今日简报核对检查范围，服务不一定发生故障。", count), now, "")
	}
	return nil
}

func (db *Store) scanGaps(ctx context.Context) error {
	rows, err := db.QueryContext(ctx, "SELECT DISTINCT space FROM active_resources UNION SELECT space FROM gap_states")
	if err != nil {
		return err
	}
	var spaces []string
	defer rows.Close()
	for rows.Next() {
		var space string
		if err = rows.Scan(&space); err != nil {
			return err
		}
		spaces = append(spaces, space)
	}
	if err = rows.Err(); err != nil {
		return err
	}
	var failed error
	for _, space := range spaces {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err = db.scanSpaceGaps(space); err != nil {
			failed = err
		}
	}
	return failed
}

func (db *Store) scanSpaceGaps(space string) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	now := db.now().Unix()
	c, err := readCatalog(tx, space)
	if err != nil {
		return err
	}
	if err = readLatest(tx, space, c, now); err != nil {
		return err
	}
	if err = readJobs(tx, space, c); err != nil {
		return err
	}
	if err = updateGaps(tx, space, c, now); err != nil {
		return err
	}
	return tx.Commit()
}
