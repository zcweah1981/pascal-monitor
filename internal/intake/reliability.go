package intake

import (
	"database/sql"
	"time"
)

type retentionLimit struct {
	Tier    string
	Seconds int64
}

type reliability struct {
	BackupDays                                        []string
	BackupIssue                                       string
	At, Checked, Backup                               int64
	BackupFailed, DiskKnown, DiskLow                  bool
	Checks, Overdue, Pending, Late, Failed, Uncertain int64
	ProbeChecks, ProbeOverdue                         int64
	DailyRows, Estimate, Uncapped                     int64
	SnapshotEstimate, RequiredRows                    int64
	Limited                                           []retentionLimit `json:",omitempty"`
}

func (db *Store) reliability(tx *sql.Tx, space string, now int64, p policy) (*reliability, error) {
	issue, _ := db.backupError.Load().(string)
	h := &reliability{At: now, Checked: db.checked.Load(), Backup: db.backed.Load(), BackupFailed: issue != "", BackupIssue: issue}
	h.BackupDays = backupDays(db.dir, time.Unix(now, 0).UTC())
	free, ok := availableBytes(db.dir)
	h.DiskKnown = ok
	h.DiskLow = ok && free < 1<<30
	var raw, minute, hour, day, external int64
	// A missing reading has a grace period of two intervals plus transport slack.
	e := scanRows(tx, `WITH clock AS (SELECT CAST(? AS BIGINT) AS t)
 SELECT 0,c.seconds,count(*),sum(CASE WHEN
 c.since < t-2*c.seconds-30 AND coalesce((SELECT s.received FROM samples s WHERE s.space=c.space AND s.resource=c.resource ORDER BY at DESC LIMIT 1),0) < t-2*c.seconds-30
 THEN 1 ELSE 0 END)
 FROM checks c CROSS JOIN clock WHERE c.space=? AND c.since<=t GROUP BY c.seconds
 UNION ALL SELECT 1,c.seconds,count(*),sum(CASE WHEN
 c.since < t-2*c.seconds-30 AND p.paired < t-2*c.seconds-30 AND coalesce((SELECT max(at) FROM probe_samples s WHERE s.space=c.space AND s.resource=c.resource AND s.serial=p.serial),0) < t-2*c.seconds-30
 THEN 1 ELSE 0 END)
 FROM probes p JOIN probe_targets t ON t.space=p.space AND t.name=p.name
 JOIN checks c ON c.space=t.space AND c.resource=t.resource AND c.kind IN ('http','tls','dns')
 CROSS JOIN clock WHERE p.space=? AND p.credential IS NOT NULL AND c.since<=t GROUP BY c.seconds`, func(r *sql.Rows) error {
		var probe bool
		var seconds, n, late int64
		if e := r.Scan(&probe, &seconds, &n, &late); e != nil {
			return e
		}
		rows := func(step int64) int64 { return n * ((86400 + step - 1) / step) }
		h.DailyRows += rows(seconds)
		if probe {
			h.ProbeChecks += n
			h.ProbeOverdue += late
			external += rows(seconds)
			return nil
		}
		h.Checks += n
		h.Overdue += late
		raw += rows(seconds)
		minute += rows(max(60, seconds))
		hour += rows(max(3600, seconds))
		day += n
		return nil
	}, now, space, space)
	if e != nil {
		return nil, e
	}
	// Per-row allocations include indexes. A portable copy uses SQLite
	// even when the online database is PostgreSQL. See TestCapacityPages.
	for _, tier := range []struct {
		name             string
		daily            int64
		days             int
		sqlite, postgres int64
	}{
		{"raw", raw, p.RawDays, 580, 600},
		{"minute", minute, p.RawDays, 670, 830},
		{"hour", hour, p.HourDays, 670, 830},
		{"day", day, p.DayDays, 670, 830},
		{"probe", external, p.RawDays, 460, 560},
	} {
		rows := tier.daily * int64(tier.days)
		kept := min(rows, int64(p.MaxRows))
		cost := tier.sqlite
		if db.postgres {
			cost = tier.postgres
		}
		h.Estimate += kept * cost
		h.Uncapped += rows * cost
		h.SnapshotEstimate += kept * tier.sqlite
		h.RequiredRows = max(h.RequiredRows, rows)
		if kept < rows {
			h.Limited = append(h.Limited, retentionLimit{Tier: tier.name, Seconds: kept * 86400 / tier.daily})
		}
	}
	e = tx.QueryRow(`SELECT count(*) FILTER(WHERE status IN ('pending','sending')),
 count(*) FILTER(WHERE status IN ('pending','sending') AND due<?),
 count(*) FILTER(WHERE status='failed' AND created>=?),
 count(*) FILTER(WHERE status='uncertain') FROM deliveries WHERE space=?`, now-120, now-86400, space).Scan(&h.Pending, &h.Late, &h.Failed, &h.Uncertain)
	return h, e
}

func (db *Store) staleMonitor() bool {
	last := db.checked.Load()
	return last != 0 && db.now().Sub(time.Unix(last, 0)) > 90*time.Second
}
