package intake

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func capacityFixture(t *testing.T) (*Store, point) {
	t.Helper()
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, e := contractStore(t, dir)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { db.Close() })
	if err := db.loadKey(dir); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO spaces VALUES('space12345678901234567890','QA',0);INSERT INTO devices VALUES('space12345678901234567890','dev',NULL,1,1);INSERT INTO scans VALUES('space12345678901234567890','dev',1,1,1,'{}','{}');
 WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<100)
 INSERT INTO resources SELECT 'space12345678901234567890','dev/compose/monitor/service/'||i,'dev',1,'{}' FROM seq`); err != nil {
		t.Fatal(err)
	}
	val := 12.3456789
	count := uint64(102400000)
	zero := uint64(0)
	p := point{At: 1797775800, State: "ok", Text: "运行中", CPU: &val, Memory: &val, Counter: &count, Restarts: &zero, Instance: strings.Repeat("a", 64), Bytes: &count}
	return db, p
}

// Measure each engine's allocation, including the primary and time indexes.
func TestCapacityPages(t *testing.T) {
	db, p := capacityFixture(t)
	tx, e := db.Begin()
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback()
	run := func(q string, args ...any) {
		if _, e := tx.Exec(q, args...); e != nil {
			t.Fatal(e)
		}
	}
	sizeSQL := "select page_count*page_size from pragma_page_count,pragma_page_size"
	if db.postgres {
		sizeSQL = `SELECT pg_total_relation_size('samples') + pg_total_relation_size('aggregates') + pg_total_relation_size('probe_samples')`
	}
	size := func() int64 {
		var n int64
		if e := tx.QueryRow(sizeSQL).Scan(&n); e != nil {
			t.Fatal(e)
		}
		return n
	}
	a := aggregate{}
	a.add(p)
	a.add(p)
	raw, _ := json.Marshal(p)
	bucket, _ := json.Marshal(a)
	before := size()
	run(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<200)
 INSERT INTO samples SELECT space,key,1797775800+i*30,1797775800+i*30,? FROM seq CROSS JOIN resources`, raw)
	after := size()
	run(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<200)
 INSERT INTO aggregates SELECT space,key,60,1797775800+i*60,? FROM seq CROSS JOIN resources`, bucket)
	agg := size()
	ms, days := 1234, 90
	external, _ := json.Marshal(point{At: 1797775800, State: "ok", Text: "200 · 1234 ms", Code: 200, MS: &ms, Days: &days, Seconds: 60})
	run(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<200)
 INSERT INTO probe_samples SELECT space,'observer1234567890123456',key,1797775800+i*60,? FROM seq CROSS JOIN resources`, external)
	probe := size()
	for _, table := range []string{"samples", "aggregates", "probe_samples"} {
		var n int
		if err := tx.QueryRow("SELECT count(*) FROM " + table).Scan(&n); err != nil || n != 20000 {
			t.Fatal(table, n, err)
		}
	}
	t.Logf("postgres=%t bytes/row raw %.2f aggregate %.2f probe %.2f", db.postgres, float64(after-before)/20000, float64(agg-after)/20000, float64(probe-agg)/20000)
	if after <= before || agg <= after || probe <= agg {
		t.Fatal("missing rows")
	}

	// All readings are younger than a day. The row budget alone must
	// retain the latest 100 intervals per resource, independently per tier.
	pol := defaults()
	pol.MaxRows = 10000
	cfg, err := json.Marshal(pol)
	if err != nil {
		t.Fatal(err)
	}
	run("INSERT INTO policies SELECT id,? FROM spaces", cfg)
	if err := db.prune(tx, 1797775800+200*60); err != nil {
		t.Fatal(err)
	}
	for table, step := range map[string]int{"samples": 30, "aggregates": 60, "probe_samples": 60} {
		var n, resources, oldest, newest int
		err := tx.QueryRow("SELECT count(*),count(distinct resource),min(at),max(at) FROM "+table).Scan(&n, &resources, &oldest, &newest)
		if err != nil || n != pol.MaxRows || resources != 100 || oldest != 1797775800+101*step || newest != 1797775800+200*step {
			t.Fatal("row budget", table, n, resources, oldest, newest, err)
		}
	}
	// Expired rows can leave reusable pages in the live database. Measure
	// the portable backup independently instead of assuming it is the same size.
	allocated := size()
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	dst := filepath.Join(t.TempDir(), "snapshot")
	if err := db.Backup(t.Context(), dst); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(filepath.Join(dst, "intake.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("allocated bytes before %d after %d portable snapshot %d", probe, allocated, info.Size())
	snapshot, err := Open(dst)
	if err != nil {
		t.Fatal(err)
	}
	defer snapshot.Close()
	for _, table := range []string{"samples", "aggregates", "probe_samples"} {
		var n int
		if err := snapshot.QueryRow("SELECT count(*) FROM " + table).Scan(&n); err != nil || n != pol.MaxRows {
			t.Fatal("snapshot row budget", table, n, err)
		}
	}
}

func TestCapacityActivation(t *testing.T) {
	db, p := capacityFixture(t)
	const space, key = "space12345678901234567890", "dev/compose/monitor/service/1"
	since := p.At
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if _, err = tx.Exec("INSERT INTO checks VALUES(?,?,'http',30,?)", space, key, since); err != nil {
		t.Fatal(err)
	}
	insert := func(at, received int64) {
		t.Helper()
		p.At = at
		raw, err := json.Marshal(p)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := tx.Exec("INSERT INTO samples VALUES(?,?,?,?,?)", space, key, at, received, raw); err != nil {
			t.Fatal(err)
		}
	}
	// A delayed old sample and a fast clock on a revoked device must
	// both stay in history without affecting the new check.
	insert(since-1, since+1)
	insert(since+1, since-1)
	if prev, err := lastPoint(tx, space, key, since); err != nil || prev.At != 0 {
		t.Error("previous check leaked into current state", prev.At, err)
	}
	node := &resource{}
	node.Key = key
	c := catalog{Resources: []*resource{node}}
	if err := readStatus(tx, space, &c, since+1); err != nil || node.Latest != nil {
		t.Error("expected pending check", node.Latest, err)
	}
	insert(since, since)
	if ok, err := consecutive(tx, space, key, since, 30, p, 2); err != nil || ok {
		t.Error("earlier check counted towards a new alert", ok, err)
	}
	if prev, err := lastPoint(tx, space, key, since); err != nil || prev.At != since {
		t.Error("missing first current sample", prev.At, err)
	}
	if err := readStatus(tx, space, &c, since+1); err != nil || node.Latest == nil || node.Latest.At != since {
		t.Error("missing current status", node.Latest, err)
	}
}

func TestCapacityRollupResolution(t *testing.T) {
	var bucket aggregate
	for i, cpu := range []float64{100, 20} {
		p := point{At: 1797775800 + int64(i*30), State: "ok", CPU: &cpu}
		applyThresholds(&p, defaults())
		bucket.add(p)
	}
	// The stored average cannot reproduce the brief peak, but the worst
	// state must still tell the user to examine the original samples.
	p := bucket.point()
	if bucket.Samples != 2 || p.CPU == nil || *p.CPU != 60 || p.State != "warn" {
		t.Fatal("lost warning or incorrect average", p)
	}
}

// Follow one incident as raw samples, aggregates and the event expire.
// The hour/day buckets describe the ten observations, not a full hour/day.
func TestCapacityReplayEvidence(t *testing.T) {
	db, _ := capacityFixture(t)
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	const space, key = "space12345678901234567890", "web"
	const start int64 = 1797897600 // UTC midnight
	_, err = tx.Exec(`INSERT INTO resources VALUES('space12345678901234567890','web','dev',1,'{"key":"web","kind":"container","name":"web"}');
 INSERT INTO checks VALUES('space12345678901234567890','web','container',30,0);
 INSERT INTO projects VALUES('space12345678901234567890','shop','Shop');
 INSERT INTO project_resources VALUES('space12345678901234567890','shop','web');`)
	must(err)
	must(captureVersions(tx, space, "confirm", start))
	for at := start; at < start+300; at += 30 {
		v := 20.0
		if at >= start+60 && at < start+150 {
			v = 95
		}
		must(db.record(tx, space, key, point{At: at, State: "ok", Memory: &v}, at))
	}
	for _, test := range []struct {
		age, raw, minutes, hours, days, events int64
	}{
		{0, 10, 5, 1, 1, 1},
		{8, 0, 0, 1, 1, 1},
		{91, 0, 0, 0, 1, 1},
		{181, 0, 0, 0, 1, 0},
		{366, 0, 0, 0, 0, 0},
	} {
		now := start + 300 + test.age*86400
		must(db.prune(tx, now))
		u, err := countSamples(tx, space)
		must(err)
		must(tx.QueryRow("SELECT count(*) FROM incidents WHERE space=?", space).Scan(&u.Events))
		if *u != (usage{Raw: test.raw, Minutes: test.minutes, Hours: test.hours, Days: test.days, Events: test.events}) {
			t.Fatal(test.age, "retained evidence", u)
		}
		o := overview{Space: space}
		if test.days != 0 {
			must(sampleHistory(tx, &o, input{Operation: "day", Target: key, Revision: 8760}, now))
			if len(o.History) != 1 || o.History[0].State != "warn" || o.History[0].Memory == nil || *o.History[0].Memory != 42.5 {
				t.Fatal(test.age, "lost worst state or incorrect mean", o.History)
			}
		}
		if test.age <= 90 {
			in := input{Target: "shop", Revision: 2160}
			must(o.projectBoard(tx, in, now))
			steps := o.Board.Timeline
			if len(steps) != 2 || steps[1].At != start+90 || steps[0].At != start+150 {
				t.Fatal(test.age, "timeline", steps)
			}
			in.Cursor = steps[1].At
			must(o.projectBoard(tx, in, now))
			p := o.Board.Frame[key]
			if len(o.Board.Active) != 1 || (test.raw != 0 && (p.State != "warn" || p.Memory == nil || *p.Memory != 95)) ||
				(test.raw == 0 && (p.State != "unknown" || p.Memory != nil)) {
				t.Fatal(test.age, "replay evidence", p)
			}
		}
	}
}

func TestCapacityForecast(t *testing.T) {
	db, _ := capacityFixture(t)
	const space = "space12345678901234567890"
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	check := func(space string) *reliability {
		t.Helper()
		h, e := db.reliability(tx, space, 1797897600, defaults())
		if e != nil {
			t.Fatal(e)
		}
		return h
	}
	if _, err = tx.Exec("INSERT INTO checks SELECT space,key,'container',30,0 FROM resources"); err != nil {
		t.Fatal(err)
	}
	raw, bucket := int64(580), int64(670)
	if db.postgres {
		raw, bucket = 600, 830
	}
	const longer = 216000 + 36500
	h := check(space)
	if h.DailyRows != 288000 || h.Estimate != 1000000*raw+(1000000+longer)*bucket ||
		h.Uncapped != 2016000*raw+(1008000+longer)*bucket ||
		h.SnapshotEstimate != 1000000*580+(1000000+longer)*670 || h.RequiredRows != 2016000 ||
		len(h.Limited) != 2 || h.Limited[0] != (retentionLimit{"raw", 300000}) || h.Limited[1] != (retentionLimit{"minute", 600000}) {
		t.Fatal("capped", h)
	}
	if _, err = tx.Exec("UPDATE checks SET seconds=120 WHERE resource IN (SELECT key FROM resources ORDER BY key LIMIT 80)"); err != nil {
		t.Fatal(err)
	}
	h = check(space)
	if h.DailyRows != 115200 || h.Estimate != 806400*raw+(604800+longer)*bucket || h.Uncapped != h.Estimate || h.RequiredRows != 806400 ||
		h.SnapshotEstimate != 806400*580+(604800+longer)*670 || len(h.Limited) != 0 {
		t.Fatal("split", h)
	}
	h = check("elsewhere")
	if h.DailyRows != 0 || h.Estimate != 0 || h.Uncapped != 0 || h.RequiredRows != 0 || len(h.Limited) != 0 || h.SnapshotEstimate != 0 {
		t.Fatal("workspace leak", h)
	}
}

// Keep event detection separate from merely retaining a high reading.
// With ideal point samples, every interval and event length below is
// divisible by 15s. Each phase represents the next 15 possible offsets.
func TestCapacitySignal(t *testing.T) {
	db, _ := capacityFixture(t)
	const space, key = "space12345678901234567890", "dev/compose/monitor/service/1"
	const start = int64(1797897600)
	for _, test := range []struct {
		name     string
		duration int64
		stopped  bool
		hits     [5]int
	}{
		{"memory 45s", 45, false, [5]int{1, 1, 0, 0, 0}},
		{"memory 90s", 90, false, [5]int{1, 2, 2, 0, 0}},
		{"memory 180s", 180, false, [5]int{1, 2, 4, 4, 0}},
		{"stopped 45s", 45, true, [5]int{1, 2, 3, 3, 3}},
	} {
		for i, step := range []int64{15, 30, 60, 120, 300} {
			hits := 0
			for offset := int64(0); offset < step; offset += 15 {
				tx, err := db.Begin()
				if err != nil {
					t.Fatal(err)
				}
				if _, err = tx.Exec("INSERT INTO checks VALUES(?,?,'container',?,0)", space, key, step); err != nil {
					tx.Rollback()
					t.Fatal(err)
				}
				var at int64
				for delta := offset - step; ; delta += step {
					at = start + delta
					v := float64(20)
					p := point{At: at, State: "ok", Text: "运行中", Memory: &v}
					if delta >= 0 && delta < test.duration {
						if test.stopped {
							p.State, p.Text, p.Memory = "bad", "容器停止", nil
						} else {
							v = 95
						}
					}
					if err = db.record(tx, space, key, p, at); err != nil {
						tx.Rollback()
						t.Fatal(err)
					}
					if delta >= test.duration {
						break
					}
				}
				var n int
				var opened, ended int64
				err = tx.QueryRow("SELECT count(*),coalesce(min(opened),0),coalesce(max(ended),0) FROM incidents WHERE space=? AND resource=?", space, key).Scan(&n, &opened, &ended)
				tx.Rollback()
				if err != nil || n > 1 {
					t.Fatal(err, n)
				}
				due := start + offset
				if !test.stopped {
					due += step
				}
				if n == 1 && (opened != due || ended != at) {
					t.Fatal(test.name, step, offset, opened, ended)
				}
				hits += n
			}
			t.Logf("%s at %ds, opened and recovered %d/%d", test.name, step, hits, step/15)
			if hits != test.hits[i] {
				t.Fatal("signal or recovery lost", test.name, step, hits)
			}
		}
	}
}

func TestSQLiteHistoryAccounting(t *testing.T) {
	db, _ := capacityFixture(t)
	if db.postgres {
		t.Skip("SQLite connection-local accounting")
	}
	const space = "space12345678901234567890"
	const key = "dev/compose/monitor/service/1"
	check := func(want usage) {
		t.Helper()
		tx, err := db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback()
		view := &overview{Space: space}
		if err = db.policyAction(tx, view, "policy", input{}, 1000); err != nil || view.Usage == nil || *view.Usage != want {
			t.Fatal("policy counters", view.Usage, want, err)
		}
		if err = tx.Commit(); err != nil {
			t.Fatal(err)
		}
	}
	// The first sweep must include records that predate the monitor.
	if _, err := db.Exec("INSERT INTO samples VALUES(?,?,100,100,'{}')", space, key); err != nil {
		t.Fatal(err)
	}
	if err := db.checkOffline(500); err != nil {
		t.Fatal(err)
	}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	for i := 0; i < 2; i++ {
		if _, err = tx.Exec("INSERT INTO samples VALUES(?,?,101,101,'{}') ON CONFLICT DO NOTHING", space, key); err != nil {
			t.Fatal(err)
		}
		for _, period := range []int{60, 3600, 86400} {
			if _, err = tx.Exec("INSERT INTO aggregates VALUES(?,?,?,100,'{}') ON CONFLICT(space,resource,period,at) DO UPDATE SET payload=excluded.payload", space, key, period); err != nil {
				t.Fatal(err)
			}
		}
	}
	if _, err = tx.Exec("INSERT INTO probe_samples VALUES(?,'remote',?,100,'{}')", space, key); err != nil {
		t.Fatal(err)
	}
	// Check the incremental values before a policy read could recount.
	var current usage
	if err = tx.QueryRow("SELECT raw,probes,minutes,hours,days FROM temp.history_counts WHERE space=?", space).
		Scan(&current.Raw, &current.Probes, &current.Minutes, &current.Hours, &current.Days); err != nil ||
		current != (usage{Raw: 2, Probes: 1, Minutes: 1, Hours: 1, Days: 1}) {
		t.Fatal("transaction counters", current, err)
	}
	if err = tx.Rollback(); err != nil {
		t.Fatal(err)
	}
	check(usage{Raw: 1})
	other, err := Open(db.dir)
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	if _, err = other.Exec("INSERT INTO samples VALUES(?,?,102,102,'{}')", space, key); err != nil {
		t.Fatal(err)
	}
	check(usage{Raw: 2})
	db.SetMaxIdleConns(0)
	check(usage{Raw: 2})
	scanCount(t, db, 0, "SELECT count(*) FROM main.sqlite_master WHERE name LIKE 'history_count%'")
}

func TestCapacityTiedCutoff(t *testing.T) {
	db, _ := capacityFixture(t)
	const space = "space12345678901234567890"
	const other = "neighbour"
	const kept = "dev/compose/monitor/service/99"
	p := defaults()
	p.MaxRows = 10001
	cfg, _ := json.Marshal(p)
	if _, err := db.Exec("INSERT INTO policies VALUES(?,?)", space, cfg); err != nil {
		t.Fatal(err)
	}
	// The other space deliberately reuses a device, resource and timestamp
	// that fall in the group being deleted from this space.
	if _, err := db.Exec(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<101)
 INSERT INTO samples SELECT space,key,100+i,100+i,'{}' FROM seq CROSS JOIN resources;
 INSERT INTO aggregates SELECT space,resource,60,at,'{}' FROM samples;
 INSERT INTO aggregates SELECT space,key,3600,101,'{}' FROM resources;
 INSERT INTO probe_samples SELECT space,'probe',resource,at,'{}' FROM samples;
 INSERT INTO spaces VALUES('neighbour','Other',0);
 INSERT INTO devices VALUES('neighbour','dev',NULL,1,1);
 INSERT INTO scans VALUES('neighbour','dev',1,1,1,'{}','{}');
 INSERT INTO resources VALUES('neighbour','dev/compose/monitor/service/1','dev',1,'{}');
 INSERT INTO samples VALUES('neighbour','dev/compose/monitor/service/1',101,101,'{}');
 INSERT INTO aggregates VALUES('neighbour','dev/compose/monitor/service/1',60,101,'{}');
 INSERT INTO probe_samples VALUES('neighbour','probe','dev/compose/monitor/service/1',101,'{}')`); err != nil {
		t.Fatal(err)
	}
	if err := db.checkOffline(500); err != nil {
		t.Fatal(err)
	}
	for _, table := range []string{"samples", "aggregates", "probe_samples"} {
		cond := ""
		if table == "aggregates" {
			cond = " AND period=60"
		}
		var count, adjacent, boundary int
		err := db.QueryRow("SELECT count(*) FILTER(WHERE space=?),count(*) FILTER(WHERE space=?),count(*) FILTER(WHERE space=? AND at=101 AND resource=?) FROM "+table+" WHERE at>0"+cond, space, other, space, kept).Scan(&count, &adjacent, &boundary)
		if err != nil || count != p.MaxRows || adjacent != 1 || boundary != 1 {
			t.Errorf("cutoff %s: %d, adjacent %d, tied row %d: %v", table, count, adjacent, boundary, err)
		}
	}
	scanCount(t, db, 100, "SELECT count(*) FROM aggregates WHERE period=3600")
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	view := &overview{Space: space}
	if err = db.policyAction(tx, view, "policy", input{}, 202); err != nil || view.Usage == nil || view.Usage.Raw != 10001 || view.Usage.Probes != 10001 || view.Usage.Hours != 100 || view.Usage.Minutes != 10001 {
		t.Fatal("retention counters", view.Usage, err)
	}
	// The next expiry should drop the last tied minute at 101, retain all
	// minutes exactly on the cutoff and respect the neighbour's longer TTL.
	p.RawDays++
	cfg, _ = json.Marshal(p)
	if _, err = tx.Exec("INSERT INTO policies VALUES(?,?)", other, cfg); err != nil {
		t.Fatal(err)
	}
	if err = db.prune(tx, 102+7*86400); err != nil {
		t.Fatal(err)
	}
	for id, want := range map[string]int64{space: 10000, other: 1} {
		u, err := countSamples(tx, id)
		if err != nil || u.Raw != want || u.Probes != want || u.Minutes != want || (id == space && u.Hours != 100) {
			t.Fatal("expiry crossed a time, space or period boundary", id, u, err)
		}
		if view, err := db.sampleUsage(tx, id); err != nil || *view != *u {
			t.Fatal("post-expiry counters", id, view, u, err)
		}
	}
}

// Model occupied history in time-ordered batches, independently of ingest
// throughput. Include one extra five-minute prune cycle for raw and minute
// data. A 120s check creates only one occupied minute in every two.
func seedHistoryWindow(t *testing.T, db *Store, p point, now, interval, offset, targets, rawSpan, minuteSpan int) {
	t.Helper()
	p.Seconds = int64(interval)
	for _, tier := range []struct{ period, span int }{
		{0, rawSpan + 300}, {60, minuteSpan + 300}, {3600, 90 * 86400}, {86400, 365 * 86400},
	} {
		step := max(tier.period, interval)
		var body any = p
		query := "INSERT INTO samples SELECT space,key,stamp,stamp,"
		if tier.period > 0 {
			var a aggregate
			for i := 0; i < step/interval; i++ {
				a.add(p)
			}
			body = a
			query = "INSERT INTO aggregates SELECT space,key," + strconv.Itoa(tier.period) + ",stamp,"
		}
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		for end := tier.span / step; end > 0; end -= 200 {
			_, err = db.Exec(`WITH RECURSIVE times(stamp,step,i) AS (
 SELECT CAST(? AS BIGINT),CAST(? AS BIGINT),1
 UNION ALL SELECT stamp+step,step,i+1 FROM times WHERE i<?)
 `+query+`replace(CAST(? AS TEXT),'1797775800',CAST(stamp+CAST(? AS BIGINT) AS TEXT))
 FROM times CROSS JOIN (SELECT space,key FROM resources ORDER BY key LIMIT ? OFFSET ?) AS targets`,
				(now/step-end)*step, step, min(200, end), string(raw), step-interval, targets, offset)
			if err != nil {
				t.Fatal(tier.period, end, err)
			}
		}
	}
}

// Run on a disposable PostgreSQL instance. The mixed time ranges in the
// three tiers can cause even an empty expiry pass to scan the whole table.
func TestCapacityExpiryScan(t *testing.T) {
	if os.Getenv("PASCAL_TEST_PG") == "" || os.Getenv("PASCAL_CAPACITY_SCALE") != "1" {
		t.Skip("set PASCAL_TEST_PG and PASCAL_CAPACITY_SCALE=1 for the PostgreSQL retention test")
	}
	const now = 1797897600
	db, p := capacityFixture(t)
	seedHistoryWindow(t, db, p, now, 30, 0, 100, 300000, 600000)
	if _, err := db.Exec("ANALYZE aggregates"); err != nil {
		t.Fatal(err)
	}
	// The second cutoff expires five minutes, two hours and one day per
	// resource. Both passes see the same data because the first rolls back.
	for _, test := range []struct{ delta, expired int64 }{{0, 0}, {4800, 800}} {
		tx, err := db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		start := time.Now()
		_, err = expireSamples(tx, "space12345678901234567890", defaults(), now+test.delta)
		elapsed := time.Since(start)
		var scanned, deleted int64
		if err == nil {
			err = tx.QueryRow(`SELECT seq_tup_read,n_tup_del FROM pg_stat_xact_user_tables
 WHERE schemaname='pascal' AND relname='aggregates'`).Scan(&scanned, &deleted)
		}
		tx.Rollback()
		if err != nil {
			t.Fatal(err)
		}
		t.Logf("expiry offset=%ds sequential reads=%d deleted=%d elapsed=%v", test.delta, scanned, deleted, elapsed)
		if deleted != test.expired || scanned >= 1000000 {
			t.Errorf("expected %d expired buckets without a full scan", test.expired)
		}
	}
}

// TestCapacityWindow covers the three 100-check plans in docs/capacity.md.
func TestCapacityWindow(t *testing.T) {
	const now = 1797897600 // midnight UTC
	rawSpan, minuteSpan, rawRows, minuteRows := 7*86400, 7*86400, 2016000, 1008000
	fast := 100
	pol := defaults()
	switch os.Getenv("PASCAL_CAPACITY_SCALE") {
	case "1":
		rawSpan, minuteSpan, rawRows, minuteRows = 300000, 600000, 1000000, 1000000
	case "week":
		pol.MaxRows = 2100000
	case "split":
		fast, rawRows, minuteRows = 20, 806400, 604800
	default:
		t.Skip("set PASCAL_CAPACITY_SCALE to 1, week or split for the multi-GiB retention test")
	}
	db, p := capacityFixture(t)
	cfg, err := json.Marshal(pol)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec("INSERT INTO policies SELECT id,? FROM spaces", cfg); err != nil {
		t.Fatal(err)
	}
	started := time.Now()
	seedHistoryWindow(t, db, p, now, 30, 0, fast, rawSpan, minuteSpan)
	if fast < 100 {
		seedHistoryWindow(t, db, p, now, 120, fast, 100-fast, rawSpan, minuteSpan)
	}
	t.Log("seeded", fast, "fast checks", time.Since(started))
	scanCount(t, db, rawRows+fast*10+(100-fast)*2, "SELECT count(*) FROM samples")
	scanCount(t, db, minuteRows+fast*5+(100-fast)*2, "SELECT count(*) FROM aggregates WHERE period=60")
	started = time.Now()
	if err = db.checkOffline(now); err != nil {
		t.Fatal(err)
	}
	t.Log("pruned", time.Since(started))
	check := func(s *Store) {
		t.Helper()
		scanCount(t, s, rawRows, "SELECT count(*) FROM samples")
		scanCount(t, s, minuteRows, "SELECT count(*) FROM aggregates WHERE period=60")
		scanCount(t, s, 216000, "SELECT count(*) FROM aggregates WHERE period=3600")
		scanCount(t, s, 36500, "SELECT count(*) FROM aggregates WHERE period=86400")
		scanCount(t, s, now-rawSpan, "SELECT min(at) FROM samples")
		scanCount(t, s, now-30, "SELECT max(at) FROM samples")
		scanCount(t, s, now-minuteSpan, "SELECT min(at) FROM aggregates WHERE period=60")
		scanCount(t, s, now-60, "SELECT max(at) FROM aggregates WHERE period=60")
		scanCount(t, s, now-90*86400, "SELECT min(at) FROM aggregates WHERE period=3600")
		scanCount(t, s, now-3600, "SELECT max(at) FROM aggregates WHERE period=3600")
		scanCount(t, s, now-365*86400, "SELECT min(at) FROM aggregates WHERE period=86400")
		scanCount(t, s, now-86400, "SELECT max(at) FROM aggregates WHERE period=86400")
		scanCount(t, s, 1, "SELECT heartbeat FROM devices")
		scanCount(t, s, 0, "SELECT count(*) FROM probe_samples")
	}
	check(db)
	size, err := db.storageBytes()
	if err != nil {
		t.Fatal(err)
	}
	t.Log("live bytes", size)
	started = time.Now()
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	o := overview{Space: "space12345678901234567890"}
	if err = sampleHistory(tx, &o, input{Target: "dev/compose/monitor/service/1", Revision: 24}, now); err != nil {
		t.Fatal(err)
	}
	if err = tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if len(o.History) != 240 || o.History[239].At != now-30 {
		t.Fatal("history", len(o.History))
	}
	t.Log("24h history", time.Since(started))
	dst := filepath.Join(t.TempDir(), "snapshot")
	started = time.Now()
	backupDuringReport(t, db, dst)
	t.Log("backup", time.Since(started))
	info, err := os.Stat(filepath.Join(dst, "intake.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Log("snapshot bytes", info.Size())
	target := filepath.Join(t.TempDir(), "restored")
	started = time.Now()
	var restored *Store
	if db.postgres {
		conn := testConnection(t, localPostgres(t))
		if err := RestorePostgres(dst, target, conn); err != nil {
			t.Fatal(err)
		}
		restored, err = OpenPostgres(target, conn)
	} else {
		if err := Restore(dst, target); err != nil {
			t.Fatal(err)
		}
		restored, err = Open(target)
	}
	if err != nil {
		t.Fatal(err)
	}
	defer restored.Close()
	t.Log("restore", time.Since(started))
	check(restored)

	// Re-activating all checks must not scan every retained sample to find
	// that there is no current reading. Exercise the restored indexes too.
	if _, err = restored.Exec("INSERT INTO checks SELECT space,key,'container',30,? FROM resources", now); err != nil {
		t.Fatal(err)
	}
	started = time.Now()
	tx, err = restored.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	p.At = now
	for i := 1; i <= 100; i++ {
		if err = restored.record(tx, o.Space, "dev/compose/monitor/service/"+strconv.Itoa(i), p, now); err != nil {
			t.Fatal(err)
		}
	}
	if err = tx.Commit(); err != nil {
		t.Fatal(err)
	}
	t.Log("first report after activation", time.Since(started))
	scanCount(t, restored, 100, "SELECT count(*) FROM samples WHERE received>=?", now)
	if restored.postgres {
		return
	}
	// Restore starts with a new connection. Time the initial count and the
	// following five-minute sweep separately, then check the console's totals.
	for _, at := range []int64{now, now + 300} {
		started = time.Now()
		if err = restored.checkOffline(at); err != nil {
			t.Fatal(err)
		}
		t.Log("SQLite sweep at +", at-now, "seconds", time.Since(started))
	}
	tx, err = restored.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	view := overview{Space: o.Space}
	started = time.Now()
	if err = restored.policyAction(tx, &view, "policy", input{}, now+300); err != nil {
		t.Fatal(err)
	}
	t.Log("SQLite policy", time.Since(started))
	started = time.Now()
	exact, err := countSamples(tx, o.Space)
	if err != nil || view.Usage == nil || *view.Usage != *exact {
		t.Fatal("restored console counts", view.Usage, exact, err)
	}
	t.Log("SQLite full count", time.Since(started), *exact)
}

func backupDuringReport(t *testing.T, db *Store, dst string) {
	t.Helper()
	done := make(chan error, 1)
	go func() { done <- db.backup(t.Context(), dst, true) }()
	// Wait for PostgreSQL to read samples, between devices and probe_samples,
	// or for the SQLite snapshot to start filling on disk.
	for {
		select {
		case err := <-done:
			t.Fatal("no concurrent report", err)
		case <-time.After(200 * time.Millisecond):
		}
		if db.postgres {
			var reading bool
			err := db.QueryRow(`SELECT EXISTS (SELECT 1 FROM pg_locks
 WHERE database=(SELECT oid FROM pg_database WHERE datname=current_database())
 AND relation='samples'::regclass AND mode='AccessShareLock' AND granted AND pid<>pg_backend_pid())`).Scan(&reading)
			if err != nil {
				<-done
				t.Fatal(err)
			}
			if reading {
				break
			}
		} else {
			files, _ := filepath.Glob(filepath.Join(filepath.Dir(dst), ".pascal-*", "working.sqlite"))
			if len(files) == 1 {
				if f, err := os.Stat(files[0]); err == nil && f.Size() > 1<<20 {
					break
				}
			}
		}
	}
	// Each transaction changes tables on opposite sides of samples in the
	// export order. A torn snapshot would contain just one half of an update.
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	var longest time.Duration
	for n := 1; ; n++ {
		started := time.Now()
		tx, err := db.beginWrite(true)
		if err == nil {
			if _, err = tx.Exec("UPDATE devices SET heartbeat=heartbeat+1"); err == nil {
				_, err = tx.Exec("INSERT INTO probe_samples SELECT space,'external',key,?,'{}' FROM resources", n)
			}
			if err == nil {
				err = tx.Commit()
			} else {
				tx.Rollback()
			}
		}
		if err != nil {
			t.Fatal("concurrent write", err, <-done)
		}
		longest = max(longest, time.Since(started))
		select {
		case err = <-done:
			if err != nil {
				t.Fatal("backup", err)
			}
			t.Log("reports", n, "longest write", longest)
			scanCount(t, db, n+1, "SELECT heartbeat FROM devices")
			scanCount(t, db, n*100, "SELECT count(*) FROM probe_samples")
			return
		case <-tick.C:
		}
	}
}

func TestSQLiteHistoryBatchInterleaved(t *testing.T) {
	db, _ := capacityFixture(t)
	if db.postgres {
		t.Skip("SQLite counters")
	}
	const space = "space12345678901234567890"
	exec := func(q string) {
		t.Helper()
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	exec(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<45)
 INSERT INTO samples SELECT space,key,i,i,'{}' FROM seq CROSS JOIN resources;
 INSERT INTO aggregates SELECT space,resource,60,at,'{}' FROM samples;
 INSERT INTO probe_samples SELECT space,'one',resource,at,'{}' FROM samples`)
	step := func() {
		t.Helper()
		tx, err := db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback()
		if u, err := sqliteUsageBatch(tx, space); err != nil || u != nil {
			t.Fatal("partial totals leaked", u, err)
		}
		if err = tx.Commit(); err != nil {
			t.Fatal(err)
		}
	}
	step()
	// A whole timestamp tie is covered. Late writes behind the cursor must
	// change the counter now, writes ahead must only enter the next batch.
	exec(`DELETE FROM samples WHERE at IN (21,38);
 INSERT INTO samples SELECT space,key,100,10,'{}' FROM resources;
 INSERT INTO samples SELECT space,key,101,90,'{}' FROM resources`)
	step()
	step()
	exec(`DELETE FROM probe_samples WHERE at IN (15,33);
 INSERT INTO probe_samples SELECT space,'two',key,10,'{}' FROM resources`)
	step()
	step()
	exec(`DELETE FROM aggregates WHERE at IN (5,35);
 INSERT INTO aggregates SELECT space,key,3600,1,'{}' FROM resources`)
	if err := db.prepareHistory(t.Context()); err != nil {
		t.Fatal(err)
	}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	got, err := sqliteUsageBatch(tx, space)
	if err != nil || got == nil {
		t.Fatal(err)
	}
	want, err := countSamples(tx, space)
	if err != nil || *want != *got {
		t.Fatal(got, want, err)
	}
}
