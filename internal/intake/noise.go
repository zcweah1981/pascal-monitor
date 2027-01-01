package intake

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
)

func consecutive(tx *sql.Tx, space, key string, since, seconds int64, cur point, want int) (bool, error) {
	return consecutiveSeries(tx, "SELECT payload FROM samples WHERE space=? AND resource=? AND at>=? AND received>=? ORDER BY at DESC LIMIT ?", seconds, cur, want, space, key, since, since, want)
}

func consecutiveSeries(tx *sql.Tx, query string, seconds int64, cur point, want int, args ...any) (bool, error) {
	if want <= 1 {
		return true, nil
	}
	last := cur.At
	n := 0
	err := scanRows(tx, query, func(row *sql.Rows) error {
		var raw []byte
		var p point
		if e := row.Scan(&raw); e != nil {
			return e
		}
		if e := json.Unmarshal(raw, &p); e != nil {
			return e
		}
		if p.Replayed || p.Job != nil && p.Job.Received != 0 || p.State != cur.State || p.RecordMismatch != cur.RecordMismatch || last-p.At > seconds*2+10 || p.State == "warn" && p.Text != cur.Text || p.Instance != cur.Instance {
			n = -100
		}
		n++
		last = p.At
		return nil
	}, args...)
	return n == want, err
}

// A planned deployment only defers new incidents on the selected node.
// Keep them out of other clusters so a dependent outage can still page.
const plannedNode = `EXISTS (SELECT 1 FROM scoped_policies w
 WHERE w.space=i.space AND w.scope='resource' AND w.target=i.resource
 AND i.opened>=CAST(json_extract(w.config,'$.WindowStart') AS BIGINT)
 AND ?<CAST(json_extract(w.config,'$.WindowEnd') AS BIGINT))`

func (db *Store) incident(tx *sql.Tx, space, key, rule string, bad bool, message string, now int64) error {
	// Two otherwise independent hosts may belong to the same incident.
	// Serialize changes to a group before choosing its leader or last recovery.
	if db.postgres {
		if _, err := tx.Exec(`SELECT pg_advisory_xact_lock(1885434732,2) WHERE ? OR EXISTS(
 SELECT 1 FROM incidents WHERE space=? AND resource=? AND rule=? AND ended=0)`, bad, space, key, rule); err != nil {
			return err
		}
	}
	var cluster string
	if bad {
		id := secret()
		res, e := tx.Exec(`INSERT INTO incidents(id,space,resource,rule,message,opened,cluster) VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`, id, space, key, rule, message, now, id)
		if e != nil {
			return e
		}
		if n, _ := res.RowsAffected(); n == 0 {
			_, e = tx.Exec("UPDATE incidents SET message=? WHERE space=? AND resource=? AND rule=? AND ended=0 AND message<>?", message, space, key, rule, message)
			return e
		}
		p, e := getPolicy(tx, space)
		if e != nil {
			return e
		}
		var planned bool
		if e = tx.QueryRow("SELECT "+plannedNode+" FROM incidents i WHERE i.space=? AND i.id=?", now, space, id).Scan(&planned); e != nil || planned {
			return e
		}
		if p.Merge && rule == "check" {
			// Only transport failures before HTTP are shared by a homepage
			// and its readiness endpoint. Never infer causality from two 5xx.
			peer := ""
			if message == "DNS 解析失败" || message == "连接失败" || message == "TLS 证书校验失败" {
				root := strings.TrimSuffix(key, "/ready")
				if name, ok := strings.CutPrefix(root, "@web/site/https/"); ok && name != "" && !strings.Contains(name, "/") {
					peer = root
					if key == root {
						peer = root + "/ready"
					}
				}
			}
			// Follow each direction separately so sibling services are not merged via a shared proxy.
			e = tx.QueryRow(`WITH RECURSIVE
 upstream(k,proof) AS (SELECT source,evidence FROM dependencies WHERE space=? AND target=? UNION SELECT source,evidence FROM dependencies JOIN upstream ON target=k WHERE space=? AND (proof NOT LIKE 'route:%' OR evidence NOT LIKE 'route:%' OR proof=evidence)),
 downstream(k,proof) AS (SELECT target,evidence FROM dependencies WHERE space=? AND source=? UNION SELECT target,evidence FROM dependencies JOIN downstream ON source=k WHERE space=? AND (proof NOT LIKE 'route:%' OR evidence NOT LIKE 'route:%' OR proof=evidence))
 SELECT cluster FROM incidents i WHERE space=? AND rule='check' AND ended=0 AND id<>?
 AND NOT `+plannedNode+` AND NOT EXISTS (SELECT 1 FROM project_environments g JOIN project_resources m ON g.space=m.space AND m.project IN (g.production,g.testing)
 WHERE g.space=i.space AND m.resource IN (i.resource,?) GROUP BY m.project HAVING count(*)=1) AND (resource IN (SELECT k FROM upstream) OR resource IN (SELECT k FROM downstream)
 OR (resource=? AND message=? AND opened>=? AND EXISTS (
 SELECT 1 FROM project_resources a JOIN project_resources b ON b.space=a.space AND b.project=a.project
 WHERE a.space=i.space AND a.resource=i.resource AND b.resource=?))) ORDER BY opened,id LIMIT 1`, space, key, space, space, key, space, space, id, now, key, peer, message, now-120, key).Scan(&cluster)
			if e == nil {
				_, e = tx.Exec("UPDATE incidents SET cluster=? WHERE id=?", cluster, id)
				return e
			}
			if e != sql.ErrNoRows {
				return e
			}
		}
		return notifyGroup(tx, space, id, p, now)
	}
	err := tx.QueryRow(`UPDATE incidents SET phase='resolved',ended=? WHERE space=? AND resource=? AND rule=? AND ended=0 RETURNING cluster`, now, space, key, rule).Scan(&cluster)
	if err == sql.ErrNoRows {
		return nil
	}
	if err != nil {
		return err
	}
	p, err := getPolicy(tx, space)
	if err != nil {
		return err
	}
	var remain, sent, mute int64
	if err = tx.QueryRow("SELECT count(*) FILTER(WHERE ended=0),max(notified),max(muted) FROM incidents WHERE space=? AND cluster=?", space, cluster).Scan(&remain, &sent, &mute); err != nil {
		return err
	}
	if remain == 0 && (mute > now || p.maintenance(now)) {
		_, err = tx.Exec("UPDATE deliveries SET status='cancelled' WHERE space=? AND cluster=? AND status='pending'", space, cluster)
		return err
	}
	if remain != 0 || sent == 0 {
		return nil
	}
	return environmentNotice(tx, space, key, "恢复", message, now, cluster)
}
func notifyGroup(tx *sql.Tx, space, cluster string, p policy, now int64) error {
	if p.maintenance(now) {
		return nil
	}
	var last, mute, count int64
	var key, msg, rule string
	e := tx.QueryRow(`SELECT max(notified),max(muted),count(*) FILTER(WHERE phase='open'),min(rule) FROM incidents WHERE space=? AND cluster=?`, space, cluster).Scan(&last, &mute, &count, &rule)
	if e != nil {
		return e
	}
	staged := rule == "expiry" && p.DomainMilestones || rule == "tls-expiry"
	if count == 0 || mute > now || !staged && last != 0 && (p.Repeat == 0 || now-last < int64(p.Repeat)*60) {
		return nil
	}
	if e = tx.QueryRow("SELECT resource,message FROM incidents i WHERE space=? AND cluster=? AND phase='open' AND NOT "+plannedNode+" ORDER BY opened,id LIMIT 1", space, cluster, now).Scan(&key, &msg); e != nil {
		if e == sql.ErrNoRows {
			return nil
		}
		return e
	}
	// Cool down only a repeat of an already delivered, resolved pressure
	// alert. A new cause, an outage or a second affected node bypasses it.
	if last == 0 && count == 1 && rule == "check" && pressureMetric(msg) != "" {
		level, err := resolveResource(tx, space, key, p)
		if err != nil {
			return err
		}
		if level.Cooldown > 0 {
			var recent bool
			err = tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM incidents i
 WHERE i.space=? AND i.resource=? AND i.rule='check' AND i.message=?
 AND i.phase='resolved' AND i.ended>? AND i.notified>0
 AND EXISTS (SELECT 1 FROM deliveries d WHERE d.space=i.space AND d.cluster=i.cluster
 AND d.created<=i.notified AND d.status='sent'))`, space, key, msg, now-int64(level.Cooldown)*60).Scan(&recent)
			if err != nil {
				return err
			}
			if recent {
				_, err = tx.Exec(`INSERT INTO incident_actions(incident,at,action)
 SELECT i.id,?,'同类超限冷却，暂缓通知' FROM incidents i
 WHERE i.space=? AND i.cluster=? AND i.phase='open'
 AND NOT EXISTS(SELECT 1 FROM incident_actions WHERE incident=i.id AND action='同类超限冷却，暂缓通知')`, now, space, cluster)
				return err
			}
		}
	}
	if rule == "expiry" {
		msg, e = domainReminder(tx, space, key, p, last, now)
		if e != nil || msg == "" {
			return e
		}
	}
	if rule == "tls-expiry" {
		if !p.TLSMilestones {
			return nil
		}
		msg, e = certificateReminder(tx, space, key, p, last, now)
		if e != nil || msg == "" {
			return e
		}
	}
	header := "告警"
	if last > 0 {
		header = "提醒"
	}
	if count > 1 {
		header += fmt.Sprintf("（关联 %d 项）", count)
	}
	if e = environmentNotice(tx, space, key, header, msg, now, cluster); e != nil {
		return e
	}
	_, e = tx.Exec("UPDATE incidents SET notified=? WHERE space=? AND cluster=?", now, space, cluster)
	return e
}
func reminders(tx *sql.Tx, now int64) error {
	var groups [][2]string
	e := scanRows(tx, "SELECT DISTINCT space,cluster FROM incidents WHERE phase='open'", func(row *sql.Rows) error {
		var g [2]string
		if e := row.Scan(&g[0], &g[1]); e != nil {
			return e
		}
		groups = append(groups, g)
		return nil
	})
	if e != nil {
		return e
	}
	for _, g := range groups {
		p, e := getPolicy(tx, g[0])
		if e != nil {
			return e
		}
		if e = notifyGroup(tx, g[0], g[1], p, now); e != nil {
			return e
		}
	}
	return nil
}
