package intake

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestWorkerCadence(t *testing.T) {
	db := fleetStore(t)
	now := int64(fleetNow)
	db.now = func() time.Time { return time.Unix(now, 0) }
	in := input{Space: "a", Title: "Reports"}
	manage := func(op string) overview {
		t.Helper()
		o, err := db.manage(op, "admin", in)
		if err != nil {
			t.Fatal(op, err)
		}
		return o
	}
	manage("project-create")
	c := manage("catalog").Catalog
	in.Name = c.Projects[0].ID
	in.Title = "Nightly"
	in.Generation = c.Generation
	in.Operation = "pg_worker"
	in.Revision = 180
	in.Cursor = 1
	in.Expected = 1800
	tok := manage("job-create").Code
	check := func(ok, bad, done, failed int64, state string, active int) {
		t.Helper()
		body := fmt.Sprintf(`{"event":"sample","run":%d,"sample":{"Succeeded":%d,"Failed":%d,"LastOK":%d,"LastBad":%d}}`, now, done, failed, ok, bad)
		if _, e := db.receipt(tok, strings.NewReader(body)); e != nil {
			t.Fatal(e)
		}
		c = manage("catalog").Catalog
		n := 0
		for _, ev := range c.Events {
			if ev.Ended == 0 {
				n++
			}
		}
		p := c.Resources[0].Latest
		if p.State != state || n != active {
			t.Fatal(p, n)
		}
	}
	check(0, 0, 0, 0, "unknown", 0)
	now += 60
	check(now, 0, 1, 0, "ok", 0)
	last := now
	for i := 0; i < 29; i++ {
		now += 60
		check(last, 0, 0, 0, "ok", 0)
	}
	now += 60
	check(last, 0, 0, 0, "bad", 1)
	now += 60
	check(now, 0, 1, 0, "ok", 0)
	in.Target = c.Resources[0].Key
	in.Expected = 0
	in.Generation = c.Generation
	if _, e := db.manage("job-cadence", "viewer", in); e != invalid {
		t.Fatal(e)
	}
	manage("job-cadence")
	if _, e := db.manage("job-cadence", "admin", in); e != conflict {
		t.Fatal(e)
	}
	now += 60
	in.Target = ""
	check(last, now, 0, 1, "bad", 1)
	now += 60
	check(last, now-60, 0, 0, "unknown", 1)
	now += 60
	check(now, now-120, 1, 0, "ok", 0)
}
