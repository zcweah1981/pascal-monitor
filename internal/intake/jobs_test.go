package intake

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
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
	state("waiting", 0)
	post(400, `{"event":"heartbeat","output":"private"}`)
	post(400, `{"event":"heartbeat","model":"ok"}`)
	first := now - 2
	send(200, "start", first)
	send(200, "success", first)
	send(200, "success", first)
	state("success", 0)
	now += 16
	send(200, "heartbeat", 0)
	if state("missed", 1).Job.Beat != now {
		t.Fatal("missing independent heartbeat")
	}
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
	id = now
	send(200, "start", id)
	failure := fmt.Sprintf(`{"event":"failure","run":%d,"model":"failed"}`, id)
	post(200, failure)
	post(200, failure)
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
