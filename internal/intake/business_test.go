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
