package intake

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestBusinessSampleLifecycle(t *testing.T) {
	for _, src := range []string{"queue", "pg_queue"} {
		t.Run(src, func(t *testing.T) { checkQueueLifecycle(t, src) })
	}
}
func checkQueueLifecycle(t *testing.T, src string) {
	db := fleetStore(t)
	now := int64(fleetNow)
	db.now = func() time.Time { return time.Unix(now, 0) }
	in := input{Space: "a", Title: "Orders"}
	manage := func(op string) overview {
		t.Helper()
		o, e := db.manage(op, "admin", in)
		if e != nil {
			t.Fatal(op, e)
		}
		return o
	}
	manage("project-create")
	c := manage("catalog").Catalog
	in.Name = c.Projects[0].ID
	in.Title = "Queue"
	in.Generation = c.Generation
	in.Operation = src
	in.Revision = 30
	in.Cursor = 5
	if _, e := db.manage("job-create", "viewer", in); e != invalid {
		t.Fatal(e)
	}
	token := manage("job-create").Code
	post := func(at int64, fields string, want error) {
		t.Helper()
		_, e := db.receipt(token, strings.NewReader(fmt.Sprintf(`{"event":"sample","run":%d,"sample":{%s}}`, at, fields)))
		if e != want {
			t.Fatal(fields, e, want)
		}
	}
	check := func(state string, active int) {
		t.Helper()
		c := manage("catalog").Catalog
		n := c.Resources[0]
		if n.Latest.State != state {
			t.Fatal(n.Latest)
		}
		x := 0
		for _, e := range c.Events {
			if e.Ended == 0 {
				x++
			}
		}
		if x != active {
			t.Fatal(x, c.Events)
		}
	}
	for _, fields := range []string{`"Depth":-1`, `"Depth":1,"Key":"private"`, `"Depth":1,"Failure":"query"`, `"MS":1,"Clients":2`, `"Failure":"arbitrary"`, ""} {
		post(now, fields, badBody)
	}
	if _, e := db.receipt(token, strings.NewReader(`{"event":"heartbeat"}`)); e != badBody {
		t.Fatal(e)
	}
	post(now-60, `"Depth":0`, stale)
	post(now, `"Depth":5`, nil)
	check("warn", 0)
	post(now, `"Depth":5`, nil)
	post(now, `"Depth":0`, stale)
	now += 10
	post(now, `"Depth":8`, nil)
	check("warn", 1)
	now += 10
	post(now, `"Depth":1`, nil)
	check("ok", 0)
	now += 31
	if e := db.expireJobs(); e != nil {
		t.Fatal(e)
	}
	check("bad", 1)
	now++
	post(now, `"Depth":0`, nil)
	check("ok", 0)
	if len(manage("catalog").Catalog.Events) != 2 {
		t.Fatal("duplicate events")
	}
}
