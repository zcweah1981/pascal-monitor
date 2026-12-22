package intake

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/operations"
)

func TestTopologyHistory(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, e := contractStore(t, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	tx, e := db.Begin()
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback()
	must := func(e error) {
		t.Helper()
		if e != nil {
			t.Fatal(e)
		}
	}
	exec := func(q string) { t.Helper(); _, err := tx.Exec(q); must(err) }
	exec(`INSERT INTO spaces VALUES('a','QA',0),('b','other',0);
 INSERT INTO devices VALUES('a','dev',NULL,1,1);
 INSERT INTO scans VALUES('a','dev',1,1,1,'{}','{}');
 INSERT INTO resources VALUES('a','web','dev',1,'{"key":"web","kind":"container","name":"old"}'),('a','site','dev',1,'{"key":"site","name":"entry","kind":"site"}');
 INSERT INTO projects VALUES('a','one','A'),('a','two','B'),('b','one','other');
 INSERT INTO project_resources VALUES('a','one','web'),('a','one','site');
 INSERT INTO dependencies VALUES('a','site','web','route:x');
 INSERT INTO checks VALUES('a','web','container',30,0);
 INSERT INTO samples VALUES('a','web',100,100,'{"At":100,"State":"bad"}');`)
	must(captureVersions(tx, "a", "confirm", 100))
	must(captureVersions(tx, "a", "confirm", 101))
	must(db.incident(tx, "a", "web", "check", true, "stopped", 105))
	exec(`DELETE FROM dependencies;DELETE FROM checks;UPDATE resources SET node='{"key":"web","kind":"container","name":"new"}' WHERE key='web';
 UPDATE project_resources SET project='two' WHERE resource='web';UPDATE projects SET title='new' WHERE id='one' AND space='a';`)
	must(captureVersions(tx, "a", "confirm", 111))
	o := overview{Space: "a"}
	get := func(id string, at int64) *board {
		t.Helper()
		must(o.projectBoard(tx, input{Target: id, Revision: 1, Cursor: at}, 200))
		return o.Board
	}
	b := get("one", 0)
	if len(b.Versions) != 2 || len(b.Timeline) != 1 || b.Timeline[0].Name != "old" {
		t.Fatal("historical membership", b)
	}
	if len(get("two", 0).Timeline) != 0 {
		t.Fatal("future membership")
	}
	if get("one", 99).Topology != nil {
		t.Fatal("invented version")
	}
	old := get("one", 109)
	if old.Topology.Title != "A" || len(old.Topology.Edges) != 1 || old.Frame["web"].State != "bad" || len(old.Active) != 1 {
		t.Fatal("lost historical state")
	}
	if len(get("one", 111).Topology.Nodes) != 1 || len(get("two", 112).Frame) != 0 {
		t.Fatal("wrong change boundary")
	}
	in := input{Revision: 1, Target: "one", Cursor: 109, Version: old.Version}
	o.Space = "b"
	if o.projectBoard(tx, in, 200) != conflict {
		t.Fatal("cross-space version")
	}
	o.Space = "a"
	must(editProject(tx, "a", "project-merge", "one", "B"))
	must(archiveProject(tx, "a", "one", "B", 125))
	must(captureVersions(tx, "a", "project-merge", 125))
	in.Target = "two"
	must(o.projectBoard(tx, in, 200))
	if o.Board.Topology.Title != "A" {
		t.Fatal("archive")
	}
	must(db.prune(tx, 200+86400*190))
	if len(get("two", 0).Versions) != 1 {
		t.Fatal("version retention")
	}
}

func TestProcessCostValidation(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, e := contractStore(t, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	token := secret()
	now := int64(1900000000)
	db.now = func() time.Time { return time.Unix(now, 0) }
	if _, e = db.Exec("INSERT INTO spaces VALUES('a','QA',0)"); e != nil {
		t.Fatal(e)
	}
	if _, e = db.Exec("INSERT INTO devices(workspace,host,credential,paired,heartbeat) VALUES('a','dev',?,?,?)", digest(token), now, now); e != nil {
		t.Fatal(e)
	}
	send := func(cost *operations.ProcessCost, want error) {
		t.Helper()
		raw, _ := json.Marshal(operations.Health{Version: secret(), Arch: "amd64", At: now, Process: cost})
		if _, err := db.deviceExchange("health", token, bytes.NewReader(raw)); err != want {
			t.Fatal(err)
		}
	}
	send(nil, nil)
	send(&operations.ProcessCost{RSS: -1, Span: 30}, badBody)
	send(&operations.ProcessCost{RSS: 1000, CPU: 1, Span: 30}, nil)
	send(&operations.ProcessCost{RSS: 1000, CPU: 1, Span: 30}, nil)
	now += 15
	send(&operations.ProcessCost{RSS: 2000, CPU: 4, Span: 15}, nil)
	tx, e := db.Begin()
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback()
	o := overview{Space: "a", Role: "viewer"}
	if e = o.taskAction(tx, "device", input{Host: "dev"}, now); e != nil {
		t.Fatal(e)
	}
	c := o.Detail.Cost
	if c == nil || c.Count != 2 || c.CPU != 2 || c.MeanRSS != 1500 || c.PeakRSS != 2000 {
		t.Fatal(c)
	}
	if e = db.prune(tx, now+86401); e != nil {
		t.Fatal(e)
	}
	var count int
	if e = tx.QueryRow("SELECT count(*) FROM agent_cost").Scan(&count); e != nil || count != 0 {
		t.Fatal(e, count)
	}
}

func TestWrongReceiptIsNotConfirmation(t *testing.T) {
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Pascal-Receipt", "19")
		w.WriteHeader(204)
	}))
	defer srv.Close()
	c := channels{Webhook: srv.URL}
	confirmed := true
	if e := c.send(context.Background(), "webhook", "test", 9, srv.Client(), &confirmed); e != nil || confirmed {
		t.Fatal("invalid receipt", e)
	}
}

func TestThreeYearDailySeries(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, e := contractStore(t, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	tx, e := db.Begin()
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback()
	if _, e = tx.Exec(`INSERT INTO spaces VALUES('a','QA',0);
 INSERT INTO devices VALUES('a','dev',NULL,1,1);
 INSERT INTO scans VALUES('a','dev',1,1,1,'{}','{}');
 INSERT INTO resources VALUES('a','web','dev',1,'{}');
 INSERT INTO policies VALUES('a','{"DayDays":1095}');`); e != nil {
		t.Fatal(e)
	}
	now := int64(1900000000)
	// Keep a deliberately missing day and do not fill missing readings with zero.
	for i := int64(0); i <= 1096; i++ {
		if i == 250 {
			continue
		}
		at := now - 86400*i
		cpu := float64(i % 100)
		if err := rollup(tx, "a", "web", point{At: at, State: "ok", CPU: &cpu}); err != nil {
			t.Fatal(err)
		}
		if err := rollup(tx, "a", "web", point{At: at + 1, State: "unknown"}); err != nil {
			t.Fatal(err)
		}
	}
	if e = db.prune(tx, now+2); e != nil {
		t.Fatal(e)
	}
	o := &overview{Space: "a"}
	if e = sampleHistory(tx, o, input{Operation: "day", Revision: 26280, Target: "web"}, now+2); e != nil {
		t.Fatal(e)
	}
	if len(o.History) != 1094 {
		t.Fatal(len(o.History))
	}
	for _, p := range o.History {
		age := (now + 1 - p.At) / 86400
		if age == 250 || age >= 1095 || p.CPU == nil || *p.CPU != float64(age%100) || p.State != "unknown" {
			t.Fatal(age, p)
		}
	}
}
