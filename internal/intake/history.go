package intake

import (
	"database/sql"
	"encoding/json"
	"math"
	"strconv"
)

// Each bucket keeps the last observed state and counters, plus sums/counts
// of valid gauges. Missing measurements never contribute a zero.
type aggregate struct {
	Last           point
	Signals        *signals `json:",omitempty"`
	Sum            [7]float64
	Count          [7]int
	Samples        int
	Worst          string
	SingleInstance bool `json:",omitempty"`
}

func (a *aggregate) add(p point) {
	// Legacy multi-sample buckets have no proof of a single instance.
	a.SingleInstance = p.Instance != "" && (a.Samples == 0 ||
		(a.Samples == 1 || a.SingleInstance) && a.Last.Instance == p.Instance)
	if a.Signals == nil {
		a.Signals = &signals{Partial: a.Samples > 0}
	}
	a.Signals.observe(p)
	if a.Samples == 0 || p.At >= a.Last.At {
		a.Last = p
	}
	a.Samples++
	if a.Worst == "" || p.State == "bad" || p.State == "warn" && a.Worst != "bad" || a.Worst == "ok" {
		a.Worst = p.State
	}
	for i, v := range []*float64{p.CPU, p.Memory, p.Disk, nil, nil, p.RXRate, p.TXRate} {
		if v != nil {
			a.Sum[i] += *v
			a.Count[i]++
		}
	}
	if p.Bytes != nil {
		a.Sum[3] += float64(*p.Bytes)
		a.Count[3]++
	}
	if p.MS != nil {
		a.Sum[4] += float64(*p.MS)
		a.Count[4]++
	}
}
func (a aggregate) point() point {
	p := a.Last
	p.Signals = a.Signals
	if p.Instance != "" && a.Samples > 1 && !a.SingleInstance {
		p.DockerState = ""
		p.Instance, p.Counter, p.Restarts, p.RestartDelta, p.ServiceOnly = "", nil, nil, nil, true
	}
	for i, d := range []**float64{&p.CPU, &p.Memory, &p.Disk, nil, nil, &p.RXRate, &p.TXRate} {
		if d != nil && a.Count[i] > 0 {
			v := a.Sum[i] / float64(a.Count[i])
			*d = &v
		}
	}
	if a.Count[3] > 0 {
		v := uint64(a.Sum[3] / float64(a.Count[3]))
		p.Bytes = &v
	}
	if a.Count[4] > 0 {
		v := int(math.Round(a.Sum[4] / float64(a.Count[4])))
		p.MS = &v
	}
	if p.State != a.Worst {
		p.State = a.Worst
		p.Text = "时段内有异常或缺失"
	}
	return p
}
func rollup(tx *sql.Tx, space, key string, p point) error {
	for _, period := range []int64{60, 3600, 86400} {
		at := p.At / period * period
		var a aggregate
		var b []byte
		err := tx.QueryRow("SELECT payload FROM aggregates WHERE space=? AND resource=? AND period=? AND at=?", space, key, period, at).Scan(&b)
		if err == nil {
			if e := json.Unmarshal(b, &a); e != nil {
				return e
			}
		} else if err != sql.ErrNoRows {
			return err
		}
		a.add(p)
		b, err = json.Marshal(a)
		if err != nil {
			return err
		}
		if _, err = tx.Exec("INSERT INTO aggregates VALUES(?,?,?,?,?) ON CONFLICT(space,resource,period,at) DO UPDATE SET payload=excluded.payload", space, key, period, at, b); err != nil {
			return err
		}
	}
	return nil
}
func sampleHistory(tx *sql.Tx, o *overview, in input, now int64) error {
	period := 0
	switch in.Operation {
	case "minute":
		period = 60
	case "day":
		period = 86400
	case "hour":
		period = 3600
	case "":
	default:
		return badBody
	}
	switch in.Revision {
	case 1, 24, 168:
	case 720, 2160, 8760:
		if period != 3600 && period != 86400 {
			return badBody
		}
	case 17520, 26280:
		if period != 86400 {
			return badBody
		}
	default:
		return badBody
	}
	if period == 86400 && in.Revision < 24 {
		return badBody
	}
	from, to := now-in.Revision*3600, now+20
	if in.Cursor != 0 {
		if in.Cursor < 1 || in.Cursor > now || period != 0 || in.Revision != 1 {
			return badBody
		}
		from, to = in.Cursor-1800, min(now+20, in.Cursor+1800)
	}
	query := "SELECT at,payload,received FROM samples WHERE space=? AND resource=? AND at BETWEEN ? AND ?"
	width := max(int64(1), in.Revision*3600/240)
	if period != 0 {
		query = "SELECT at,payload,0 FROM aggregates WHERE space=? AND resource=? AND at BETWEEN ? AND ? AND period=" + strconv.Itoa(period)
		if period == 86400 {
			from = (now/86400 - in.Revision/24 + 1) * 86400
			width = 86400
		}
	}
	// Fold every row into a bounded set of display intervals. Keep the last
	// point for existing clients, and carry extrema independently of its state.
	var last int64
	var evidence *signals
	return scanRows(tx, query+" ORDER BY at", func(r *sql.Rows) error {
		var at, received int64
		var raw []byte
		if e := r.Scan(&at, &raw, &received); e != nil {
			return e
		}
		var p point
		if period == 0 {
			if e := json.Unmarshal(raw, &p); e != nil {
				return e
			}
		} else {
			var a aggregate
			if e := json.Unmarshal(raw, &a); e != nil {
				return e
			}
			p = a.point()
		}
		if evidence == nil || at/width != last {
			last = at / width
			evidence = &signals{}
			o.History = append(o.History, point{})
		}
		if period == 0 {
			evidence.observe(p)
		} else {
			evidence.merge(p.Signals)
		}
		if in.Cursor != 0 {
			p.Received = received
		}
		p.Signals = evidence
		o.History[len(o.History)-1] = p
		return nil
	}, o.Space, in.Target, from, to)
}

func (db *Store) prune(tx *sql.Tx, now int64) error {
	spaces, e := expireMetadata(tx, now)
	if e != nil {
		return e
	}
	for _, space := range spaces {
		if _, e = db.trimHistory(tx, space, now); e != nil {
			return e
		}
	}
	return nil
}

func expireMetadata(tx *sql.Tx, now int64) ([]string, error) {
	var spaces []string
	if e := scanRows(tx, "SELECT id FROM spaces", func(r *sql.Rows) error {
		var id string
		if e := r.Scan(&id); e != nil {
			return e
		}
		spaces = append(spaces, id)
		return nil
	}); e != nil {
		return nil, e
	}
	if _, e := tx.Exec("DELETE FROM agent_cost WHERE at<=?", now-86400); e != nil {
		return nil, e
	}
	if _, e := tx.Exec("DELETE FROM probes WHERE code IS NOT NULL AND expires<=?", now); e != nil {
		return nil, e
	}
	for _, space := range spaces {
		p, e := getPolicy(tx, space)
		if e != nil {
			return nil, e
		}
		for _, stmt := range []string{
			"DELETE FROM topology_versions WHERE space=? AND until<? AND until IS NOT NULL",
			"DELETE FROM incidents WHERE space=? AND ended<? AND ended>0",
			"DELETE FROM deliveries WHERE space=? AND created<? AND status NOT IN ('pending','sending','uncertain')",
		} {
			if _, e = tx.Exec(stmt, space, now-int64(p.EventDays)*86400); e != nil {
				return nil, e
			}
		}
	}
	return spaces, nil
}

func expireSamples(tx *sql.Tx, space string, p policy, now int64) (bool, error) {
	changed := false
	remove := func(query string, args ...any) error {
		res, err := tx.Exec(query, args...)
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		changed = changed || n > 0
		return err
	}
	cutoff := now - int64(p.RawDays)*86400
	if err := remove("DELETE FROM probe_samples WHERE space=? AND at<?", space, cutoff); err != nil {
		return false, err
	}
	if err := remove("DELETE FROM samples WHERE space=? AND received<?", space, cutoff); err != nil {
		return false, err
	}
	// Periods share a timestamp histogram. The first bucket of each tier
	// bounds the index range even when older tiers span a full year.
	for _, tier := range []struct{ period, days int }{{60, p.RawDays}, {3600, p.HourDays}, {86400, p.DayDays}} {
		if err := remove(`DELETE FROM aggregates WHERE space=? AND period=? AND at<?
 AND at>=(SELECT min(at) FROM aggregates WHERE space=? AND period=?)`,
			space, tier.period, now-int64(tier.days)*86400, space, tier.period); err != nil {
			return false, err
		}
	}
	return changed, nil
}

// Count and delete against one snapshot. OFFSET would visit up to MaxRows
// full records even when only a few old rows needed to be removed.
func (db *Store) trimHistory(tx *sql.Tx, space string, now int64) (bool, error) {
	p, e := getPolicy(tx, space)
	if e != nil {
		return false, e
	}
	limit := int64(p.MaxRows)
	trimmed, e := expireSamples(tx, space, p, now)
	if e != nil {
		return false, e
	}
	u, e := db.sampleUsage(tx, space)
	if e != nil {
		return false, e
	}
	for _, q := range []struct {
		count                         int64
		table, keys, condition, order string
	}{
		{u.Raw, "samples", "resource,at", "", "received,resource,at"},
		{u.Probes, "probe_samples", "serial,resource,at", "", "at,serial,resource"},
		{u.Minutes, "aggregates", "resource,period,at", " AND period=60", "at,resource"},
		{u.Hours, "aggregates", "resource,period,at", " AND period=3600", "at,resource"},
		{u.Days, "aggregates", "resource,period,at", " AND period=86400", "at,resource"},
	} {
		if q.count <= limit {
			continue
		}
		trimmed = true
		// Use the full key to resolve timestamp ties, including probe origin.
		inSpace := " FROM " + q.table + " WHERE space=?"
		oldest := "SELECT " + q.keys + inSpace + q.condition + " ORDER BY " + q.order + " LIMIT ?"
		if _, e = tx.Exec("DELETE"+inSpace+" AND ("+q.keys+") IN ("+oldest+")", space, space, q.count-limit); e != nil {
			return false, e
		}
	}
	return trimmed, nil
}
