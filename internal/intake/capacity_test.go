package intake

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

// Include the real WITHOUT ROWID tables and age indexes in the estimate.
func TestCapacityPages(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, e := Open(dir)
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
	run("INSERT INTO spaces VALUES('space12345678901234567890','QA',0);INSERT INTO devices VALUES('space12345678901234567890','dev',NULL,1,1);INSERT INTO scans VALUES('space12345678901234567890','dev',1,1,1,x'00',x'00')")
	run(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<100)
 INSERT INTO resources SELECT 'space12345678901234567890','dev/compose/monitor/service/'||i,'dev',1,x'00' FROM seq`)
	size := func() int64 {
		var n int64
		if e := tx.QueryRow("select page_count*page_size from pragma_page_count,pragma_page_size").Scan(&n); e != nil {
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
	t.Logf("bytes/row raw %.2f aggregate %.2f probe %.2f", float64(after-before)/20000, float64(agg-after)/20000, float64(size()-agg)/20000)
	if after <= before || agg <= after || size() <= agg {
		t.Fatal("missing rows")
	}
}
