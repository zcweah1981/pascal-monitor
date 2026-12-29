package intake

import (
	"fmt"
	"github.com/zcweah1981/pascal-monitor/internal/webprobe"
	"testing"
)

func TestSeparateCertificateWithoutMilestones(t *testing.T) {
	db := probeStore(t)
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec("INSERT INTO dependencies VALUES('a','tls','site','tls-site')"); err != nil {
		t.Fatal(err)
	}
	days := 1
	for _, tc := range []struct{ key, state, want string }{
		{"site", "ok", "ok"}, {"tls", "ok", "bad"}, {"private", "ok", "bad"}, {"site", "bad", "bad"},
	} {
		at := int64(fleetNow)
		if tc.state == "bad" {
			at += 60
		}
		if err := db.record(tx, "a", tc.key, point{State: tc.state, Days: &days, At: at}, at); err != nil {
			t.Fatal(err)
		}
		if p, err := lastPoint(tx, "a", tc.key, 0); err != nil || p.State != tc.want {
			t.Fatalf("%s: %+v %v", tc.key, p, err)
		}
	}
}

func TestCertificateMilestones(t *testing.T) {
	db := probeStore(t)
	tx, e := db.Begin()
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := tx.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("INSERT INTO subscriptions VALUES('a','webhook')")
	exec("INSERT INTO policies VALUES('a',?)", []byte(`{"TLSMilestones":true,"Repeat":1}`))
	const day = int64(86400)
	expiry := int64(fleetNow) + 10*day
	send := func(now int64, days int) {
		t.Helper()
		if err := db.record(tx, "a", "tls", point{State: "ok", Text: fmt.Sprintf("剩余 %d 天", days), At: now, Days: &days, TLSExpires: now + int64(days)*day}, now); err != nil {
			t.Fatal(err)
		}
	}
	check := func(now int64, want int) {
		t.Helper()
		if err := reminders(tx, now); err != nil {
			t.Fatal(err)
		}
		var n int
		if err := tx.QueryRow("SELECT count(*) FROM deliveries WHERE space='a'").Scan(&n); err != nil || n != want {
			t.Fatalf("%d deliveries %d want %d err %v", now, n, want, err)
		}
	}
	exec("INSERT INTO dependencies VALUES('a','tls','site','tls-site')")
	days := 10
	if err := db.record(tx, "a", "site", point{At: fleetNow, Days: &days, State: "ok", Text: "HTTP 200"}, fleetNow); err != nil {
		t.Fatal(err)
	}
	if s, err := lastPoint(tx, "a", "site", 0); err != nil || s.State != "ok" {
		t.Fatal("expiry should not mark website down", s, err)
	}
	send(fleetNow, 10)
	check(fleetNow+120, 1)
	check(expiry-7*day, 1) // stale
	send(expiry-7*day, 7)
	check(expiry-7*day, 2)
	check(expiry-7*day+90, 2)
	exec("UPDATE incidents SET muted=?", expiry-3*day+60)
	send(expiry-3*day, 3)
	check(expiry-3*day, 2)
	check(expiry-3*day+60, 3)
	send(expiry-day, 1)
	check(expiry-day, 4)
	check(expiry, 5)
	check(expiry+60, 5)
	send(expiry+120, 90)
	check(expiry+120, 6)
	var phase string
	if err := tx.QueryRow("SELECT phase FROM incidents WHERE rule='tls-expiry'").Scan(&phase); err != nil || phase != "resolved" {
		t.Fatal(phase, err)
	}
}

func TestCertificatePolicyRecheck(t *testing.T) {
	db := probeStore(t)
	in := input{Space: "a", Name: "shop", Operation: "resource", Target: "dns", Overrides: overrides{"Domain": 15}}
	save := func() {
		t.Helper()
		if _, err := db.manage("scope-policy", "admin", in); err != nil {
			t.Fatal(err)
		}
		in.Generation++
	}
	save()
	scanCount(t, db, 1, "SELECT count(*) FROM checks WHERE resource='tls' AND since=0")
	in.Target = "tls"
	in.Overrides = overrides{"TLS": 80}
	save()
	scanCount(t, db, 1, "SELECT count(*) FROM checks WHERE resource='tls' AND since=?", fleetNow+1)
	scanCount(t, db, 1, "SELECT count(*) FROM checks WHERE resource='site' AND since=0")
}

func TestCertificateEvidence(t *testing.T) {
	days := 5
	p := webPoint(webprobe.Target{Kind: "tls"}, webprobe.Result{Days: &days, Outcome: "http", TLSExpires: fleetNow + 5*86400}, fleetNow)
	if p.TLSExpires == 0 {
		t.Fatal("expiry lost")
	}
}

func TestManagedDomain(t *testing.T) {
	r := registration{Domain: "project.supabase.co"}
	r.resolve(123, policy{})
	if r.Source != "provider" || r.State == "unknown" || r.Expires != 0 {
		t.Fatal(r)
	}
	for _, name := range []string{"supabase.co", "not-supabase.co", "project.supabase.co.example"} {
		r = registration{Domain: name}
		r.resolve(123, policy{})
		if r.State != "unknown" {
			t.Fatal(name)
		}
	}
}
