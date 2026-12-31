package intake

import (
	"database/sql"
	"encoding/json"
)

type dailyBrief struct {
	GapRevision                                                        int64
	Unread                                                             []string                `json:",omitempty"`
	Trends                                                             map[string][]sparkPoint `json:",omitempty"`
	Opened, Recovered, RecoveryGroups, Ongoing, Expiry, Active, Groups int
	Activity                                                           []resourceActivity `json:",omitempty"`
	Recurring                                                          []recurrence       `json:",omitempty"`
	Notifications                                                      *channelCoverage   `json:",omitempty"`
}

// Roll up before the event list limit. Shared resources are counted once per selected scope.
type resourceActivity struct {
	Key                       string
	Recovered, RecoveryGroups int
	Recurring                 []recurrence `json:",omitempty"`
}

type recurrence struct {
	Key, Message     string
	Count, Recovered int
}

type channelCoverage struct {
	Enabled, Unavailable, Failed, Uncertain int
}

// Aggregate over all current resources, independently of the event list's page limit.
func (db *Store) readBrief(tx *sql.Tx, o *overview, now int64) error {
	b := new(dailyBrief)
	since := now - 86400
	err := tx.QueryRow(`SELECT
 count(*) FILTER (WHERE opened>=?),
 count(*) FILTER (WHERE phase='resolved' AND ended>=?),
 count(*) FILTER (WHERE ended=0 AND opened<?),
 count(*) FILTER (WHERE ended=0 AND rule IN ('expiry','tls-expiry')),
 count(*) FILTER (WHERE ended=0),
 count(DISTINCT coalesce(nullif(cluster,''),id)) FILTER (WHERE ended=0)
 FROM incidents WHERE space=? AND (ended=0 OR opened>=? OR ended>=?)
 AND resource IN (SELECT key FROM active_resources WHERE space=?)`, since, since, since, o.Space, since, since, o.Space).
		Scan(&b.Opened, &b.Recovered, &b.Ongoing, &b.Expiry, &b.Active, &b.Groups)
	if err != nil {
		return err
	}
	byKey := map[string]int{}
	err = scanRows(tx, `SELECT resource,message,
 count(*) FILTER (WHERE opened>=? AND phase<>'disabled') AS triggers,
 count(*) FILTER (WHERE phase='resolved' AND ended>=?) AS recovered,
 count(DISTINCT rule) FILTER (WHERE phase='resolved' AND ended>=?)
 FROM incidents WHERE space=? AND (opened>=? OR (phase='resolved' AND ended>=?))
 AND resource IN (SELECT key FROM active_resources WHERE space=?)
 GROUP BY resource,message ORDER BY triggers DESC,resource,message`, func(row *sql.Rows) error {
		var r recurrence
		var recovered, groups int
		if e := row.Scan(&r.Key, &r.Message, &r.Count, &recovered, &groups); e != nil {
			return e
		}
		if recovered == 0 && r.Count < 3 {
			return nil
		}
		idx, ok := byKey[r.Key]
		if !ok {
			idx = len(b.Activity)
			byKey[r.Key] = idx
			b.Activity = append(b.Activity, resourceActivity{Key: r.Key})
		}
		item := &b.Activity[idx]
		item.Recovered += recovered
		item.RecoveryGroups += groups
		b.RecoveryGroups += groups
		if r.Count >= 3 {
			r.Recovered = recovered
			if len(item.Recurring) < 3 {
				item.Recurring = append(item.Recurring, r)
			}
			if len(b.Recurring) < 3 {
				b.Recurring = append(b.Recurring, r)
			}
		}
		return nil
	}, since, since, since, o.Space, since, since, o.Space)
	if err != nil {
		return err
	}
	o.Catalog.Brief = b
	if err = readUnread(tx, o, b); err != nil {
		return err
	}
	if o.Role == "viewer" {
		return nil
	}
	var enabled []string
	if err = scanRows(tx, "SELECT channel FROM subscriptions WHERE space=?", func(r *sql.Rows) error {
		var k string
		if err := r.Scan(&k); err != nil {
			return err
		}
		enabled = append(enabled, k)
		return nil
	}, o.Space); err != nil {
		return err
	}
	n := new(channelCoverage)
	for _, k := range enabled {
		cfg, _, err := db.destination(tx, o.Space, k)
		if err != nil || !cfg.has(k) {
			n.Unavailable++
		} else {
			n.Enabled++
		}
	}
	b.Notifications = n
	return tx.QueryRow(`SELECT count(*) FILTER (WHERE status='failed'),count(*) FILTER (WHERE status='uncertain')
 FROM deliveries WHERE space=? AND created>=?`, o.Space, since).Scan(&n.Failed, &n.Uncertain)
}

type sparkPoint struct {
	At      int64
	MS      *int     `json:",omitempty"`
	CPU     *float64 `json:",omitempty"`
	State   string
	Seconds int64 `json:",omitempty"`
}

// One compact series per distinct resource, in the same snapshot as the cards.
func readSparks(tx *sql.Tx, space string, c *catalog, now int64) error {
	byProject := map[string]*resource{}
	for _, n := range c.Resources {
		if n.Latest == nil || n.Latest.MS == nil && n.Latest.CPU == nil {
			continue
		}
		for _, p := range n.Projects {
			// Match the slowest successful website shown in the project row.
			old := byProject[p]
			if old == nil || (n.Kind == "site" && n.Latest.State == "ok" && n.Latest.MS != nil &&
				(old.Kind != "site" || old.Latest.State != "ok" || old.Latest.MS == nil || *n.Latest.MS > *old.Latest.MS)) {
				byProject[p] = n
			}
		}
	}
	trends := make(map[string][]sparkPoint)
	c.Brief.Trends = trends
	for _, p := range c.Projects {
		n := byProject[p.Title]
		if n == nil {
			continue
		}
		if _, ok := trends[n.Key]; ok {
			continue
		}
		if len(trends) >= 64 {
			break
		}
		var points []sparkPoint
		err := scanRows(tx, `SELECT payload FROM (SELECT at,payload FROM samples WHERE space=? AND resource=? AND at BETWEEN ? AND ? ORDER BY at DESC LIMIT 120) recent ORDER BY at`, func(r *sql.Rows) error {
			var raw []byte
			if err := r.Scan(&raw); err != nil {
				return err
			}
			var pt sparkPoint
			if err := json.Unmarshal(raw, &pt); err != nil {
				return err
			}
			points = append(points, pt)
			return nil
		}, space, n.Key, now-3600, now)
		if err != nil {
			return err
		}
		trends[n.Key] = points
	}
	return nil
}
