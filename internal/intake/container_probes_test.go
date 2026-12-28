package intake

import (
	"encoding/json"
	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/operations"
	"strings"
	"testing"
)

func TestAgentProbePlan(t *testing.T) {
	db := fleetStore(t)
	exec := func(q string, a ...any) {
		if _, err := db.Exec(q, a...); err != nil {
			t.Fatal(err)
		}
	}
	exec("INSERT INTO devices VALUES('a','lab',?,1,?)", digest("device"), fleetNow)
	exec("INSERT INTO scans VALUES('a','lab',1,123,1,'{}','{}')")
	exec("INSERT INTO resources VALUES('a','web','lab',1,?)", []byte(`{"kind":"container","name":"app","key":"web"}`))
	exec("INSERT INTO checks(space,resource,kind,seconds,since) VALUES('a','web','container',30,?)", fleetNow)
	e := agent.Endpoint{Kind: "http", Port: 8080, Path: "/healthz"}
	id := strings.Repeat("a", 64)
	r := agent.Reading{State: "running", Instance: id, Options: []agent.Endpoint{e}}
	add := func(at int64, want int, state string) {
		tx, _ := db.Begin()
		defer tx.Rollback()
		p := map[string][]agent.Endpoint{}
		_, err := db.ingestWithPlans(tx, "a", "lab", at, operations.Health{At: at, Containers: map[string]agent.Reading{"web": r}}, false, p)
		if err != nil || len(p["web"]) != want {
			t.Fatalf("plan %v %v", p, err)
		}
		result, err := lastPoint(tx, "a", "web", fleetNow)
		if err != nil || result.State != state {
			t.Fatal(err, result.State)
		}
		if err := tx.Commit(); err != nil {
			t.Fatal(err)
		}
	}
	add(fleetNow, 0, "ok")
	in := input{Space: "a", Target: "web", Digest: id, Ports: []agent.Endpoint{e}}
	attempt := func(who string, want error) {
		if _, err := db.manage("container-probes", who, in); err != want {
			t.Fatalf("got %v want %v", err, want)
		}
	}
	attempt("viewer", invalid)
	in.Space = "b"
	attempt("admin", invalid)
	in.Space = "a"
	in.Ports[0].Port = 1234
	attempt("admin", conflict)
	in.Ports[0] = e
	attempt("admin", nil)
	attempt("admin", conflict)
	add(fleetNow+30, 1, "unknown")
	r.Results = []agent.ProbeResult{{Endpoint: e, State: "bad", Code: 503}}
	for i := 2; i < 7; i++ {
		add(fleetNow+int64(i*30), 1, "bad")
	}
	scanCount(t, db, 1, "SELECT count(*) FROM incidents WHERE ended=0")
	r.Results = []agent.ProbeResult{{Endpoint: e, State: "ok", Code: 204}}
	for i := 7; i < 12; i++ {
		add(fleetNow+int64(i*30), 1, "ok")
	}
	scanCount(t, db, 0, "SELECT count(*) FROM incidents WHERE ended=0")
	in.Generation++
	in.Ports = []agent.Endpoint{}
	attempt("admin", nil)
	if samePorts(in.Ports, r.Results) || !samePorts([]agent.Endpoint{e}, r.Results) {
		t.Fatal("old result still applies")
	}
	add(fleetNow+360, 0, "ok")
	var raw []byte
	var n storedNode
	if db.QueryRow("SELECT node FROM resources WHERE key='web'").Scan(&raw) != nil || json.Unmarshal(raw, &n) != nil || n.Key != "web" || len(n.Ports) > 0 {
		t.Fatal("cleanup")
	}
}
