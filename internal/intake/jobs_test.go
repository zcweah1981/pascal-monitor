package intake

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestReceipt(t *testing.T) {
	db := fleetStore(t)
	now := int64(fleetNow)
	db.now = func() time.Time { return time.Unix(now, 0) }
	in := input{Space: "a", Title: "Weekly"}
	manage := func(op string) overview {
		o, e := db.manage(op, "admin", in)
		if e != nil {
			t.Fatal(op, e)
		}
		return o
	}
	manage("project-create")
	c := manage("catalog").Catalog
	in.Name = c.Projects[0].ID
	in.Generation = c.Generation
	in.Operation = "worker"
	in.Revision = 15
	in.Cursor = 5
	if _, e := db.manage("job-create", "viewer", in); e != invalid {
		t.Fatal("viewer", e)
	}
	in.Space = "b"
	in.Generation = 0
	if _, e := db.manage("job-create", "admin", in); e != invalid {
		t.Fatal("space", e)
	}
	in.Space = "a"
	in.Generation = c.Generation
	token := manage("job-create").Code
	if len(token) != 64 {
		t.Fatal("missing credential")
	}
	h := db.Handler()
	post := func(code int, body string) {
		r := httptest.NewRequest("POST", "/api/pascal/v1/receipt", strings.NewReader(body))
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != code {
			t.Fatalf("%s got %d want %d", body, w.Code, code)
		}
	}
	send := func(code int, event string, id int64) { post(code, fmt.Sprintf(`{"event":"%s","run":%d}`, event, id)) }
	state := func(phase string, open int) *resource {
		t.Helper()
		o := manage("catalog")
		b, _ := json.Marshal(o)
		if strings.Contains(string(b), token) {
			t.Fatal("leaked")
		}
		r := o.Catalog.Resources[0]
		if r.Job == nil || r.Job.Phase != phase || r.Latest == nil || (r.Latest.State == "bad") != (open > 0) {
			t.Fatalf("phase %s: %+v %+v", phase, r.Job, r.Latest)
		}
		scanCount(t, db, open, "SELECT count(*) FROM incidents WHERE ended=0")
		return r
	}
	received := make(chan int64, 8)
	fail := make(chan struct{})
	drop := make(chan struct{}, 1)
	receiver := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		var msg struct{ ID int64 }
		if json.NewDecoder(req.Body).Decode(&msg) != nil || msg.ID <= 0 {
			t.Error("invalid notification")
			w.WriteHeader(400)
			return
		}
		select {
		case <-drop:
			received <- msg.ID
			panic(http.ErrAbortHandler) // Body received, no HTTP response.
		case <-fail:
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		default:
			received <- msg.ID
		}
		w.Header().Set("X-Pascal-Receipt", strconv.FormatInt(msg.ID, 10))
		w.WriteHeader(204)
	}))
	defer receiver.Close()
	original := http.DefaultTransport
	http.DefaultTransport = receiver.Client().Transport
	defer func() { http.DefaultTransport = original }()
	db.channels = map[string]channels{"a": {Webhook: receiver.URL}}
	in = input{Space: "a", Target: "webhook", Name: "on"}
	manage("channel")
	manage("test-channel")
	db.deliver(t.Context())
	state("waiting", 0)
	post(400, `{"event":"heartbeat","output":"private"}`)
	post(400, `{"event":"heartbeat","model":"ok"}`)
	first := now - 2
	send(200, "start", first)
	send(200, "success", first)
	send(200, "success", first)
	if state("success", 0).Job.LastSuccess != now {
		t.Fatal("missing successful receipt time")
	}
	successAt := now
	now += 16
	send(200, "heartbeat", 0)
	if state("missed", 1).Job.Beat != now {
		t.Fatal("missing independent heartbeat")
	}
	db.deliver(t.Context())
	id := now
	send(200, "start", id)
	now += 4
	send(200, "start", id)
	state("running", 1)
	now++
	if e := db.expireJobs(); e != nil {
		t.Fatal(e)
	}
	state("timeout", 1)
	send(409, "start", now+6)
	send(409, "success", id)
	if state("timeout", 1).Job.LastSuccess != successAt {
		t.Fatal("late receipt changed last success")
	}
	id = now
	send(200, "start", id)
	failure := fmt.Sprintf(`{"event":"failure","run":%d,"model":"failed"}`, id)
	post(200, failure)
	post(200, failure)
	failedAt := now
	if state("failure", 1).Job.Model != "failed" {
		t.Fatal("model")
	}
	send(409, "success", first)
	send(409, "success", id)
	now++
	send(200, "start", now)
	send(409, "success", id)
	send(200, "success", now)
	r := state("success", 0)
	if r.Job.LastSuccess != now {
		t.Fatal("recovery missing last success")
	}
	var payload []byte
	var prior point
	if err := db.QueryRow("SELECT payload FROM samples WHERE space=? AND resource=? AND at=?", "a", r.Key, failedAt).Scan(&payload); err != nil {
		t.Fatal(err)
	}
	if json.Unmarshal(payload, &prior) != nil || prior.Job == nil || prior.Job.Model != "failed" || prior.Job.LastSuccess != successAt || prior.Job.Run != failedAt {
		t.Fatal("lost prior task evidence")
	}
	db.deliver(t.Context())
	log := manage("notifications").Notify.Log
	if len(log) != 3 || len(received) != 3 {
		t.Fatal("expected test, alert and recovery")
	}
	for i, prefix := range []string{"Pascal Monitor", "告警", "恢复"} {
		entry := log[2-i]
		if entry.ID != <-received || !entry.Receipt || !strings.HasPrefix(entry.Body, prefix) || entry.Accepted == 0 {
			t.Fatal("unmatched receipt", prefix)
		}
	}
	in = input{Space: "a", Operation: "incident", Target: manage("catalog").Catalog.Events[0].ID}
	group := manage("notifications").Notify.Log
	if len(group) != 2 || group[0].ID != log[0].ID || group[1].ID != log[1].ID {
		t.Fatal("incident filter")
	}
	in.Space = "b"
	if len(manage("notifications").Notify.Log) != 0 {
		t.Fatal("cross workspace delivery")
	}
	in = input{Space: "a", Target: "webhook"}
	drop <- struct{}{}
	manage("test-channel")
	db.deliver(t.Context())
	now += 90
	db.deliver(t.Context())
	unconfirmed := manage("notifications").Notify.Log[0]
	if unconfirmed.Status != "uncertain" || unconfirmed.Attempts != 1 || unconfirmed.Accepted != 0 || len(received) != 1 || <-received != unconfirmed.ID {
		t.Fatal("ambiguous delivery was retried or marked accepted")
	}
	close(fail)
	manage("test-channel")
	for i, delay := range []int64{0, 30, 60, 120} {
		now += delay
		db.deliver(t.Context())
		entry := manage("notifications").Notify.Log[0]
		if entry.Attempts != int64(min(i+1, 3)) || entry.Accepted != 0 || entry.Receipt ||
			(i < 2 && (entry.Status != "pending" || entry.Due != now+30*entry.Attempts)) || (i >= 2 && entry.Status != "failed") {
			t.Fatal("unexpected retry state", i)
		}
	}
	in = input{Space: "a", Operation: "daily"}
	if n := manage("catalog").Catalog.Brief.Notifications; n.Failed != 1 || n.Uncertain != 1 || n.Enabled != 1 {
		t.Fatal("delivery coverage", n)
	}
	if r.Job.Model != "" {
		t.Fatal("evidence inherited")
	}
	scanCount(t, db, 1, "SELECT count(*) FROM incidents")
	scanCount(t, db, 1, "SELECT count(*) FROM aggregates WHERE period=86400")
	in = input{Space: "a", Target: r.Key, Operation: "archive", Generation: manage("catalog").Catalog.Generation}
	in.Digest = manage("lifecycle-preview").Impact.Digest
	manage("lifecycle-confirm")
	send(401, "heartbeat", 0)
}

func TestJobWithNewProject(t *testing.T) {
	db := fleetStore(t)
	in := input{Space: "a", Title: "Digest", NewProject: "Weekly", Operation: "openclaw", Revision: 3900, Cursor: 300}
	if _, err := db.manage("job-create", "viewer", in); err != invalid {
		t.Fatal(err)
	}
	fail, reset := "CREATE TRIGGER failjob BEFORE INSERT ON job_monitors BEGIN SELECT RAISE(ABORT,'fail'); END", "DROP TRIGGER failjob"
	if db.postgres {
		fail, reset = "ALTER TABLE job_monitors ADD CONSTRAINT failjob CHECK(false)", "ALTER TABLE job_monitors DROP CONSTRAINT failjob"
	}
	if _, err := db.Exec(fail); err != nil {
		t.Fatal(err)
	}
	if _, err := db.manage("job-create", "admin", in); err == nil {
		t.Fatal("missing insert failure")
	}
	before, err := db.manage("catalog", "admin", input{Space: "a"})
	if err != nil || len(before.Catalog.Projects) != 0 || len(before.Catalog.Resources) != 0 || before.Catalog.Generation != 0 {
		t.Fatal("partial job creation", err)
	}
	if _, err := db.Exec(reset); err != nil {
		t.Fatal(err)
	}
	if _, err := db.manage("job-create", "admin", in); err != nil {
		t.Fatal(err)
	}
	if _, err := db.manage("job-create", "admin", in); err != conflict {
		t.Fatal(err)
	}
	in.Generation++
	if _, err := db.manage("job-create", "admin", in); err != conflict {
		t.Fatal(err)
	}
	o, err := db.manage("catalog", "admin", input{Space: "a"})
	if err != nil || len(o.Catalog.Projects) != 1 || len(o.Catalog.Resources) != 1 || o.Catalog.Generation != 1 {
		t.Fatal("inconsistent catalog", err)
	}
}

func TestIndependentJob(t *testing.T) {
	db := fleetStore(t)
	in := input{Space: "a", Title: "Independent", Operation: "worker", Revision: 300, Cursor: 30, Standalone: true}
	catalog := func() *catalog {
		o, err := db.manage("catalog", "admin", input{Space: "a"})
		if err != nil {
			t.Fatal(err)
		}
		return o.Catalog
	}
	in.Generation = catalog().Generation
	if _, err := db.manage("job-create", "viewer", in); err == nil {
		t.Fatal("viewer")
	}
	in.NewProject = "conflict"
	if _, err := db.manage("job-create", "admin", in); err == nil {
		t.Fatal("conflicting membership")
	}
	in.NewProject = ""
	if _, err := db.manage("job-create", "admin", in); err != nil {
		t.Fatal(err)
	}
	c := catalog()
	if len(c.Projects) != 0 || len(c.Resources) != 1 || len(c.Resources[0].Checks) != 1 || c.Resources[0].Job == nil {
		t.Fatal("independent job missing")
	}
	scanCount(t, db, 0, "SELECT count(*) FROM project_resources")
	if _, err := db.manage("project-create", "admin", input{Space: "a", Title: "Later", Generation: c.Generation}); err != nil {
		t.Fatal(err)
	}
	after := catalog()
	if _, err := db.manage("share", "admin", input{Space: "a", Name: after.Projects[0].ID, Target: c.Resources[0].Key, Generation: after.Generation}); err != nil {
		t.Fatal(err)
	}
	scanCount(t, db, 1, "SELECT count(*) FROM project_resources")
	scanCount(t, db, 1, "SELECT count(*) FROM job_monitors")
}
