package intake

import (
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestEnvironmentHierarchy(t *testing.T) {
	db := fleetStore(t)
	for i, h := range []string{"prod", "stage", "west"} {
		token, s := scanDevice(t, db, "a", h)
		in := scanDraft(t, db, token, s, int64(i))
		for j := range in.Choices {
			in.Choices[j].Projects = []string{h}
		}
		confirmScan(t, db, in)
	}
	ids := map[string]string{}
	keys := map[string]string{}
	c, err := db.manage("catalog", "admin", input{Space: "a"})
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range c.Catalog.Projects {
		ids[p.Title] = p.ID
	}
	for _, r := range c.Catalog.Resources {
		if r.Kind == "container" {
			keys[r.Host] = r.Key
		}
	}
	pair := input{Space: "a", Name: ids["prod"], Target: ids["stage"], Generation: 3}
	if _, e := db.manage("environment-pair", "viewer", pair); e == nil {
		t.Fatal("viewer")
	}
	wrong := pair
	wrong.Space = "b"
	wrong.Generation = 0
	if _, e := db.manage("environment-pair", "admin", wrong); e == nil {
		t.Fatal("foreign pair")
	}
	if _, e := db.manage("environment-pair", "admin", pair); e != nil {
		t.Fatal(e)
	}
	pair.Generation++
	if _, e := db.manage("environment-pair", "admin", pair); e == nil {
		t.Fatal("nested")
	}
	if _, e := db.manage("scope-policy", "admin", input{Space: "a", Name: ids["stage"], Operation: "project", Overrides: overrides{"Failures": 5}, Generation: 4}); e != nil {
		t.Fatal(e)
	}
	tx, e := db.Begin()
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback()
	for _, h := range []string{"prod", "stage"} {
		p, e := effective(tx, "a", keys[h])
		if e != nil || (p.Failures == 5) != (h == "stage") {
			t.Fatal(p, e)
		}
	}
	if _, e = tx.Exec("INSERT INTO subscriptions(space,channel) VALUES('a','webhook')"); e != nil {
		t.Fatal(e)
	}
	if _, e = tx.Exec("INSERT INTO dependencies VALUES('a',?,?,'manual:cross-host')", keys["prod"], keys["stage"]); e != nil {
		t.Fatal(e)
	}
	var gap int64
	if e = tx.QueryRow("SELECT seconds FROM checks WHERE space='a' AND resource=?", keys["stage"]).Scan(&gap); e != nil {
		t.Fatal(e)
	}
	send := func(h string, i int64, state string) {
		at := fleetNow + i*gap
		if e := db.record(tx, "a", keys[h], point{At: at, State: state, Text: "sample"}, at); e != nil {
			t.Fatal(e)
		}
	}
	for i := int64(0); i < 5; i++ {
		send("prod", i, "bad")
		send("stage", i, "bad")
		if i == 3 {
			var got int
			if e = tx.QueryRow("SELECT count(*) FROM incidents WHERE ended=0 AND resource=?", keys["stage"]).Scan(&got); e != nil || got != 0 {
				t.Fatal("early alarm", got, e)
			}
		}
	}
	for i := int64(5); i < 10; i++ {
		send("stage", i, "ok")
	}
	if e = tx.Commit(); e != nil {
		t.Fatal(e)
	}
	scanCount(t, db, 2, "SELECT count(DISTINCT cluster) FROM incidents")
	scanCount(t, db, 1, "SELECT count(*) FROM deliveries WHERE body LIKE '恢复%测试%'")
	scanCount(t, db, 1, "SELECT count(*) FROM deliveries WHERE body LIKE '告警%生产%'")
	scanCount(t, db, 1, "SELECT count(*) FROM incidents WHERE resource=? AND ended=0", keys["prod"])
	merge := input{Space: "a", Name: ids["stage"], Title: "prod", Generation: 5}
	if _, e = db.manage("merge-preview", "admin", merge); e == nil {
		t.Fatal("mixed stages")
	}
	merge.Name = ids["west"]
	out, e := db.manage("merge-preview", "admin", merge)
	if e != nil || out.Merge == nil || len(out.Merge.Hosts) != 2 || out.Merge.Resources != 4 {
		t.Fatal(out.Merge, e)
	}
	if _, e = db.manage("project-merge", "admin", merge); e == nil {
		t.Fatal("missing preview")
	}
	merge.Digest = "wrong"
	if _, e = db.manage("project-merge", "admin", merge); e == nil {
		t.Fatal("unbound approval")
	}
	merge.Digest = out.Merge.Digest
	if _, e = db.manage("project-merge", "admin", merge); e != nil {
		t.Fatal(e)
	}
	if _, e = db.manage("project-merge", "admin", merge); e == nil {
		t.Fatal("replayed")
	}
	scanCount(t, db, 4, "SELECT count(*) FROM project_resources WHERE project=?", ids["prod"])
	scanCount(t, db, 6, "SELECT count(*) FROM checks")
	tx, e = db.Begin()
	if e != nil {
		t.Fatal(e)
	}
	if validateStage(tx, "a", ids["stage"], ids["stage"], "production") != conflict || validateStage(tx, "a", ids["prod"], ids["prod"], "preview") != conflict {
		t.Error("crossed environment")
	}
	tx.Rollback()
	pair.Generation = 6
	if _, e = db.manage("environment-unpair", "admin", pair); e != nil {
		t.Fatal(e)
	}
	scanCount(t, db, 0, "SELECT count(*) FROM project_environments")
	scanCount(t, db, 2, "SELECT count(*) FROM projects")
	pair.Generation, pair.Target, pair.Title = 7, "", "Sandbox"
	if _, e = db.manage("environment-pair", "admin", pair); e != nil {
		t.Fatal(e)
	}
	if e = db.loadKey(db.dir); e != nil {
		t.Fatal(e)
	}
	dir := t.TempDir()
	archive, dst := filepath.Join(dir, "copy"), filepath.Join(dir, "restored")
	if e = db.Backup(t.Context(), archive); e != nil {
		t.Fatal(e)
	}
	if e = Restore(archive, dst); e != nil {
		t.Fatal(e)
	}
	restored, e := Open(dst)
	if e != nil {
		t.Fatal(e)
	}
	defer restored.Close()
	scanCount(t, restored, 1, "SELECT count(*) FROM project_environments WHERE space='a' AND production=?", ids["prod"])
	scanCount(t, restored, 6, "SELECT count(*) FROM checks")
}

func TestEnvironmentCorrectionAfterReplacement(t *testing.T) {
	db := fleetStore(t)
	token, s := scanDevice(t, db, "a", "west")
	api := s.Services[0]
	api.Service, api.Name, api.Instance = "api", "api", strings.Repeat("b", 64)
	s.Services = append(s.Services, api)
	confirmScan(t, db, scanDraft(t, db, token, s, 0))
	if _, err := db.Exec("INSERT INTO dependencies VALUES('a','west/compose/shop/web/1','west/compose/shop/api/1','manual:source:production')"); err != nil {
		t.Fatal(err)
	}
	s.CollectedAt = s.CollectedAt.Add(time.Second)
	s.Services[0].Instance = strings.Repeat("c", 64)
	confirmScan(t, db, scanDraft(t, db, token, s, 1))
	scanCount(t, db, 1, "SELECT count(*) FROM dependencies WHERE space='a' AND evidence='manual:source:production'")
}

func TestEnvironmentDismissal(t *testing.T) {
	db := fleetStore(t)
	_, e := db.Exec(`INSERT INTO resources VALUES('a','@web/site','',NULL,'{"key":"@web/site","name":"shop.example","kind":"site"}'),('a','@web/platform/app','',NULL,'{"key":"@web/platform/app","name":"api","kind":"platform","environment":"production"}');
 INSERT INTO projects VALUES('a','proj','Shop'),('a','staging','Preview');
 INSERT INTO project_resources VALUES('a','proj','@web/site'),('a','proj','@web/platform/app');`)
	if e != nil {
		t.Fatal(e)
	}
	if _, err := db.manage("environment-pair", "admin", input{Space: "a", Name: "staging", Target: "proj"}); err != conflict {
		t.Fatal("production as preview", err)
	}
	in := input{Space: "a", Name: "proj", Source: "@web/site", Target: "@web/platform/app"}
	if _, err := db.manage("dismiss-dependency", "viewer", in); err == nil {
		t.Fatal("viewer")
	}
	for i, op := range []string{"dismiss-dependency", "link", "unlink"} {
		in.Generation = int64(i)
		in.Operation = ""
		if op == "link" {
			in.Operation = "production"
		}
		if _, err := db.manage(op, "admin", in); err != nil {
			t.Fatal(op, err)
		}
		for _, s := range []string{"a", "b"} {
			v, err := db.manage("catalog", "admin", input{Space: s})
			if err != nil {
				t.Fatal(err)
			}
			if (len(v.Catalog.Dismissed) == 1) != (op != "link" && s == "a") {
				t.Fatal(op, s)
			}
		}
	}
}
