package intake

import (
	"database/sql"
	"encoding/json"
	"slices"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/business"
	"github.com/zcweah1981/pascal-monitor/internal/operations"
)

// The job remains the sole owner of history, policy and incident identity.
type probeTransfer struct {
	Endpoint                                 agent.Endpoint
	Active                                   bool
	Started, Last, Matches, Cadence, Standby int64
	Instance                                 string
}

func (o *overview) transferProbe(tx *sql.Tx, in input, now int64) error {
	// Serialize source changes with receipts and deadline expiry.
	if _, err := tx.Exec("UPDATE job_monitors SET due=due WHERE space=? AND resource=?", o.Space, in.JobID); err != nil {
		return err
	}
	var raw []byte
	var since, seconds, beat int64
	err := tx.QueryRow(`SELECT j.payload,coalesce(c.since,0),coalesce(c.seconds,0),coalesce(v.heartbeat,0)
 FROM job_monitors j JOIN active_resources a ON a.space=j.space AND a.key=j.resource
 JOIN dependencies d ON d.space=j.space AND d.target=j.resource
 JOIN active_resources r ON r.space=d.space AND r.key=d.source
 LEFT JOIN checks c ON c.space=r.space AND c.resource=r.key AND c.kind IN ('container','database')
 LEFT JOIN devices v ON v.workspace=r.space AND v.host=r.host AND v.credential IS NOT NULL
 WHERE j.space=? AND j.resource=? AND d.source=? AND d.evidence IN ('health_tcp','health_http','health_udp')`, o.Space, in.JobID, in.Target).Scan(&raw, &since, &seconds, &beat)
	if err == sql.ErrNoRows {
		return invalid
	}
	if err != nil {
		return err
	}
	var j jobState
	if err = json.Unmarshal(raw, &j); err != nil {
		return err
	}
	t := j.Transfer
	if in.Operation == "observer" {
		if t == nil || t.Active && (t.Standby < t.Started || now-t.Standby > min(j.Interval, 90)) {
			return conflict
		}
		j.Transfer = nil
	} else {
		p, err := lastPoint(tx, o.Space, in.Target, since)
		if err != nil {
			return err
		}
		if len(in.Ports) != 1 {
			return badBody
		}
		e := in.Ports[0]
		if seconds <= 0 || !e.Valid() || j.Source != "health_"+e.Kind || !slices.Contains(p.Options, e) || beat == 0 || now-beat >= 90 || p.Instance == "" || p.Instance != in.Digest || now-p.At > max(90, seconds*2) || j.Phase != "ok" || j.Sample == nil || now-j.Run > min(90, j.Interval) || j.Due <= now || seconds*2 > j.Interval {
			return conflict
		}
		switch in.Operation {
		case "compare":
			if t != nil {
				return conflict
			}
			j.Transfer = &probeTransfer{Endpoint: e, Started: now, Instance: p.Instance}
		case "takeover":
			if t == nil || t.Active || t.Endpoint != e || t.Instance != p.Instance || t.Matches < 2 || now-t.Last > max(60, seconds*2) || j.Run < t.Started || j.Buffer != nil && j.Buffer.Pending > 0 {
				return conflict
			}
			// Match the existing observer cadence on the resident sampling grid.
			t.Cadence = seconds
			if in.Cursor != 0 {
				if in.Cursor < seconds || in.Cursor%seconds != 0 || in.Cursor > j.Interval/2 {
					return badBody
				}
				t.Cadence = in.Cursor
			}
			t.Active = true
			t.Started = now
			j.Buffer = nil
		default:
			return badBody
		}
	}
	if err := saveJob(tx, o.Space, in.JobID, j); err != nil {
		return err
	}
	return o.changed(tx, "probe-"+in.Operation, in.JobID, now)
}

func probeSample(r agent.ProbeResult) business.Sample {
	if r.Kind == "udp" {
		b := r.State == "ok"
		return business.Sample{Bound: &b}
	}
	if r.State == "bad" && r.Code == 0 {
		return business.Sample{Failure: "connect"}
	}
	ms := int64(r.MS)
	s := business.Sample{MS: &ms}
	if r.Kind == "http" {
		status := int64(r.Code)
		s.Status = &status
	}
	return s
}

func (db *Store) routeProbes(tx *sql.Tx, space, host string, h operations.Health, now int64, history bool, plans map[string][]agent.Endpoint) error {
	type link struct {
		parent, key string
		j           jobState
	}
	var links []link
	q := `SELECT d.source,d.target,j.payload FROM dependencies d
 JOIN active_resources r ON r.space=d.space AND r.key=d.source
 JOIN checks c ON c.space=r.space AND c.resource=r.key AND c.kind IN ('container','database')
 JOIN active_resources a ON a.space=d.space AND a.key=d.target
 JOIN job_monitors j ON j.space=d.space AND j.resource=d.target
 WHERE d.space=? AND r.host=? AND d.evidence IN ('health_tcp','health_http','health_udp')`
	if db.postgres {
		q += " FOR UPDATE OF j"
	}
	err := scanRows(tx, q, func(rows *sql.Rows) error {
		var l link
		var raw []byte
		if err := rows.Scan(&l.parent, &l.key, &raw); err != nil {
			return err
		}
		if err := json.Unmarshal(raw, &l.j); err != nil {
			return err
		}
		if l.j.Transfer != nil {
			links = append(links, l)
		}
		return nil
	}, space, host)
	if err != nil {
		return err
	}
	for _, l := range links {
		j := l.j
		t := j.Transfer
		if !history {
			plans[l.parent] = append(plans[l.parent], t.Endpoint)
		}
		v := h.Containers[l.parent]
		i := slices.IndexFunc(v.Results, func(r agent.ProbeResult) bool { return r.Endpoint == t.Endpoint })
		valid := i >= 0 && v.Results[i].State != "unknown" && (v.State == "healthy" || v.State == "running" || v.State == "unhealthy")
		if !t.Active {
			if history || h.At <= t.Last || h.At < t.Started || h.At-t.Last < 15 {
				continue
			}
			match := valid && v.Instance == t.Instance && j.Phase == "ok" && j.Sample != nil && now-j.Run <= min(j.Interval, 90) && j.Due > now
			if match {
				s := probeSample(v.Results[i])
				state, _ := s.Result(j.Source, j.Timeout)
				match = state == "ok" && (s.Status == nil || j.Sample.Status != nil && *s.Status == *j.Sample.Status)
			}
			if !match || h.At-t.Last > 90 {
				t.Matches = 0
			}
			if match {
				t.Matches++
			}
			t.Last = h.At
		} else {
			if !valid || h.At < t.Started {
				continue
			}
			s := probeSample(v.Results[i])
			if history {
				if h.At < j.Run {
					if err := backfill(tx, space, l.key, &j, now, []business.Observation{{Run: h.At, Sample: s}}); err != nil {
						return err
					}
				}
				continue
			}
			if h.At <= j.Run || h.At-j.Run < t.Cadence-3 && j.Run >= t.Started || now <= j.Updated || now-h.At >= min(j.Interval, 60) {
				continue
			}
			if err := db.expireJob(tx, space, l.key, &j, now); err != nil {
				return err
			}
			j.Run, j.Beat, j.Due, j.Sample = h.At, now, now+j.Interval, &s
			j.Phase, j.Fault = j.observation()
			if j.Phase == "ok" {
				j.LastSuccess = now
			}
			if err := db.jobChange(tx, space, l.key, &j, now); err != nil {
				return err
			}
		}
		if err := saveJob(tx, space, l.key, j); err != nil {
			return err
		}
	}
	return nil
}
