package intake

import (
	"encoding/json"
	"github.com/zcweah1981/pascal-monitor/internal/hosting"
	"testing"
	"time"
)

func TestPlatformMigration(t *testing.T) {
	db := fleetStore(t)
	if db.postgres {
		t.Skip("SQLite pragma migration")
	}
	_, err := db.Exec(`INSERT INTO projects VALUES('a','p','Store');
 INSERT INTO hosted_apps VALUES('a','bound','p','vercel','unique',X'01','{"Name":"Shop","Label":"生产","Env":"production","State":"READY","Deployment":"old"}',1,1,'');
 DROP TABLE dismissed_dependencies; DROP TABLE project_environments; PRAGMA user_version=15;`)
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err = migrate(db.DB); err != nil {
			t.Fatal(err)
		}
	}
	scanCount(t, db, 17, "PRAGMA user_version")
	scanCount(t, db, 1, "SELECT count(*) FROM project_resources WHERE resource='@web/platform/bound'")
	scanCount(t, db, 1, "SELECT count(*) FROM checks WHERE kind='platform'")
	scanCount(t, db, 1, "SELECT count(*) FROM topology_versions")
	scanCount(t, db, 0, "SELECT count(*) FROM samples")
	c, e := db.manage("catalog", "viewer", input{Space: "a"})
	if e != nil || len(c.Catalog.Resources) != 1 || c.Catalog.Resources[0].Latest != nil {
		t.Fatal("backfill must not invent a sample", e)
	}
}

func TestCrossSourceTopology(t *testing.T) {
	db := fleetStore(t)
	db.channelKey = make([]byte, 32)
	db.hostingClient.Transport = &platformTransport{t: t, status: 200}
	now := int64(fleetNow)
	db.now = func() time.Time { return time.Unix(now, 0) }
	var generation int64
	call := func(op string, in input, expected error) overview {
		t.Helper()
		in.Space = "a"
		in.Generation = generation
		o, e := db.manage(op, "admin", in)
		if e != expected {
			t.Fatalf("%s: %v want %v", op, e, expected)
		}
		if e == nil && op != "workbench" && op != "catalog" {
			generation++
			now++
		}
		return o
	}
	for _, n := range []string{"Alpha", "Beta"} {
		call("project-create", input{Title: n}, nil)
	}
	cat := func() *catalog { return call("catalog", input{}, nil).Catalog }
	projects := cat().Projects
	a, b := projects[0].ID, projects[1].ID
	for _, env := range []string{"production", "preview"} {
		call("hosted-bind", input{Name: a, Access: &hostedAccess{Provider: "vercel", Token: "test-fixture", Scope: "team"}, Operation: env, Target: "pine"}, nil)
	}
	for _, p := range []string{a, b} {
		call("job-create", input{Name: p, Title: "Daily", Operation: "worker", Revision: 3600, Cursor: 60}, nil)
	}
	var prod, preview, one, two string
	for _, n := range cat().Resources {
		switch n.Environment {
		case "production":
			prod = n.Key
		case "preview":
			preview = n.Key
		default:
			if n.Projects[0] == projects[0].Title {
				one = n.Key
			} else {
				two = n.Key
			}
		}
	}
	if prod == "" || preview == "" || one == "" || two == "" {
		t.Fatal("identity")
	}
	share := input{Name: b, Target: prod}
	share.Space = "a"
	share.Generation = generation
	if _, e := db.manage("share", "viewer", share); e != invalid {
		t.Fatal("viewer", e)
	}
	call("share", share, nil)
	call("share", share, conflict)
	call("unshare", input{Name: a, Target: prod}, conflict)
	link := input{Name: a, Source: one, Target: prod, Operation: "production"}
	call("link", link, nil)
	call("link", input{Name: a, Source: one, Target: preview, Operation: "preview"}, conflict)
	call("link", input{Name: a, Source: prod, Target: preview, Operation: "production"}, conflict)
	link.Name = b
	link.Source = two
	call("link", link, nil)
	call("unshare", share, conflict)
	scanCount(t, db, 1, "SELECT count(*) FROM checks WHERE resource=?", prod)
	if len(cat().Edges) != 2 || len(cat().Resources) != 4 {
		t.Fatal("duplicated shared resource")
	}
	// Two projects see the same failed deployment. After recovery and detach,
	// the old version still points to the failed instance.
	var raw []byte
	id := prod[len(platformPrefix):]
	if e := db.QueryRow("SELECT snapshot FROM hosted_apps WHERE id=?", id).Scan(&raw); e != nil {
		t.Fatal(e)
	}
	var snap hosting.Snapshot
	if e := json.Unmarshal(raw, &snap); e != nil {
		t.Fatal(e)
	}
	for _, state := range []string{"ERROR", "READY"} {
		now += 301
		snap.State = state
		snap.Deployment = "instance-" + state
		raw, _ = json.Marshal(snap)
		if e := db.savePlatform("a", id, "", raw, now); e != nil {
			t.Fatal(e)
		}
	}
	call("unlink", link, nil)
	call("unshare", share, nil)
	frame := call("workbench", input{Target: b, Revision: 1, Cursor: now - 303}, nil).Board
	if len(frame.Topology.Edges) != 1 || frame.Frame[prod].Instance != "instance-ERROR" || frame.Frame[prod].State != "bad" {
		t.Fatal("wrong historical frame", frame.Frame)
	}
	if len(cat().Edges) != 1 {
		t.Fatal("current edge")
	}
	call("hosted-revoke", input{Name: a, Target: id}, nil)
	if len(cat().Edges) != 0 || len(cat().Inactive) != 1 {
		t.Fatal("orphan")
	}
}
