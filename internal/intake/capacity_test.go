package intake

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Measure each engine's allocation, including the primary and time indexes.
func TestCapacityPages(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, e := contractStore(t, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	tx, e := db.Begin()
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback()
	run := func(q string, args ...any) {
		if _, e = tx.Exec(q, args...); e != nil {
			t.Fatal(e)
		}
	}
	run("INSERT INTO spaces VALUES('space12345678901234567890','QA',0);INSERT INTO devices VALUES('space12345678901234567890','dev',NULL,1,1);INSERT INTO scans VALUES('space12345678901234567890','dev',1,1,1,'{}','{}')")
	run(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<100)
 INSERT INTO resources SELECT 'space12345678901234567890','dev/compose/monitor/service/'||i,'dev',1,'{}' FROM seq`)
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
	val := 12.3456789
	count := uint64(102400000)
	zero := uint64(0)
	p := point{At: 1797775800, State: "ok", Text: "运行中", CPU: &val, Memory: &val, Counter: &count, Restarts: &zero, Instance: strings.Repeat("a", 64), Bytes: &count}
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
	if err := prune(tx, 1797775800+200*60); err != nil {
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
	if err := db.loadKey(dir); err != nil {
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
