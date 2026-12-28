package intake

import (
	"database/sql"
	"encoding/json"
	"github.com/zcweah1981/pascal-monitor/internal/business"
	"reflect"
)

// The credential row is locked by receipt. Only a newer live observation may
// unlock replay. Never advance deadlines or evaluate incidents from a replay.
func backfill(tx *sql.Tx, space, key string, j *jobState, now int64, points []business.Observation) error {
	if !business.Source(j.Source) || len(points) > business.BatchSize {
		return badBody
	}
	policy, err := getPolicy(tx, space)
	if err != nil {
		return err
	}
	cutoff := max(j.Created-5, now-min(int64(policy.RawDays)*86400, business.MaxAge))
	var last int64
	for _, v := range points {
		if v.Run <= last || v.Run >= j.Run || v.Run > now {
			return stale
		}
		last = v.Run
		state, text := v.Sample.Result(j.Source, j.Timeout)
		if state == "" || v.Sample.LastOK != nil && (*v.Sample.LastOK > v.Run+10 || *v.Sample.LastBad > v.Run+10) {
			return badBody
		}
		if v.Run < cutoff {
			j.Skipped++
			continue
		}
		// Old live samples were keyed by arrival. The receipt API accepts up
		// to five seconds of clock skew and strictly less than one minute late.
		duplicate, occupied := false, false
		// A live reading sent first on reconnect may shift the cadence.
		// Check each replay against the preceding run, not the new phase.
		window := int64(5)
		if t := j.Transfer; t != nil && t.Active {
			window = max(window, t.Cadence)
		}
		err := scanRows(tx, "SELECT at,payload FROM samples WHERE space=? AND resource=? AND at BETWEEN ? AND ?", func(row *sql.Rows) error {
			var at int64
			var b []byte
			if err := row.Scan(&at, &b); err != nil {
				return err
			}
			var p point
			if err := json.Unmarshal(b, &p); err != nil {
				return err
			}
			if at == v.Run {
				occupied = true
			}
			if t := j.Transfer; t != nil && t.Active && p.Job != nil && p.Job.Sample != nil &&
				p.Job.Run >= t.Started && p.Job.Run < v.Run && v.Run-p.Job.Run < t.Cadence-3 {
				duplicate = true
			}
			if p.Job != nil && p.Job.Sample != nil && p.Job.Run == v.Run {
				if !reflect.DeepEqual(p.Job.Sample, &v.Sample) {
					return stale
				}
				duplicate = true
			}
			return nil
		}, space, key, v.Run-window, v.Run+59)
		if err != nil {
			return err
		}
		if duplicate {
			continue
		}
		if occupied {
			j.Skipped++
			continue
		}
		// A historical window is not evidence of a missed schedule. Use only
		// the numeric reading, without reconstructing previous cadence settings.
		p := point{At: v.Run, State: state, Text: text, Seconds: j.Interval, Job: &jobEvidence{Run: v.Run, Received: now, Sample: &v.Sample}}
		if v.Sample.MS != nil {
			ms := int(*v.Sample.MS)
			p.MS = &ms
		}
		if v.Sample.Used != nil {
			n := uint64(*v.Sample.Used)
			p.Bytes = &n
		}
		raw, err := json.Marshal(p)
		if err != nil {
			return err
		}
		if _, err = tx.Exec("INSERT INTO samples VALUES(?,?,?,?,?)", space, key, p.At, now, raw); err != nil {
			return err
		}
		if err = rollup(tx, space, key, p); err != nil {
			return err
		}
		j.Backfilled++
		j.LastBackfill = now
	}
	return saveJob(tx, space, key, *j)
}
