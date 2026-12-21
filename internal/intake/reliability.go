package intake

import (
	"database/sql"
	"time"
)

type reliability struct {
	At, Checked, Backup                               int64
	BackupFailed, DiskKnown, DiskLow                  bool
	Checks, Overdue, Pending, Late, Failed, Uncertain int64
	ProbeChecks, ProbeOverdue                         int64
	DailyRows, Estimate, Uncapped                     int64
}

func (db *Store) reliability(tx *sql.Tx, space string, now int64, p policy) (*reliability, error) {
	h := &reliability{At: now, Checked: db.checked.Load(), Backup: db.backed.Load(), BackupFailed: db.backupError.Load()}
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
			external += rows(seconds) * int64(p.RawDays)
			return nil
		}
		h.Checks += n
		h.Overdue += late
		raw += rows(seconds) * int64(p.RawDays)
		minute += rows(max(60, seconds)) * int64(p.RawDays)
		hour += rows(max(3600, seconds)) * int64(p.HourDays)
		day += n * int64(p.DayDays)
		return nil
	}, now, space, space)
	if e != nil {
		return nil, e
	}
	// Rounded SQLite page costs from TestCapacityPages, including time indexes.
	for _, rows := range []int64{raw, minute, hour, day, external} {
		h.Estimate += min(rows, int64(p.MaxRows)) * 640
		h.Uncapped += rows * 640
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
