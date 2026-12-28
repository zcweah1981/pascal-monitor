package intake

import "testing"

func TestBusinessProjects(t *testing.T) {
	db := fleetStore(t)
	for _, title := range []string{"Supabase", "SUPABASE", "主机监控"} {
		if _, err := db.manage("project-create", "admin", input{Space: "a", Title: title}); err == nil {
			t.Fatal("infrastructure project", title)
		}
	}
	token, s := scanDevice(t, db, "a", "west")
	s.Services = nil
	draft := scanDraft(t, db, token, s, 0)
	draft.Choices[0].Projects = []string{}
	confirmScan(t, db, draft)
	scanCount(t, db, 0, "SELECT count(*) FROM projects")
	scanCount(t, db, 1, "SELECT count(*) FROM checks WHERE kind='host'")
	if _, e := db.Exec("INSERT INTO projects VALUES('a','legacy','主机监控'); INSERT INTO project_resources VALUES('a','legacy','west/host')"); e != nil {
		t.Fatal(e)
	}
	in := input{Space: "a", Name: "legacy", Title: "主机监控", Generation: 1}
	for _, bad := range []input{{Space: "b", Name: "legacy", Title: in.Title}, {Space: "a", Name: "legacy", Title: in.Title}, {Space: "a", Name: "legacy", Title: "other", Generation: 1}} {
		if _, e := db.manage("project-release-hosts", "admin", bad); e == nil {
			t.Fatal(bad)
		}
	}
	if _, e := db.manage("project-release-hosts", "viewer", in); e == nil {
		t.Fatal("viewer")
	}
	if _, e := db.manage("project-release-hosts", "admin", in); e != nil {
		t.Fatal(e)
	}
	scanCount(t, db, 0, "SELECT count(*) FROM projects")
	scanCount(t, db, 1, "SELECT count(*) FROM checks WHERE kind='host'")
	token, s = scanDevice(t, db, "a", "east")
	confirmScan(t, db, scanDraft(t, db, token, s, 2))
	o, e := db.manage("catalog", "admin", input{Space: "a"})
	if e != nil || len(o.Catalog.Projects) != 1 {
		t.Fatal(e)
	}
	if _, e = db.manage("project-release-hosts", "admin", input{Space: "a", Name: o.Catalog.Projects[0].ID, Title: "Store", Generation: 3}); e == nil {
		t.Fatal("released business")
	}
}

func TestStandaloneInfrastructure(t *testing.T) {
	db := fleetStore(t)
	token, s := scanDevice(t, db, "a", "west")
	draft := scanDraft(t, db, token, s, 0)
	for i := range draft.Choices {
		r := &draft.Choices[i]
		if r.Key == "west/compose/shop/web/1" {
			r.Mode = "infrastructure"
			r.Projects = nil
		} else {
			r.Mode = "defer"
		}
	}
	if _, e := db.manage("preview", "viewer", draft); e == nil {
		t.Fatal("viewer")
	}
	confirmScan(t, db, draft)
	scanCount(t, db, 1, "SELECT count(*) FROM resources")
	scanCount(t, db, 0, "SELECT count(*) FROM projects")
	scanCount(t, db, 0, "SELECT count(*) FROM checks")
	draft.Generation = 1
	if _, e := db.manage("preview", "admin", draft); e == nil {
		t.Fatal("existing target")
	}
	for i := range draft.Choices {
		if draft.Choices[i].Mode == "infrastructure" {
			draft.Choices[i].Mode = "monitor"
			draft.Choices[i].Projects = []string{"Shop"}
		}
	}
	confirmScan(t, db, draft)
	scanCount(t, db, 1, "SELECT count(*) FROM checks")
	scanCount(t, db, 1, "SELECT count(*) FROM project_resources")
}

func TestIndependentChecks(t *testing.T) {
	db := fleetStore(t)
	token, s := scanDevice(t, db, "a", "west")
	draft := scanDraft(t, db, token, s, 0)
	var item *choice
	for i := range draft.Choices {
		r := &draft.Choices[i]
		r.Mode = "defer"
		if r.Key == "west/compose/shop/web/1" {
			item = r
			r.Mode = "monitor"
			r.Projects = nil
		}
	}
	if _, e := db.manage("preview", "admin", draft); e == nil {
		t.Fatal("unregistered node")
	}
	item.Mode = "infrastructure"
	confirmScan(t, db, draft)
	draft.Generation++
	item.Mode = "monitor"
	if _, e := db.manage("preview", "viewer", draft); e == nil {
		t.Fatal("viewer")
	}
	confirmScan(t, db, draft)
	scanCount(t, db, 1, "SELECT count(*) FROM checks WHERE kind='container'")
	scanCount(t, db, 0, "SELECT count(*) FROM projects")
	draft.Generation++
	item.Mode = "record"
	confirmScan(t, db, draft)
	scanCount(t, db, 0, "SELECT count(*) FROM checks")
	draft.Generation++
	item.Mode = "monitor"
	item.Projects = []string{"Store"}
	confirmScan(t, db, draft)
	draft.Generation++
	item.Projects = nil
	if _, e := db.manage("preview", "admin", draft); e == nil {
		t.Fatal("removed ownership")
	}
	scanCount(t, db, 1, "SELECT count(*) FROM project_resources")
}

func TestLocalServiceDependency(t *testing.T) {
	db := fleetStore(t)
	_, e := db.Exec(`INSERT INTO devices VALUES('a','west',NULL,1,1);
 INSERT INTO scans VALUES('a','west',1,1,1,'{}','{}');
 INSERT INTO resources VALUES('a','app','west',1,'{"key":"app","kind":"container"}'),('a','db','west',1,'{"key":"db","kind":"database"}'),('a','proxy','west',1,'{"key":"proxy","kind":"container","evidence":"proxy-routes"}');
 INSERT INTO projects VALUES('a','p','Shop');
 INSERT INTO project_resources VALUES('a','p','app'),('a','p','db'),('a','p','proxy');`)
	if e != nil {
		t.Fatal(e)
	}
	in := input{Space: "a", Name: "p", Source: "app", Target: "db"}
	if _, e = db.manage("link", "admin", in); e != conflict {
		t.Fatal("no environment", e)
	}
	in.Operation = "production"
	if _, e = db.manage("link", "admin", in); e != nil {
		t.Fatal(e)
	}
	in.Generation++
	in.Source, in.Target = "db", "app"
	if _, e = db.manage("link", "admin", in); e != conflict {
		t.Fatal("cycle", e)
	}
	in.Source = "proxy"
	if _, e = db.manage("link", "admin", in); e != conflict {
		t.Fatal("shared route", e)
	}
	in.Source, in.Target, in.Operation = "app", "db", ""
	if _, e = db.manage("unlink", "admin", in); e != nil {
		t.Fatal(e)
	}
}
