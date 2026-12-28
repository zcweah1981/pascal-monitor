package intake

import (
	"bytes"
	"encoding/json"
	"fmt"
	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/operations"
	"strings"
	"testing"
	"time"
)

func TestTransferProbe(t *testing.T) {
	db := fleetStore(t)
	now := int64(fleetNow)
	db.now = func() time.Time { return time.Unix(now, 0) }
	exec := func(q string, a ...any) {
		if _, e := db.Exec(q, a...); e != nil {
			t.Fatal(e)
		}
	}
	exec("INSERT INTO devices VALUES('a','lab',?,1,?)", digest("device"), now)
	exec("INSERT INTO scans VALUES('a','lab',1,123,1,'{}','{}')")
	exec("INSERT INTO resources VALUES('a','web','lab',1,?)", []byte(`{"kind":"container","name":"app","key":"web"}`))
	exec("INSERT INTO checks(space,resource,kind,seconds,since) VALUES('a','web','container',30,?)", now)
	o, e := db.manage("job-create", "admin", input{Space: "a", Title: "HTTP", Operation: "health_http", Target: "web", Revision: 300, Cursor: 500})
	if e != nil {
		t.Fatal(e)
	}
	var job string
	if e = db.QueryRow("select resource from job_monitors").Scan(&job); e != nil {
		t.Fatal(e)
	}
	old := func() {
		_, err := db.receipt(o.Code, strings.NewReader(fmt.Sprintf(`{"Event":"sample","Run":%d,"Sample":{"Status":200,"MS":3}}`, now)))
		if err != nil {
			t.Fatal(err)
		}
	}
	old()
	ep := agent.Endpoint{Kind: "http", Port: 8080, Path: "/healthz"}
	id := strings.Repeat("a", 64)
	tick := func(code, want int) {
		exec("UPDATE devices SET heartbeat=?", now)
		v := agent.Reading{State: "running", Instance: id, Options: []agent.Endpoint{ep}}
		if code > 0 {
			state := "ok"
			if code > 299 {
				state = "bad"
			}
			v.Results = []agent.ProbeResult{{Endpoint: ep, State: state, Code: code}}
		}
		tx, _ := db.Begin()
		defer tx.Rollback()
		plans := map[string][]agent.Endpoint{}
		_, err := db.ingestWithPlans(tx, "a", "lab", now, operations.Health{At: now, Containers: map[string]agent.Reading{"web": v}}, false, plans)
		if err != nil || len(plans["web"]) != want {
			t.Fatal(err, plans)
		}
		if err = tx.Commit(); err != nil {
			t.Fatal(err)
		}
	}
	tick(0, 0)
	in := input{Space: "a", Target: "web", JobID: job, Ports: []agent.Endpoint{ep}, Generation: 1, Digest: id, Cursor: 60}
	change := func(operation, user string, want error) {
		in.Operation = operation
		if _, err := db.manage("container-probes", user, in); err != want {
			t.Fatalf("%s got %v want %v", operation, err, want)
		}
		if want == nil {
			in.Generation++
		}
	}
	change("compare", "viewer", invalid)
	change("compare", "admin", nil)
	now += 30
	tick(503, 1)
	now += 30
	old()
	tick(200, 1)
	change("takeover", "admin", conflict)
	now += 30
	tick(200, 1)
	change("takeover", "admin", nil)
	for i := 0; i < 9; i++ {
		now += 30
		tick(503, 1)
	}
	now++
	old()
	scanCount(t, db, 1, "SELECT count(*) FROM incidents WHERE resource=? AND ended=0", job)
	scanCount(t, db, 2, "SELECT count(*) FROM samples WHERE resource=? AND at<=?", job, fleetNow+90)
	for i := 0; i < 9; i++ {
		now += 30
		tick(200, 1)
	}
	scanCount(t, db, 0, "SELECT count(*) FROM incidents WHERE ended=0")
	// The last regular reading is 30 seconds behind now. Reconnect 90
	// seconds after that reading, then replay the missing 60-second slot.
	now += 60
	tick(200, 1)
	for _, offset := range []int64{60, 30, 30} {
		v := agent.Reading{State: "running", Instance: id, Options: []agent.Endpoint{ep}, Results: []agent.ProbeResult{{Endpoint: ep, State: "bad", Code: 503}}}
		tx, _ := db.Begin()
		_, err := db.ingest(tx, "a", "lab", now, operations.Health{At: now - offset, Containers: map[string]agent.Reading{"web": v}}, true)
		if err != nil {
			tx.Rollback()
			t.Fatal(err)
		}
		if err = tx.Commit(); err != nil {
			t.Fatal(err)
		}
	}
	scanCount(t, db, 1, "SELECT count(*) FROM samples WHERE resource=? AND at=?", job, now-30)
	scanCount(t, db, 0, "SELECT count(*) FROM samples WHERE resource=? AND at=?", job, now-60)
	scanCount(t, db, 0, "SELECT count(*) FROM incidents WHERE ended=0")
	change("observer", "admin", conflict)
	now++
	old()
	change("observer", "admin", nil)
	now += 30
	old()
	tick(0, 0)
	scanCount(t, db, 1, "SELECT count(*) FROM samples WHERE resource=? AND at=?", job, now)
}

func TestResumeAgentBetweenSamples(t *testing.T) {
	db := fleetStore(t)
	now := int64(fleetNow)
	db.now = func() time.Time { return time.Unix(now, 0) }
	if _, err := db.Exec("INSERT INTO devices VALUES('a','lab',?,1,?)", digest("resident"), now); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("INSERT INTO scans VALUES('a','lab',1,123,1,'{}','{}')"); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("INSERT INTO resources VALUES('a','host','lab',1,?)", []byte(`{"kind":"host","name":"lab","key":"host"}`)); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("INSERT INTO checks(space,resource,kind,seconds,since) VALUES('a','host','host',30,?)", now); err != nil {
		t.Fatal(err)
	}
	for _, offset := range []int64{0, 7, 22, 30} {
		now = fleetNow + offset
		body, _ := json.Marshal(operations.Health{At: now, Seconds: 1, Arch: "amd64", Version: secret()})
		reply, err := db.deviceExchange("health", "resident", bytes.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		want := fleetNow + 30 + offset/30*30
		if got := reply.(map[string]any)["ResumeAt"]; got != want {
			t.Fatalf("resume %v want %v", got, want)
		}
	}
	scanCount(t, db, 2, "SELECT count(*) FROM samples WHERE resource='host'")
}
