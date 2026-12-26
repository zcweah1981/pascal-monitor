package intake

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/webprobe"
)

func probeStore(t *testing.T) *Store {
	t.Helper()
	db := fleetStore(t)
	_, err := db.Exec(db.fixtureSQL(`INSERT INTO devices VALUES('a','west',NULL,1,1);
 INSERT INTO scans VALUES('a','west',1,1,1,'{}','{}');
 INSERT INTO resources VALUES('a','site','west',1,'{}'),('a','dns','west',1,'{}'),('a','tls','west',1,'{}'),('a','private','west',1,'{}'),('a','host','west',1,'{}');
 UPDATE resources SET node=json_object('key',key,'kind',CASE key WHEN 'dns' THEN 'domain' WHEN 'tls' THEN 'certificate' WHEN 'host' THEN 'host' ELSE 'site' END,'name',CASE key WHEN 'private' THEN 'metadata.internal' ELSE 'app.example' END);
 INSERT INTO projects VALUES('a','shop','Shop');
 INSERT INTO project_resources SELECT 'a','shop',key FROM resources;
 INSERT INTO checks VALUES('a','site','http',60,0),('a','dns','dns',300,0),('a','tls','tls',86400,0),('a','private','http',60,0),('a','host','host',30,0);`))
	if err != nil {
		t.Fatal(err)
	}
	return db
}

func TestProbeControlAndIsolation(t *testing.T) {
	db := probeStore(t)
	in := input{Space: "a", Host: "edge-1", Title: "华东网络", Resources: []string{"site", "dns", "tls"}}
	if _, e := db.manage("probe-invite", "viewer", in); e != invalid {
		t.Fatal("viewer access", e)
	}
	for _, keys := range [][]string{nil, {"site", "site"}, {"site", "host"}, {"private"}, {"missing"}} {
		bad := in
		bad.Resources = keys
		if _, e := db.manage("probe-invite", "admin", bad); e == nil {
			t.Fatal("invalid resources", keys)
		}
	}
	b := in
	b.Space = "b"
	if _, e := db.manage("probe-invite", "admin", b); e != conflict {
		t.Fatal("wrong workspace", e)
	}
	v, e := db.manage("probe-invite", "admin", in)
	if e != nil || len(v.Code) != 64 {
		t.Fatal("probe setup", e)
	}
	if _, e := db.manage("probe-invite", "admin", in); e != conflict {
		t.Fatal("duplicate registration", e)
	}
	handler := db.Handler()
	send := func(op, token string, body any, expected int, dst any) {
		t.Helper()
		data, _ := json.Marshal(body)
		r := httptest.NewRequest(http.MethodPost, "/api/pascal/v1/"+op, bytes.NewReader(data))
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != expected {
			t.Fatalf("%s returned %d expected %d", op, w.Code, expected)
		}
		if dst != nil && json.Unmarshal(w.Body.Bytes(), dst) != nil {
			t.Fatal("bad response", op)
		}
	}
	pair := map[string]string{"host": "edge-1"}
	send("pair", v.Code, pair, 401, nil)
	send("probe-pair", v.Code, map[string]string{"host": "edge-2"}, 401, nil)
	var auth struct{ Token string }
	send("probe-pair", v.Code, pair, 200, &auth)
	send("probe-pair", v.Code, pair, 401, nil)
	send("heartbeat", auth.Token, struct{}{}, 401, nil)
	send("tasks", auth.Token, struct{}{}, 401, nil)
	if len(auth.Token) != 64 {
		t.Fatal("credential")
	}
	control := map[string]string{"Control": "ready"}
	var pull webprobe.Batch
	send("probe-pull", auth.Token, control, 200, &pull)
	if len(pull.Jobs) != 3 {
		t.Fatal("expected three jobs", len(pull.Jobs))
	}
	var next webprobe.Batch
	send("probe-pull", auth.Token, control, 200, &next)
	if len(next.Jobs) != 0 {
		t.Fatal("unexpired leases repeated")
	}
	var lease string
	for _, job := range pull.Jobs {
		if job.Domain != "app.example" || !job.Valid() {
			t.Fatal("unassigned target")
		}
		if job.Kind == "http" {
			lease = job.Lease
		}
	}
	if len(lease) != 64 {
		t.Fatal("no site lease")
	}
	report := webprobe.Report{Lease: lease, Result: webprobe.Result{Outcome: "dns-ok"}}
	send("probe-report", auth.Token, report, 400, nil)
	send("probe-report", auth.Token, map[string]string{"Lease": lease, "Text": "rogue"}, 400, nil)
	report.Result = webprobe.Result{Outcome: "connect"}
	send("probe-report", auth.Token, report, 200, nil)
	send("probe-report", auth.Token, report, 409, nil)
	out, e := db.manage("catalog", "viewer", input{Space: "a"})
	if e != nil || len(out.Catalog.Probes) != 1 || out.Catalog.Probes[0].State != "online" {
		t.Fatal("monitoring", e)
	}
	raw, _ := json.Marshal(out)
	for _, secret := range []string{v.Code, auth.Token, lease} {
		if strings.Contains(string(raw), secret) {
			t.Fatal("credential in catalog")
		}
	}
	if len(out.Catalog.Events) != 1 || out.Catalog.Events[0].Rule != "probe:edge-1" {
		t.Fatal("external incident", out.Catalog.Events)
	}
	var count int
	if err := db.QueryRow("SELECT count(*) FROM samples").Scan(&count); err != nil || count != 0 {
		t.Fatal("external sample overrode local")
	}
	db.now = func() time.Time { return time.Unix(fleetNow+92, 0) }
	out, e = db.manage("catalog", "viewer", input{Space: "a"})
	if e != nil || out.Catalog.Probes[0].State != "offline" {
		t.Fatal("offline", e)
	}
	for _, n := range out.Catalog.Resources {
		if n.Key == "site" && (n.Latest != nil || len(n.Vantages) != 1 || n.Vantages[0].Latest.State != "unknown") {
			t.Fatal("stale external observation")
		}
	}
	send("probe-report", auth.Token, webprobe.Report{Lease: pull.Jobs[0].Lease, Result: webprobe.Result{Outcome: "dns-ok"}}, 409, nil)
	send("probe-pull", auth.Token, control, 200, &next)
	for _, job := range next.Jobs {
		if job.Kind == "http" {
			report.Lease = job.Lease
		}
	}
	ms, days := 12, 80
	report.Result = webprobe.Result{Outcome: "http", Code: 200, MS: &ms, Days: &days}
	send("probe-report", auth.Token, report, 200, nil)
	hist, e := db.manage("probe-history", "viewer", input{Space: "a", Host: in.Host, Target: "site"})
	if e != nil || len(hist.History) != 2 || hist.History[1].State != "ok" {
		t.Fatal("external history", e)
	}
	if err := db.QueryRow("SELECT count(*) FROM incidents WHERE ended=0").Scan(&count); err != nil || count != 0 {
		t.Fatal("no recovery")
	}
	in.Target = out.Catalog.Probes[0].ID
	if _, e = db.manage("probe-revoke", "viewer", in); e != invalid {
		t.Fatal(e)
	}
	if _, e = db.manage("probe-revoke", "admin", in); e != nil {
		t.Fatal(e)
	}
	send("probe-pull", auth.Token, control, 401, nil)
	if e = db.QueryRow("SELECT 1 FROM probe_targets").Scan(&count); e != sql.ErrNoRows {
		t.Fatal("assignments remained", e)
	}
}

func TestProbeLeasesAndNoise(t *testing.T) {
	db := probeStore(t)
	now := fleetNow
	db.now = func() time.Time { return time.Unix(now, 0) }
	p := defaults()
	p.Failures, p.Recoveries = 2, 2
	raw, _ := json.Marshal(p)
	if _, e := db.Exec("INSERT INTO policies VALUES('a',?)", raw); e != nil {
		t.Fatal(e)
	}
	exchange := func(op, token string, body any, want error) any {
		t.Helper()
		b, _ := json.Marshal(body)
		r, e := db.probeExchange(op, token, bytes.NewReader(b))
		if e != want {
			t.Fatalf("%s: %v want %v", op, e, want)
		}
		return r
	}
	register := func(name string) string {
		t.Helper()
		v, e := db.manage("probe-invite", "admin", input{Space: "a", Host: name, Title: "test", Resources: []string{"site"}})
		if e != nil {
			t.Fatal(e)
		}
		return exchange("probe-pair", v.Code, map[string]string{"Host": name}, nil).(map[string]string)["token"]
	}
	west := register("west")
	east := register("east")
	pull := func(token string) webprobe.Job {
		t.Helper()
		b := exchange("probe-pull", token, webprobe.Heartbeat{Control: "ready"}, nil).(webprobe.Batch)
		if len(b.Jobs) != 1 {
			t.Fatalf("expected one job, got %d", len(b.Jobs))
		}
		return b.Jobs[0]
	}
	result := webprobe.Result{Outcome: "connect"}
	first := webprobe.Report{Lease: pull(west).Lease, Result: result}
	exchange("probe-report", east, first, stale)
	now += 45
	exchange("probe-report", west, first, stale)
	late := webprobe.Report{Lease: pull(west).Lease, Result: result}
	if _, e := db.manage("protocol", "admin", input{Space: "a", Target: "site", Name: "http"}); e != nil {
		t.Fatal(e)
	}
	exchange("probe-report", west, late, stale)
	now++
	check := func(want int) {
		t.Helper()
		var n int
		if e := db.QueryRow("SELECT count(*) FROM incidents WHERE ended=0").Scan(&n); e != nil || want != n {
			t.Fatal("active", n, e)
		}
	}
	submit := func(token string, r webprobe.Result) {
		t.Helper()
		job := pull(token)
		if job.Scheme != "http" {
			t.Error("stale protocol")
		}
		exchange("probe-report", token, webprobe.Report{Lease: job.Lease, Result: r}, nil)
	}
	submit(west, result)
	submit(east, result)
	check(0)
	now += 10
	exchange("probe-pull", west, map[string]any{"Control": "unready", "Gap": 9}, badBody)
	if len(exchange("probe-pull", west, webprobe.Heartbeat{Control: "unready"}, nil).(webprobe.Batch).Jobs) != 0 {
		t.Fatal("client can bypass schedule")
	}
	now += 50
	submit(west, result)
	check(1)
	ms := 42
	good := webprobe.Result{Outcome: "http", Code: 200, MS: &ms}
	now += 60
	submit(west, good)
	check(1)
	now += 60
	submit(west, good)
	check(0)
	now += 60
	submit(west, result)
	now += 60
	submit(west, result)
	check(1)
	var id string
	if e := db.QueryRow("SELECT serial FROM probes WHERE space='a' AND name='west'").Scan(&id); e != nil {
		t.Fatal(e)
	}
	if _, e := db.manage("probe-revoke", "admin", input{Space: "a", Host: "west", Target: id}); e != nil {
		t.Fatal(e)
	}
	check(0)
	if _, e := db.manage("probe-history", "viewer", input{Space: "a", Host: "west", Target: "site"}); e != conflict {
		t.Fatal("revoked assignment", e)
	}
	now += 8 * 86400
	if e := db.checkOffline(now); e != nil {
		t.Fatal(e)
	}
	var n int
	if e := db.QueryRow("SELECT count(*) FROM probe_samples").Scan(&n); e != nil || n != 0 {
		t.Fatal("retention", e, n)
	}
}

func TestProbeApprovalExpiry(t *testing.T) {
	db := probeStore(t)
	if _, e := db.Exec("UPDATE members SET role='admin' WHERE name='reader'"); e != nil {
		t.Fatal(e)
	}
	for _, op := range []string{"expire", "demote"} {
		in := input{Space: "a", Host: "edge", Title: "east", Resources: []string{"site"}}
		pending, e := db.manage("probe-invite", "viewer", in)
		if e != nil {
			t.Fatal(e)
		}
		if op == "expire" {
			db.now = func() time.Time { return time.Unix(fleetNow+301, 0) }
		} else if _, e = db.manage("role", "admin", input{Space: "a", Name: "reader", Role: "viewer"}); e != nil {
			t.Fatal(e)
		}
		if _, e = db.probeExchange("probe-pair", pending.Code, strings.NewReader(`{"host":"edge"}`)); e != sql.ErrNoRows {
			t.Fatal(op, e)
		}
	}
}

func TestProbeBacklogAndIdentity(t *testing.T) {
	db := probeStore(t)
	now := fleetNow
	db.now = func() time.Time { return time.Unix(now, 0) }
	in := input{Space: "a", Host: "edge", Title: "east", Resources: []string{"site"}}
	health := func() *reliability {
		t.Helper()
		v, e := db.manage("policy", "admin", input{Space: "a"})
		if e != nil || v.Reliability == nil {
			t.Fatal("health", e)
		}
		return v.Reliability
	}
	node := func() observer {
		t.Helper()
		v, e := db.manage("catalog", "viewer", in)
		if e != nil || len(v.Catalog.Probes) != 1 {
			t.Fatal("catalog", e)
		}
		return v.Catalog.Probes[0]
	}
	before := health()
	pending, e := db.manage("probe-invite", "admin", in)
	if e != nil || health().DailyRows != before.DailyRows || node().State != "pending" {
		t.Fatal("unused invite counted", e)
	}
	if _, e = db.probeExchange("probe-pair", pending.Code, strings.NewReader(`{"host":"edge"}`)); e != nil {
		t.Fatal(e)
	}
	first := node()
	if first.State != "paired" || first.ID == "" {
		t.Fatal("waiting for first heartbeat")
	}
	current := health()
	bytesPerProbe := int64(460)
	if db.postgres {
		bytesPerProbe = 560
	}
	if current.ProbeChecks != 1 || current.ProbeOverdue != 0 || current.DailyRows-before.DailyRows != 1440 ||
		current.Uncapped-before.Uncapped != 1440*bytesPerProbe*int64(defaults().RawDays) ||
		current.SnapshotEstimate-before.SnapshotEstimate != 1440*460*int64(defaults().RawDays) {
		t.Fatal("incorrect capacity", current)
	}
	now += 90
	if node().State != "offline" {
		t.Fatal("unstarted probe stayed paired")
	}
	now += 61
	if health().ProbeOverdue != 1 {
		t.Fatal("missing external check not counted")
	}
	in.Target = first.ID
	if _, e = db.manage("probe-revoke", "admin", in); e != nil {
		t.Fatal(e)
	}
	if _, e = db.manage("probe-invite", "admin", in); e != nil {
		t.Fatal(e)
	}
	if _, e = db.manage("probe-revoke", "admin", in); e != conflict || node().ID == first.ID {
		t.Fatal("stale dialog revoked a replacement", e)
	}
}

func TestExternalPathLease(t *testing.T) {
	db := probeStore(t)
	if _, err := db.Exec("UPDATE resources SET node=? WHERE space='a' AND key='site'", []byte(`{"key":"site","kind":"site","name":"app.example/status/live"}`)); err != nil {
		t.Fatal(err)
	}
	v, err := db.manage("probe-invite", "admin", input{Space: "a", Host: "south", Title: "South", Resources: []string{"site", "dns"}})
	if err != nil {
		t.Fatal(err)
	}
	pair, err := db.probeExchange("probe-pair", v.Code, strings.NewReader(`{"Host":"south"}`))
	if err != nil {
		t.Fatal(err)
	}
	token := pair.(map[string]string)["token"]
	pull := func(body string) webprobe.Job {
		b, err := db.probeExchange("probe-pull", token, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		jobs := b.(webprobe.Batch).Jobs
		if len(jobs) != 1 {
			t.Fatalf("jobs %d", len(jobs))
		}
		return jobs[0]
	}
	if pull(`{"Control":"ready"}`).Kind != "dns" {
		t.Fatal("legacy path dispatch")
	}
	job := pull(`{"Control":"ready","Paths":true}`)
	raw, _ := json.Marshal(job)
	if job.Domain != "app.example" || !bytes.Contains(raw, []byte(`"Path":"/status/live"`)) {
		t.Fatal("lost path")
	}
	ms, days := 15, 90
	report, _ := json.Marshal(webprobe.Report{Lease: job.Lease, Result: webprobe.Result{Outcome: "http", Code: 503, MS: &ms, Days: &days}})
	if _, err = db.probeExchange("probe-report", token, bytes.NewReader(report)); err != nil {
		t.Fatal(err)
	}
	o, err := db.manage("catalog", "viewer", input{Space: "a"})
	if err != nil || len(o.Catalog.Events) != 1 || o.Catalog.Events[0].Key != "site" {
		t.Fatal("wrong affected resource", err)
	}
}
