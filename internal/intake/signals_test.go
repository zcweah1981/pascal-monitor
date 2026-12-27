package intake

import (
	"encoding/json"
	"os"
	"testing"
)

func TestPeakAndIncidentWindow(t *testing.T) {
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
	_, e = tx.Exec(`INSERT INTO spaces VALUES('a','QA',0);
 INSERT INTO devices VALUES('a','dev',NULL,1,1);
 INSERT INTO scans VALUES('a','dev',1,1,1,'{}','{}');
 INSERT INTO resources VALUES('a','web','dev',1,'{}');`)
	if e != nil {
		t.Fatal(e)
	}
	at := int64(1900800000)
	for i, n := range []float64{20, 99, 4} {
		p := point{At: at + int64(i*15), State: "ok", CPU: &n, Instance: "first"}
		if i == 1 {
			p.State = "warn"
			p.Text = "pressure"
		}
		if i == 2 {
			p.Instance = "next"
		}
		raw, _ := json.Marshal(p)
		if _, e = tx.Exec("INSERT INTO samples VALUES(?,?,?,?,?)", "a", "web", p.At, p.At, raw); e != nil {
			t.Fatal(e)
		}
		if e = rollup(tx, "a", "web", p); e != nil {
			t.Fatal(e)
		}
	}
	for _, op := range []string{"", "minute", "hour", "day"} {
		o := overview{Space: "a"}
		if e = sampleHistory(tx, &o, input{Target: "web", Revision: 24, Operation: op}, at+50); e != nil || len(o.History) != 1 {
			t.Fatal(op, e, len(o.History))
		}
		p := o.History[0]
		if p.Signals == nil || p.Signals.Peaks["CPU"] != (peak{at + 15, 99, "first"}) || p.Signals.Fault == nil || p.Signals.Fault.At != at+15 {
			t.Fatal("lost peak", op)
		}
		if op != "" && (!p.ServiceOnly || *p.CPU != 41) {
			t.Fatal("attribution or mean", op)
		}
	}
	o := overview{Space: "a"}
	if e = sampleHistory(tx, &o, input{Target: "web", Revision: 1, Cursor: at + 20}, at+90000); e != nil || len(o.History) != 3 {
		t.Fatal("event window", e)
	}
}
func TestNetworkAndRestart(t *testing.T) {
	a, b := uint64(2), uint64(32)
	prev := point{At: 100, RX: &a, TX: &b, Counter: &a, Restarts: &a, Instance: "a"}
	for _, test := range []point{{At: 130, Instance: "b", Restarts: &b, Counter: &b}, {At: 210, Instance: "a", Restarts: &b, Counter: &b}} {
		test.deltas(prev, 30)
		if test.CPU != nil || test.RestartDelta != nil {
			t.Fatal("gap")
		}
	}
	p := point{At: 130, Instance: "a", RX: &b, TX: &a, Restarts: &b, Counter: &b}
	p.deltas(prev, 30)
	if p.TXRate != nil || *p.RXRate != 1 || *p.RestartDelta != 30 || p.CPU != nil {
		t.Fatal("reset")
	}
	legacy := aggregate{Samples: 2}
	legacy.add(p)
	if !legacy.Signals.Partial {
		t.Fatal("legacy")
	}
}

func TestRestartPressure(t *testing.T) {
	n, m := uint64(4), uint64(5)
	prev := point{At: 100, Instance: "a", Restarts: &n}
	for _, test := range []struct{ instance, state, want string }{
		{"a", "ok", "warn"}, {"a", "bad", "bad"}, {"a", "unknown", "unknown"}, {"b", "ok", "ok"},
	} {
		p := point{At: 130, Instance: test.instance, State: test.state, Restarts: &m}
		p.deltas(prev, 30)
		applyThresholds(&p, policy{})
		if p.State != test.want {
			t.Fatal(p)
		}
	}
}
