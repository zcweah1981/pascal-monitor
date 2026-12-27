package intake

import "database/sql"

type dailyBrief struct {
	Opened, Recovered, Ongoing, Expiry, Active, Groups int
	Recurring                                          []recurrence     `json:",omitempty"`
	Notifications                                      *channelCoverage `json:",omitempty"`
}

type recurrence struct {
	Key, Message string
	Count        int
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
	err = scanRows(tx, `SELECT resource,message,count(*) FROM incidents
 WHERE space=? AND opened>=? AND phase<>'disabled'
 AND resource IN (SELECT key FROM active_resources WHERE space=?)
 GROUP BY resource,message HAVING count(*)>=3 ORDER BY count(*) DESC,resource,message LIMIT 3`, func(row *sql.Rows) error {
		var r recurrence
		if e := row.Scan(&r.Key, &r.Message, &r.Count); e != nil {
			return e
		}
		b.Recurring = append(b.Recurring, r)
		return nil
	}, o.Space, since, o.Space)
	if err != nil {
		return err
	}
	o.Catalog.Brief = b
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
