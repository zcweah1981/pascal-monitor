package intake

import (
	"os"
	"testing"
)

func TestProjectReplayAndLevels(t *testing.T) {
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
	_, e = tx.Exec(`INSERT INTO spaces VALUES('a','QA',0);INSERT INTO accounts VALUES('admin','','{}',NULL,0);
 INSERT INTO devices VALUES('a','dev',NULL,1,1);
 INSERT INTO scans VALUES('a','dev',1,1,1,'{}','{}');
 INSERT INTO resources VALUES('a','web','dev',1,'{}'),('a','proxy','dev',1,'{}'),('a','site','dev',1,'{}');
 INSERT INTO projects VALUES('a','one','A'),('a','two','B');
 INSERT INTO project_resources VALUES('a','one','web'),('a','two','web'),('a','two','proxy'),('a','one','site');
 INSERT INTO dependencies VALUES('a','site','proxy','route:p/n/x'),('a','proxy','web','route:p/n/y');
 INSERT INTO checks VALUES('a','proxy','container',30,0),('a','web','container',30,0),('a','site','http',300,0);`)
	if e != nil {
		t.Fatal(e)
	}
	o := &overview{Space: "a", User: "admin"}
	now := int64(1900000000)
	if _, err := tx.Exec(db.fixtureSQL(`UPDATE resources SET node=json_object('key',key,'kind','container','name',key)`)); err != nil {
		t.Fatal(err)
	}
	if err := captureVersions(tx, "a", "confirm", now); err != nil {
		t.Fatal(err)
	}
	save := func(name, key string, g int64, v overrides, want error) {
		t.Helper()
		op := "project"
		if key != "" {
			op = "resource"
		}
		if err := db.saveScope(tx, o, input{Operation: op, Name: name, Target: key, Generation: g, Overrides: v}, now); err != want {
			t.Fatalf("scope %v want %v", err, want)
		}
	}
	save("one", "proxy", 0, overrides{}, conflict)
	save("one", "", 0, overrides{"MaxRows": 12000}, badBody)
	save("one", "", 0, overrides{"CPU": 0}, badBody)
	save("one", "", 0, overrides{"CPU": 65, "Interval": 15, "Failures": 2, "Domain": 50}, nil)
	save("one", "", 0, overrides{}, conflict)
	save("two", "", 1, overrides{"CPU": 75, "Failures": 2, "Recoveries": 2}, nil)
	save("one", "web", 2, overrides{"CPU": 85}, nil)
	p, e := effective(tx, "a", "web")
	if e != nil || p.CPU != 85 || p.Interval != 15 || p.Failures != 2 || p.Recoveries != 2 || p.Domain != 50 {
		t.Fatal(p, e)
	}
	q, e := devicePolicy(tx, "a", "dev")
	if e != nil || q.Interval != 15 {
		t.Fatal(q, e)
	}
	save("two", "web", 3, overrides{}, nil)
	boardAt := func(at int64) *board {
		t.Helper()
		if e := o.projectBoard(tx, input{Target: "one", Revision: 1, Cursor: at}, now+300); e != nil {
			t.Fatal(e)
		}
		return o.Board
	}
	b := boardAt(0)
	if _, ok := b.Workspace["RawDays"]; ok {
		t.Fatal("workspace-only fields exposed")
	}
	if len(b.Effective) != 2 || b.Effective["web"]["CPU"] != 65 {
		t.Fatal(b)
	}
	record := func(at int64, state string) {
		if e := db.record(tx, "a", "web", point{At: now + at, State: state, Text: state}, now+at+1); e != nil {
			t.Fatal(e)
		}
	}
	record(0, "ok")
	record(15, "bad")
	record(30, "bad")
	if len(boardAt(0).Timeline) != 1 {
		t.Fatal("trigger")
	}
	id := o.Board.Timeline[0].ID
	for i, op := range []string{"mute", "ack"} {
		if e := db.monitorAction(tx, o, op, input{Target: id, Revision: 15}, now+32+int64(i)); e != nil {
			t.Fatal(e)
		}
	}
	if e := db.incident(tx, "a", "site", "check", true, "HTTP", now+40); e != nil {
		t.Fatal(e)
	}
	var count int
	if e := tx.QueryRow("SELECT count(distinct cluster) FROM incidents").Scan(&count); e != nil || count != 2 {
		t.Fatal("shared proxy combined unrelated sites", e)
	}
	record(45, "ok")
	record(60, "ok")
	timeline := boardAt(0).Timeline
	if len(timeline) != 5 || timeline[0].Action != "恢复" || timeline[2].Action != "确认" || timeline[3].Action != "静默" {
		t.Fatal(timeline)
	}
	// A recovery may be the only transition within the selected window.
	if err := o.projectBoard(tx, input{Target: "one", Revision: 1}, now+3600+42); err != nil {
		t.Fatal(err)
	}
	if steps := o.Board.Timeline; len(steps) != 1 || steps[0].ID != id || steps[0].Message == "" || steps[0].Message != timeline[4].Message {
		t.Fatalf("missing original title for boundary event: %+v", steps)
	}
	for offset, want := range map[int64]string{0: "unknown", 15: "ok", 16: "bad", 35: "bad", 46: "ok", 200: "unknown"} {
		frame := boardAt(now + offset).Frame
		if len(frame) != 2 || frame["web"].State != want {
			t.Fatal(offset, frame)
		}
	}
	if e := db.incident(tx, "a", "proxy", "offline", true, "offline", now+70); e != nil {
		t.Fatal(e)
	}
	if boardAt(now + 75).Frame["web"].State != "unknown" {
		t.Fatal("offline")
	}
	if e := editProject(tx, "a", "project-merge", "one", "B"); e != nil {
		t.Fatal(e)
	}
	if e := refreshChecks(tx, "a"); e != nil {
		t.Fatal(e)
	}
	if p, e := devicePolicy(tx, "a", "dev"); e != nil || p.Interval != 30 {
		t.Fatal(p, e)
	}
	if _, e := tx.Exec("UPDATE checks SET seconds=CASE resource WHEN 'proxy' THEN 120 ELSE 300 END"); e != nil {
		t.Fatal(e)
	}
	if p, e := devicePolicy(tx, "a", "dev"); e != nil || p.Interval != 60 {
		t.Fatal(p, e)
	}
	if _, e := tx.Exec("DELETE FROM incidents"); e != nil {
		t.Fatal(e)
	}
	if e := tx.QueryRow("SELECT count(*) FROM incident_actions").Scan(&count); e != nil || count != 0 {
		t.Fatal("retained actions", e)
	}
	if _, e := tx.Exec(`UPDATE checks SET kind='dns' WHERE resource IN ('web','proxy')`); e != nil {
		t.Fatal(e)
	}
	if _, e := tx.Exec(`
 INSERT INTO registrations VALUES('a','web','a.example',?,?),('a','proxy','b.example',?,?);`, now, now+60*86400, now, now+60*86400); e != nil {
		t.Fatal(e)
	}
	save("two", "web", 4, overrides{"Domain": 90}, nil)
	catalog, e := readCatalog(tx, "a")
	if e != nil {
		t.Fatal(e)
	}
	if e = readStatus(tx, "a", catalog, now); e != nil {
		t.Fatal("domain status in resource list", e)
	}
	seen := 0
	for _, r := range catalog.Resources {
		if r.Registration != nil {
			seen++
			if (r.Registration.State == "bad") != (r.Key == "web") {
				t.Fatal("wrong registration policy", r.Key, r.Registration.State)
			}
		}
	}
	if seen != 2 {
		t.Fatal("expected two registration records", seen)
	}
	if e := tx.QueryRow("SELECT count(*) FROM incidents WHERE rule='expiry' AND ended=0").Scan(&count); e != nil || count != 1 {
		t.Fatal("domain policy escaped resource", e, count)
	}
	save("two", "web", 5, overrides{}, nil)
	if e := tx.QueryRow("SELECT count(*) FROM incidents WHERE resource='web' AND phase='resolved'").Scan(&count); e != nil || count != 1 {
		t.Fatal("domain policy reset", e, count)
	}
	for _, in := range []input{{Target: "two", Revision: 2}, {Target: "two", Revision: 1, Cursor: now + 1}, {Target: "two", Revision: 1, Cursor: now - 86400}} {
		if e := o.projectBoard(tx, in, now); e != badBody {
			t.Fatal("invalid range", e)
		}
	}
}

func TestPageReadinessTransportGroup(t *testing.T) {
	db := fleetStore(t)
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if _, err = tx.Exec("INSERT INTO devices VALUES('a','dev',NULL,1,1); INSERT INTO scans VALUES('a','dev',1,1,1,'{}','{}'); INSERT INTO projects VALUES('a','one','A')"); err != nil {
		t.Fatal(err)
	}
	for i, msg := range []string{"连接失败", "HTTP 503"} {
		root := "@web/site/https/" + []string{"one.example", "two.example"}[i]
		for _, key := range []string{root, root + "/ready"} {
			if _, err = tx.Exec("INSERT INTO resources VALUES('a',?,'',NULL,'{}')", key); err != nil {
				t.Fatal(err)
			}
			if _, err = tx.Exec("INSERT INTO project_resources VALUES('a','one',?)", key); err != nil {
				t.Fatal(err)
			}
			if err = db.incident(tx, "a", key, "check", true, msg, 1900000000); err != nil {
				t.Fatal(err)
			}
		}
		if _, err = tx.Exec("INSERT INTO samples VALUES('a',?,1899999981,1900000000,?)", root, []byte(`{"At":1899999981,"State":"bad"}`)); err != nil {
			t.Fatal(err)
		}
		o := &overview{Space: "a"}
		if err = sampleHistory(tx, o, input{Target: root, Revision: 1, Cursor: 1900000000}, 1900000060); err != nil || len(o.History) != 1 || o.History[0].Received-o.History[0].At != 19 {
			t.Fatal("missing clock", err)
		}
		var groups int
		if err = tx.QueryRow("SELECT count(distinct cluster) FROM incidents WHERE space='a' AND resource IN (?,?)", root, root+"/ready").Scan(&groups); err != nil || groups != i+1 {
			t.Fatal(groups, err)
		}
		for _, k := range []string{root, root + "/ready"} {
			if err = db.incident(tx, "a", k, "check", false, "ok", 1900000060); err != nil {
				t.Fatal(err)
			}
		}
	}
}
