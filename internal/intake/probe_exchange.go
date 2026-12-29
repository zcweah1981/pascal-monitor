package intake

import (
	"database/sql"
	"encoding/json"
	"io"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
	"github.com/zcweah1981/pascal-monitor/internal/webprobe"
)

func (db *Store) probeExchange(op, token string, body io.Reader) (any, error) {
	dec := json.NewDecoder(body)
	dec.DisallowUnknownFields()
	parse := func(dst any) bool {
		return dec.Decode(dst) == nil && dec.Decode(new(any)) == io.EOF
	}
	now := db.now().Unix()
	if op == "probe-pair" {
		var req struct{ Host string }
		if !parse(&req) || !discovery.ValidIdentifier(req.Host) {
			return nil, badBody
		}
		key := secret()
		var space string
		err := db.QueryRow(`UPDATE probes SET credential=?,code=NULL,expires=0,paired=? WHERE name=? AND code=? AND expires>? RETURNING space`, digest(key), now, req.Host, digest(token), now).Scan(&space)
		return map[string]string{"token": key}, err
	}
	tx, e := db.Begin()
	if e != nil {
		return nil, e
	}
	defer tx.Rollback()
	var p probeIdentity
	e = tx.QueryRow("SELECT space,name,serial,beat,recovered FROM probes WHERE credential=?", digest(token)).Scan(&p.space, &p.name, &p.serial, &p.beat, &p.recovered)
	if e != nil {
		return nil, e
	}
	if op == "probe-pull" {
		var beat webprobe.Heartbeat
		if !parse(&beat) || beat.Control != "ready" && beat.Control != "unready" && beat.Control != "unreachable" {
			return nil, badBody
		}
		jobs, err := p.pull(tx, beat, now)
		if err != nil {
			return nil, err
		}
		return jobs, tx.Commit()
	}
	var report webprobe.Report
	if !parse(&report) || len(report.Lease) != 64 {
		return nil, badBody
	}
	if e = db.recordProbe(tx, p, report, now); e != nil {
		return nil, e
	}
	return map[string]bool{"ok": true}, tx.Commit()
}

type probeIdentity struct {
	space, name, serial string
	beat, recovered     int64
}

func (p probeIdentity) pull(tx *sql.Tx, beat webprobe.Heartbeat, now int64) (webprobe.Batch, error) {
	var batch webprobe.Batch
	// Only a gap observed by the server can invalidate the previous readings.
	var gap int64
	if p.beat != 0 && now-p.beat >= 90 {
		gap = now - p.beat
		p.recovered = now
	}
	if _, e := tx.Exec(`UPDATE probes SET beat=?,control=?,gap=CASE WHEN ?>0 THEN ? ELSE gap END,recovered=? WHERE serial=?`, now, beat.Control, gap, gap, p.recovered, p.serial); e != nil {
		return batch, e
	}
	var keys []string
	e := scanRows(tx, `SELECT t.resource,c.kind,coalesce(s.scheme,'https'),json_extract(CAST(r.node AS TEXT),'$.name')
 FROM probe_targets t JOIN checks c ON c.space=t.space AND c.resource=t.resource
 JOIN resources r ON r.space=t.space AND r.key=t.resource
 LEFT JOIN protocols s ON s.space=t.space AND s.resource=t.resource
 WHERE t.space=? AND t.name=? AND t.deadline<=? AND c.kind IN ('http','tls','dns') AND c.since<=?
 AND NOT EXISTS(SELECT 1 FROM probe_samples x WHERE x.space=t.space AND x.serial=? AND x.resource=t.resource
 AND x.at>=c.since AND x.at>=? AND x.at>?-c.seconds)
 ORDER BY coalesce((SELECT max(at) FROM probe_samples x WHERE x.space=t.space AND x.serial=? AND x.resource=t.resource),0),t.resource LIMIT 16`,
		func(row *sql.Rows) error {
			var job webprobe.Job
			var key string
			if err := row.Scan(&key, &job.Kind, &job.Scheme, &job.Domain); err != nil {
				return err
			}
			job.SplitName()
			// Up to 16 assigned targets. Skip unsupported paths before the batch cap.
			if len(batch.Jobs) >= 4 || job.Path != "" && !beat.Paths {
				return nil
			}
			if !job.Valid() {
				return invalid
			}
			job.Lease = secret()
			keys = append(keys, key)
			batch.Jobs = append(batch.Jobs, job)
			return nil
		}, p.space, p.name, now, now, p.serial, p.recovered, now, p.serial)
	if e != nil {
		return batch, e
	}
	for i, job := range batch.Jobs {
		if _, e = tx.Exec(`UPDATE probe_targets SET lease=?,deadline=? WHERE space=? AND name=? AND resource=?`, digest(job.Lease), now+45, p.space, p.name, keys[i]); e != nil {
			return batch, e
		}
	}
	return batch, nil
}

func (db *Store) recordProbe(tx *sql.Tx, p probeIdentity, report webprobe.Report, now int64) error {
	var key string
	var q webprobe.Job
	var since, seconds int64
	e := tx.QueryRow(`SELECT t.resource,c.kind,coalesce(s.scheme,'https'),json_extract(CAST(r.node AS TEXT),'$.name'),c.since,c.seconds
 FROM probe_targets t JOIN checks c ON c.space=t.space AND c.resource=t.resource
 JOIN resources r ON r.space=t.space AND r.key=t.resource
 LEFT JOIN protocols s ON s.space=t.space AND s.resource=t.resource
 WHERE t.space=? AND t.name=? AND t.lease=? AND t.deadline>? AND c.since<=?`, p.space, p.name, digest(report.Lease), now, now).Scan(&key, &q.Kind, &q.Scheme, &q.Domain, &since, &seconds)
	if e == sql.ErrNoRows {
		return stale
	}
	if e != nil {
		return e
	}
	q.SplitName()
	if !q.Valid() || !report.Result.Valid(q.Target) {
		return badBody
	}
	if _, e = tx.Exec("UPDATE probe_targets SET lease=NULL,deadline=0 WHERE space=? AND name=? AND resource=?", p.space, p.name, key); e != nil {
		return e
	}
	pol, e := effective(tx, p.space, key)
	if e != nil {
		return e
	}
	v := webPoint(q.Target, report.Result, now)
	v.Seconds = seconds
	if e = applyCheckThresholds(tx, p.space, key, q.Kind, &v, pol); e != nil {
		return e
	}
	raw, e := json.Marshal(v)
	if e != nil {
		return e
	}
	if _, e = tx.Exec("INSERT INTO probe_samples VALUES(?,?,?,?,?)", p.space, p.serial, key, now, raw); e != nil {
		return e
	}
	if v.State == "unknown" {
		return nil
	}
	want := pol.Failures
	if v.State == "ok" {
		want = pol.Recoveries
	} else if v.State == "warn" {
		want = pol.Pressure
	}
	ok, e := consecutiveSeries(tx, `SELECT payload FROM probe_samples WHERE space=? AND serial=? AND resource=? AND at>=? ORDER BY at DESC LIMIT ?`, seconds, v, want, p.space, p.serial, key, max(since, p.recovered), want)
	if e != nil || !ok {
		return e
	}
	return db.incident(tx, p.space, key, "probe:"+p.name, v.State != "ok", "外部探针 "+p.name+" · "+v.Text, now)
}
