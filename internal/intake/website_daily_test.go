package intake

import (
	"encoding/json"
	"testing"
	"time"
)

func TestSiteQualityWindow(t *testing.T) {
	db := probeStore(t)
	now := int64(fleetNow)
	for i, state := range []string{"bad", "ok", "bad", "warn", "unknown", "bad"} {
		at := now + []int64{-86401, -200, -160, -120, -60, 1}[i]
		p := point{At: at, State: state}
		if i == 1 || i == 2 {
			n := i * 50
			p.MS = &n
			p.Code = 200
		}
		raw, _ := json.Marshal(p)
		if _, e := db.Exec("INSERT INTO samples VALUES('a','site',?,?,?)", at, at, raw); e != nil {
			t.Fatal(e)
		}
	}
	read := func(k string) *siteQuality {
		o, e := db.manage("resource", "viewer", input{Space: "a", Target: k})
		if e != nil {
			t.Fatal(e)
		}
		return o.Asset.Quality
	}
	q := read("site")
	if q == nil || q.OK != 1 || q.Failed != 1 || q.Warn != 1 || q.Unknown != 1 || q.Timed != 2 || *q.PeakMS != 100 || q.LastFailure != now-160 || read("dns") != nil {
		t.Fatal(q)
	}
	if _, e := db.Exec("UPDATE checks SET since=? WHERE resource='site'", now-30); e != nil {
		t.Fatal(e)
	}
	if q = read("site"); q.PeakMS != nil || q.OK != 0 || q.Failed != 0 || q.First != 0 {
		t.Fatal(q)
	}
}

func TestDomainManualDate(t *testing.T) {
	db := probeStore(t)
	now := int64(fleetNow)
	in := input{Space: "a", Name: "shop", Operation: "resource", Target: "dns", Overrides: overrides{"ManualExpiry": 20300230}}
	save := func(u string) error { _, e := db.manage("scope-policy", u, in); return e }
	if save("admin") == nil {
		t.Fatal("invalid date")
	}
	in.Overrides["ManualExpiry"] = 20291231
	if save("viewer") == nil {
		t.Fatal("viewer")
	}
	in.Target = "site"
	if save("admin") == nil {
		t.Fatal("website date")
	}
	in.Target = "dns"
	if e := save("admin"); e != nil {
		t.Fatal(e)
	}
	if save("admin") == nil {
		t.Fatal("stale generation")
	}
	read := func() *registration {
		o, e := db.manage("catalog", "viewer", input{Space: "a"})
		if e != nil {
			t.Fatal(e)
		}
		for _, n := range o.Catalog.Resources {
			if n.Key == "dns" {
				return n.Registration
			}
		}
		t.Fatal("missing domain")
		return nil
	}
	r := read()
	if r == nil || r.Source != "manual" || r.Expires != time.Date(2029, 12, 31, 0, 0, 0, 0, time.UTC).Unix() || r.State != "bad" {
		t.Fatal(r)
	}
	if _, e := db.Exec("INSERT INTO subscriptions VALUES('a','webhook')"); e != nil {
		t.Fatal(e)
	}
	if _, e := db.Exec("INSERT INTO policies VALUES('a',?)", []byte(`{"Repeat":1}`)); e != nil {
		t.Fatal(e)
	}
	in.Generation++
	in.Overrides = overrides{}
	if e := save("admin"); e != nil {
		t.Fatal(e)
	}
	tx, e := db.Begin()
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback()
	if e = reminders(tx, now+61); e != nil {
		t.Fatal(e)
	}
	var deliveries int
	if e = tx.QueryRow("SELECT count(*) FROM deliveries").Scan(&deliveries); e != nil || deliveries != 0 {
		t.Fatal("cleared date repeated", e, deliveries)
	}
	if e = tx.Commit(); e != nil {
		t.Fatal(e)
	}
	in.Generation++
	in.Overrides = overrides{"ManualExpiry": 20291231}
	if e := save("admin"); e != nil {
		t.Fatal(e)
	}
	if _, e := db.Exec("INSERT INTO registrations VALUES('a','dns','app.example',?,?)", now, now+90*86400); e != nil {
		t.Fatal(e)
	}
	if r = read(); r.Source != "manual" || r.AutomaticExpires != now+90*86400 || !r.Conflict {
		t.Fatal(r)
	}
	in.Generation++
	in.Overrides["ManualExpiry"] = 20310101
	if e := save("admin"); e != nil {
		t.Fatal(e)
	}
	if r = read(); r.Source != "rdap" || r.State != "ok" || !r.Conflict {
		t.Fatal(r)
	}
	in.Generation++
	in.Overrides = overrides{}
	if e := save("admin"); e != nil {
		t.Fatal(e)
	}
	if r = read(); r.ManualExpires != 0 || r.Conflict || r.Source != "rdap" {
		t.Fatal(r)
	}
}
