package intake

import (
	"encoding/hex"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

func TestCapacityStages(t *testing.T) {
	d := 86.
	n := &resource{Latest: &point{At: 10000, State: "ok", Disk: &d, Seconds: 30}, Capacity: &hostCapacity{Disk: diskOutlook{Limit: 90, Reason: "short"}}}
	var s capacityState
	check := func(step int64, expected string) {
		t.Helper()
		n.Latest.At += step
		if title, _ := s.observe(n, n.Latest.At, 30); title != expected {
			t.Fatalf("%q want %q %#v", title, expected, s)
		}
	}
	check(0, "")
	check(0, "")
	check(60, "容量预警")
	check(60, "")
	n.Capacity.Disk = diskOutlook{Limit: 90, Hours: 16}
	check(60, "")
	check(60, "容量风险加重")
	check(60, "")
	d = 60
	n.Capacity.Disk.Reason = "unstable"
	check(60, "")
	check(60, "")
	n.Capacity.Disk.Reason = "flat"
	check(60, "")
	n.Latest.State = "unknown"
	check(60, "")
	n.Latest.State = "ok"
	check(60, "")
	check(60, "容量恢复")
	d = 86
	check(60, "")
	check(60, "")
	check(1800, "")
	check(60, "容量预警")
}

func TestCapacityDelivery(t *testing.T) {
	db := fleetStore(t)
	token, snap := scanDevice(t, db, "a", "west")
	confirmScan(t, db, scanDraft(t, db, token, snap, 0))
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("INSERT INTO subscriptions VALUES('a','relay'),('b','relay')")
	var key string
	if err := db.QueryRow("SELECT resource FROM checks WHERE space='a' AND kind='host'").Scan(&key); err != nil {
		t.Fatal(err)
	}
	change := func(who, target string) error {
		_, err := db.manage("capacity-notify", who, input{Space: "a", Target: target})
		return err
	}
	if change("viewer", "on") != invalid || change("admin", "other") != invalid {
		t.Fatal("access")
	}
	at := fleetNow
	scan := func(d float64, count int) {
		t.Helper()
		at += 30
		raw, _ := json.Marshal(point{At: at, Seconds: 30, Disk: &d, State: "ok"})
		exec("INSERT INTO samples VALUES('a',?,?,?,?)", key, at, at, raw)
		exec("UPDATE devices SET heartbeat=? WHERE workspace='a'", at)
		tx, err := db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback()
		c, e := readCatalog(tx, "a")
		if e != nil {
			t.Fatal(e)
		}
		if e = readLatest(tx, "a", c, at); e != nil {
			t.Fatal(e)
		}
		if e = updateGaps(tx, "a", c, at); e != nil {
			t.Fatal(e)
		}
		if e = tx.Commit(); e != nil {
			t.Fatal(e)
		}
		var got int
		if e = db.QueryRow("SELECT count(*) FROM deliveries").Scan(&got); e != nil || got != count {
			t.Fatal(got, count, e)
		}
	}
	scan(86, 0)
	scan(86, 0)
	if e := change("admin", "on"); e != nil {
		t.Fatal(e)
	}
	o, e := db.manage("notifications", "admin", input{Space: "a"})
	if e != nil || !o.Notify.CapacityNotify || o.Notify.GapNotify {
		t.Fatal("toggle", e)
	}
	exec("INSERT INTO scoped_policies VALUES('a','resource',?,?)", key, []byte(`{"WindowStart":1,"WindowEnd":2000000000}`))
	scan(86, 0)
	scan(86, 0)
	exec("DELETE FROM scoped_policies WHERE space='a'")
	scan(86, 0)
	scan(86, 1)
	scan(86, 1)
	scan(92, 1)
	scan(92, 2)
	scan(70, 2)
	scan(70, 3)
	var body string
	if e = db.QueryRow("SELECT body FROM deliveries WHERE space='a' ORDER BY created DESC LIMIT 1").Scan(&body); e != nil || !strings.Contains(body, "容量恢复") {
		t.Fatal(e)
	}
	db.channels = map[string]channels{"a": {RelayHash: hex.EncodeToString(digest("local"))}}
	db.now = func() time.Time { return time.Unix(at, 0) }
	var ack int64
	for _, want := range []string{"alert", "alert", "recovery", ""} {
		request, _ := json.Marshal(map[string]int64{"ack": ack})
		got, err := db.relay("local", strings.NewReader(string(request)))
		var receipt struct {
			ID   int64
			Kind string
		}
		b, _ := json.Marshal(got)
		if err != nil || json.Unmarshal(b, &receipt) != nil || receipt.Kind != want {
			t.Fatal(err, receipt.Kind, want)
		}
		ack = receipt.ID
	}
	scanCount(t, db, 3, "SELECT count(*) FROM deliveries WHERE status='sent' AND space='a' AND receipt=1")
	scan(92, 3)
	scan(92, 4)
	if e = change("admin", "off"); e != nil {
		t.Fatal(e)
	}
	var left int
	if e = db.QueryRow("SELECT count(*) FROM deliveries WHERE status='pending' OR space='b'").Scan(&left); e != nil || left != 0 {
		t.Fatal(e, left)
	}
}
