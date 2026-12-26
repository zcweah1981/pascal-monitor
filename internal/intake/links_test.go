package intake

import (
	"encoding/json"
	"testing"
	"time"
)

func TestSiteHostLink(t *testing.T) {
	db := fleetStore(t)
	_, e := db.Exec(db.fixtureSQL(`INSERT INTO devices VALUES('a','A',NULL,1,1);
 INSERT INTO scans VALUES('a','A',1,1,1,'{}','{}');
 INSERT INTO resources VALUES('a','host','A',1,'{"key":"host","name":"A","kind":"host"}'),('a','@web/site','',NULL,'{"key":"@web/site","name":"shop.example","kind":"site"}');
 INSERT INTO projects VALUES('a','proj','Shop');
 INSERT INTO project_resources VALUES('a','proj','@web/site'),('a','proj','host');`))
	if e != nil {
		t.Fatal(e)
	}
	in := input{Space: "a", Name: "proj", Source: "@web/site", Target: "host"}
	if _, e = db.manage("link", "admin", in); e != conflict {
		t.Fatal(e)
	}
	in.Operation = "production"
	if _, e = db.manage("link", "admin", in); e != nil {
		t.Fatal(e)
	}
	in.Generation = 1
	in.Operation = ""
	if _, e = db.manage("unlink", "admin", in); e != nil {
		t.Fatal(e)
	}
}
func TestCrossHostDependencies(t *testing.T) {
	db := fleetStore(t)
	_, err := db.Exec(db.fixtureSQL(`INSERT INTO devices VALUES('a','A',NULL,1,1),('a','B',NULL,1,1);
 INSERT INTO scans VALUES('a','A',1,1,1,'{}','{}'),('a','B',1,1,1,'{}','{}');
 INSERT INTO resources VALUES('a','site','A',1,'{}'),('a','app','A',1,'{}'),('a','db','B',1,'{}'),('a','other','B',1,'{}'),('a','host','B',1,'{}');
 UPDATE resources SET node=json_object('key',key,'kind',CASE key WHEN 'site' THEN 'site' WHEN 'host' THEN 'host' WHEN 'db' THEN 'database' ELSE 'container' END,'name',key);
 INSERT INTO projects VALUES('a','proj','Shop'),('a','second','Other');
 INSERT INTO project_resources VALUES('a','proj','site'),('a','proj','app'),('a','proj','db'),('a','proj','host'),('a','second','other');
 INSERT INTO dependencies VALUES('a','site','app','route:test');`))
	if err != nil {
		t.Fatal(err)
	}
	connect := func(actor, space, op, from, to string, g int64, want error) {
		t.Helper()
		_, e := db.manage(op, actor, input{Space: space, Name: "proj", Source: from, Target: to, Generation: g})
		if e != want {
			t.Fatalf("%s %s -> %s: %v want %v", op, from, to, e, want)
		}
	}
	connect("viewer", "a", "link", "app", "db", 0, invalid)
	connect("admin", "b", "link", "app", "db", 0, conflict)
	connect("admin", "a", "link", "app", "other", 0, conflict)
	connect("admin", "a", "link", "site", "app", 0, conflict)
	connect("admin", "a", "link", "app", "host", 0, conflict)
	connect("admin", "a", "link", "app", "db", 0, nil)
	connect("admin", "a", "link", "app", "db", 1, conflict)
	connect("admin", "a", "link", "db", "app", 1, conflict)
	connect("admin", "a", "unlink", "app", "db", 0, conflict)
	connect("admin", "a", "unlink", "site", "app", 1, conflict)
	check := func(g int64, edges int) {
		t.Helper()
		o, e := db.manage("catalog", "viewer", input{Space: "a"})
		if e != nil || o.Catalog.Generation != g || len(o.Catalog.Edges) != edges {
			t.Fatalf("catalog %v %v", o.Catalog, e)
		}
	}
	check(1, 2)
	db.now = func() time.Time { return time.Unix(fleetNow+50, 0) }
	connect("admin", "a", "unlink", "app", "db", 1, nil)
	check(2, 1)
	var raw []byte
	var past topology
	if e := db.QueryRow("SELECT payload FROM topology_versions WHERE space='a' AND project='proj' AND reason='link' AND until=?", fleetNow+50).Scan(&raw); e != nil || json.Unmarshal(raw, &past) != nil || len(past.Edges) != 2 {
		t.Fatal("lost linked history", e)
	}
	connect("admin", "a", "link", "app", "db", 2, nil)
	tx, e := db.Begin()
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback()
	c, e := readCatalog(tx, "a")
	if e != nil {
		t.Fatal(e)
	}
	s := &scanView{Revision: 1}
	s.Graph.Host = "B"
	for _, r := range c.Resources {
		if r.Key == "db" {
			s.Graph.Candidates = append(s.Graph.Candidates, r.Candidate)
		}
	}
	for i, title := range []string{"Shop", "Other"} {
		plan := &importPlan{Rows: []importRow{{choice: choice{Key: "db", Mode: "record", Projects: []string{title}}, Reused: true}}}
		if e = applyPlan(tx, "a", s, plan, fleetNow+60); e != nil {
			t.Fatal(e)
		}
		c, e = readCatalog(tx, "a")
		if e != nil || len(c.Edges) != 2-i {
			t.Fatalf("reimport %s: %v %v", title, c.Edges, e)
		}
	}
}
