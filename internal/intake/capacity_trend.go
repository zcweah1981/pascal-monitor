package intake

import (
	"database/sql"
	"encoding/json"
	"math"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
)

type pressureWindow struct {
	Mean           float64
	Limit          int
	High, BothHigh bool
	Change         *float64
}
type diskOutlook struct {
	Limit  int
	Change *float64
	Hours  int
	Reason string
}
type hostCapacity struct {
	Sources     *agent.DiskSources `json:",omitempty"`
	CPU, Memory *pressureWindow
	Disk        diskOutlook
	Root        *agent.Capacity `json:",omitempty"`
}
type workloadGrowth struct {
	CPU, MiB float64
}

// Two independent 15-minute windows, newest first. A high average alone
// cannot distinguish a burst from sustained pressure.
func recentCapacity(points []point, end, step int64, p policy) *hostCapacity {
	metric := func(limit int, value func(point) *float64) *pressureWindow {
		var result *pressureWindow
		for w := int64(0); w < 2; w++ {
			until := end - w*900
			last := until
			var count, high int64
			var sum float64
			for _, s := range points {
				if s.At > until || s.At <= until-900 {
					continue
				}
				v := value(s)
				if v == nil || s.State == "unknown" {
					continue
				}
				if last-s.At > step*2 {
					return result
				}
				last = s.At
				count++
				sum += *v
				if *v >= float64(limit) {
					high++
				}
			}
			if count*step < 720 || last-(until-900) > step*2 {
				return result
			}
			avg := sum / float64(count)
			over := avg >= float64(limit) && high*3 >= count*2
			if w == 0 {
				result = &pressureWindow{Mean: avg, Limit: limit, High: over}
			} else {
				delta := result.Mean - avg
				result.Change = &delta
				result.BothHigh = result.High && over
			}
		}
		return result
	}
	return &hostCapacity{CPU: metric(p.CPU, func(v point) *float64 { return v.CPU }), Memory: metric(p.Memory, func(v point) *float64 { return v.Memory })}
}

// Compare four six-hour segments. Never extrapolate a cleanup, a single
// large build, a stale tail or a series with missing hourly buckets.
func forecastDisk(hours [24]*float64, current float64, limit int) diskOutlook {
	d := diskOutlook{Limit: limit, Reason: "short"}
	for _, v := range hours {
		if v == nil {
			return d
		}
	}
	change := current - *hours[0]
	d.Change = &change
	d.Reason = "unstable"
	rising := 0
	for i := 1; i <= 24; i++ {
		next := current
		if i < 24 {
			next = *hours[i]
		}
		diff := next - *hours[i-1]
		if diff < -0.5 || diff > min(2.0, change*0.6) && diff > 0.15 {
			return d
		}
		if i%6 == 0 && next-*hours[i-6] > 0.02 {
			rising++
		}
	}
	if change < 0.25 {
		d.Reason = "flat"
		return d
	}
	if rising < 3 || current <= *hours[18]+0.02 {
		return d
	}
	d.Reason = ""
	d.Hours = int(math.Ceil((100 - current) * 24 / change))
	return d
}

// Use existing health data only. Skip old activations, offline devices and
// buckets with less than 80% of the expected samples.
func readCapacity(tx *sql.Tx, space string, c *catalog, now int64) error {
	nodes := map[string]*resource{}
	for _, r := range c.Resources {
		if r.Latest != nil && r.Latest.State != "unknown" && r.Latest.At > 0 && len(r.Checks) > 0 &&
			(r.Kind == "host" || (r.Kind == "container" || r.Kind == "database") && r.Latest.Instance != "") {
			nodes[r.Key] = r
		}
	}
	if len(nodes) == 0 {
		return nil
	}
	levels, err := loadLevels(tx, space)
	if err != nil {
		return err
	}
	starts := map[string]int64{}
	err = scanRows(tx, `SELECT c.resource,c.since,d.paired FROM checks c JOIN resources r ON r.space=c.space AND r.key=c.resource
 JOIN devices d ON d.workspace=c.space AND d.host=r.host WHERE c.space=? AND c.kind IN ('host','container','database') AND d.credential IS NOT NULL`, func(row *sql.Rows) error {
		var key string
		var since, paired int64
		if e := row.Scan(&key, &since, &paired); e != nil {
			return e
		}
		starts[key] = max(since, paired)
		return nil
	}, space)
	if err != nil {
		return err
	}
	hour := now / 3600 * 3600
	for key, n := range nodes {
		since, ok := starts[key]
		if !ok || n.Kind != "host" || n.Latest.Disk == nil || n.Latest.At < since {
			continue
		}
		p := levels.resolve(key, n.Projects)
		var points []point
		err = scanRows(tx, `SELECT payload FROM samples WHERE space=? AND resource=? AND at>=? AND at<=? AND received>=? ORDER BY at DESC LIMIT 121`, func(row *sql.Rows) error {
			var raw []byte
			var v point
			if e := row.Scan(&raw); e != nil {
				return e
			}
			if e := json.Unmarshal(raw, &v); e != nil {
				return e
			}
			points = append(points, v)
			return nil
		}, space, key, max(since, n.Latest.At-1799), n.Latest.At, since)
		if err != nil {
			return err
		}
		step := int64(n.Checks[0].Seconds)
		n.Capacity = recentCapacity(points, n.Latest.At, step, p)
		var hours [24]*float64
		err = scanRows(tx, `SELECT at,payload FROM aggregates WHERE space=? AND resource=? AND period=3600 AND at>=? AND at<?`, func(row *sql.Rows) error {
			var at int64
			var raw []byte
			var a aggregate
			if e := row.Scan(&at, &raw); e != nil {
				return e
			}
			if e := json.Unmarshal(raw, &a); e != nil {
				return e
			}
			if int64(a.Count[2])*step >= 2880 {
				mean := a.Sum[2] / float64(a.Count[2])
				hours[(at-hour+86400)/3600] = &mean
			}
			return nil
		}, space, key, max(since, hour-86400), hour)
		if err != nil {
			return err
		}
		n.Capacity.Disk = forecastDisk(hours, *n.Latest.Disk, p.Disk)
		var raw []byte
		err = tx.QueryRow(`SELECT health FROM telemetry WHERE space=? AND host=? AND seen>=?`, space, n.Host, now-90).Scan(&raw)
		if err != nil && err != sql.ErrNoRows {
			return err
		}
		var latest struct {
			Metrics agent.Metrics
			Sources *agent.DiskSources
		}
		if json.Unmarshal(raw, &latest) == nil {
			if latest.Sources != nil && latest.Sources.Valid(now) && latest.Sources.Current.At >= since {
				n.Capacity.Sources = latest.Sources
				if latest.Sources.Previous != nil && latest.Sources.Previous.At < since {
					latest.Sources.Previous = nil
				}
			}
			if v := percent(latest.Metrics.Root); v != nil && math.Abs(*v-*n.Latest.Disk) < 0.5 {
				n.Capacity.Root = latest.Metrics.Root
			}
		}
	}
	// Two full hours on the same live deployment instance, including memory
	// bytes for containers with no configured memory limit.
	hasContainer := false
	for _, n := range nodes {
		if n.Kind != "host" {
			hasContainer = true
			break
		}
	}
	if !hasContainer {
		return nil
	}
	previous := map[string]aggregate{}
	return scanRows(tx, `SELECT resource,at,payload FROM aggregates WHERE space=? AND period=3600 AND at>=? AND at<? ORDER BY at`, func(row *sql.Rows) error {
		var k string
		var at int64
		var raw []byte
		if e := row.Scan(&k, &at, &raw); e != nil {
			return e
		}
		n := nodes[k]
		since, ok := starts[k]
		if !ok || n == nil || n.Kind == "host" || at < since {
			return nil
		}
		var a aggregate
		if e := json.Unmarshal(raw, &a); e != nil {
			return e
		}
		if !a.SingleInstance || a.Last.Instance != n.Latest.Instance {
			return nil
		}
		if at == hour-7200 {
			previous[k] = a
			return nil
		}
		b, ok := previous[k]
		if !ok {
			return nil
		}
		delta := func(i int) float64 {
			if min(a.Count[i], b.Count[i])*n.Checks[0].Seconds < 2880 {
				return 0
			}
			return a.Sum[i]/float64(a.Count[i]) - b.Sum[i]/float64(b.Count[i])
		}
		var g workloadGrowth
		if cpu := delta(0); cpu >= 10 {
			g.CPU = cpu
		}
		if mib := delta(3) / 1048576; mib >= 128 {
			g.MiB = mib
		}
		if g.CPU > 0 || g.MiB > 0 {
			n.Growth = &g
		}
		return nil
	}, space, hour-7200, hour)
}
