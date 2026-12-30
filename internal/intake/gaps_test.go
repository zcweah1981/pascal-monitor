package intake

import (
	"context"
	"strings"
	"testing"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

func TestProbeLookupBounded(t *testing.T) {
	db := fleetStore(t)
	if db.postgres {
		return
	}
	rows, err := db.Query("EXPLAIN QUERY PLAN "+dueProbeSQL, fleetNow, fleetNow)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	found := false
	for rows.Next() {
		var a, b, c int
		var plan string
		if err = rows.Scan(&a, &b, &c, &plan); err != nil {
			t.Fatal(err)
		}
		if strings.Contains(plan, "SEARCH s ") && strings.Contains(plan, "resource=? AND at>") {
			found = true
		}
		if strings.Contains(plan, "sample_space_age") {
			t.Fatal(plan)
		}
	}
	if !found || rows.Err() != nil {
		t.Fatal("missing indexed per-resource time range", rows.Err())
	}
}

func TestGapDeliveryAndDeviceRead(t *testing.T) {
	db := fleetStore(t)
	ctx := context.Background()
	execute := func(q string, args ...any) {
		t.Helper()
		if _, e := db.Exec(q, args...); e != nil {
			t.Fatal(e)
		}
	}
	execute("INSERT INTO subscriptions VALUES('a','relay'),('b','relay')")
	execute("INSERT INTO sessions VALUES(?,'owner',?)", digest("other"), fleetNow+600)
	notify := input{Space: "a", Target: "on"}
	if _, err := db.manage("gap-notify", "viewer", notify); err != invalid {
		t.Fatal(err)
	}
	if _, err := db.manage("gap-notify", "admin", notify); err != nil {
		t.Fatal(err)
	}
	scan := func() {
		t.Helper()
		if err := db.scanGaps(ctx); err != nil {
			t.Fatal(err)
		}
	}
	daily := func(session string, n int) int64 {
		t.Helper()
		o, e := db.manage("catalog", session, input{Space: "a", Operation: "daily"})
		if e != nil {
			t.Fatal(e)
		}
		if len(o.Catalog.Brief.Unread) != n {
			t.Fatal(o.Catalog.Brief.Unread)
		}
		return o.Catalog.Brief.GapRevision
	}
	insert := func(k string) {
		k = "@web/" + k
		execute("INSERT INTO resources VALUES('a',?,'',NULL,?)", k, []byte(`{"key":"`+k+`","kind":"domain","name":"test.example"}`))
	}
	insert("base")
	scan()
	daily("admin", 0)
	insert("one")
	insert("two")
	scan()
	daily("admin", 0)
	scan()
	scan()
	rev := daily("admin", 2)
	scanCount(t, db, 1, "SELECT count(*) FROM deliveries WHERE space='a'")
	scanCount(t, db, 0, "SELECT count(*) FROM deliveries WHERE space='b'")
	if _, e := db.manage("gap-read", "admin", input{Space: "a", Revision: rev + 1}); e != invalid {
		t.Fatal(e)
	}
	if _, e := db.manage("gap-read", "viewer", input{Space: "b", Revision: rev}); e != invalid {
		t.Fatal(e)
	}
	read := func() {
		if _, e := db.manage("gap-read", "admin", input{Space: "a", Revision: rev}); e != nil {
			t.Fatal(e)
		}
	}
	read()
	daily("other", 0)
	daily("viewer", 2)
	execute("DELETE FROM resources WHERE space='a' AND key='@web/one'")
	scan()
	insert("one")
	scan()
	scan()
	read()
	daily("other", 1)
	scanCount(t, db, 2, "SELECT count(*) FROM deliveries WHERE space='a'")
}

func TestGapCoverage(t *testing.T) {
	n := func(key, kind string) *resource {
		return &resource{Candidate: discovery.Candidate{Kind: kind, Key: key, Name: "a.example", Projects: []string{"A"}}}
	}
	a, b, c, d := n("alias", "site"), n("site", "site"), n("task", "container"), n("tool", "container")
	b.Checks = []check{{Kind: "http"}}
	b.Latest = &point{At: 1, State: "bad"}
	c.Checks = []check{{Kind: "container"}}
	c.Latest = &point{State: "unknown", Text: "按需任务"}
	d.Projects = nil
	cat := &catalog{Resources: []*resource{a, b, c, d}}
	if g := blindKeys(cat); len(g) != 0 {
		t.Fatal(g)
	}
	b.Latest = nil
	if g := blindKeys(cat); len(g) != 2 || !g["alias"] || !g["site"] {
		t.Fatal(g)
	}
	b.Latest = &point{At: 1, State: "ok"}
	a.Projects = []string{"A", "B"}
	if !blindKeys(cat)["alias"] {
		t.Fatal("one project cannot cover both")
	}
	a.Projects = []string{"A"}
	b.Protocol = "http"
	if g := blindKeys(cat); len(g) != 1 || !g["alias"] {
		t.Fatal(g)
	}
}

func TestContainerProbeScope(t *testing.T) {
	db := fleetStore(t)
	exec := func(q string, args ...any) {
		t.Helper()
		if _, e := db.Exec(q, args...); e != nil {
			t.Fatal(e)
		}
	}
	exec("INSERT INTO devices VALUES('a','lab',NULL,1,1); INSERT INTO scans VALUES('a','lab',1,123,1,'{}','{}')")
	exec("INSERT INTO resources VALUES('a','web','lab',1,?)", []byte(`{"kind":"container","name":"app","key":"web"}`))
	exec("INSERT INTO projects VALUES('a','x','X'),('a','y','Y')")
	exec("INSERT INTO project_resources VALUES('a','x','web'),('a','y','web')")
	in := input{Title: "probe", Space: "a", Operation: "health_http", Target: "web", Revision: 90, Cursor: 500}
	attempt := func(session string, want error) {
		t.Helper()
		o, e := db.manage("job-create", session, in)
		if e != want || e == nil && len(o.Code) != 64 {
			t.Fatalf("create: %v want %v", e, want)
		}
	}
	attempt("admin", invalid)
	exec("INSERT INTO checks(space,resource,kind,seconds,since) VALUES('a','web','container',30,?)", fleetNow)
	attempt("viewer", invalid)
	in.Space = "b"
	attempt("admin", invalid)
	in.Space = "a"
	in.Operation = "worker"
	attempt("admin", badBody)
	in.Operation = "health_http"
	attempt("admin", nil)
	in.Generation++
	attempt("admin", conflict)
	in.Operation = "health_tcp"
	attempt("admin", nil)
	in.Generation++
	in.Operation = "health_udp"
	attempt("admin", badBody)
	in.Cursor = 1
	attempt("admin", nil)
	scanCount(t, db, 3, "SELECT count(*) FROM dependencies WHERE source='web'")
	scanCount(t, db, 6, "SELECT count(*) FROM project_resources WHERE resource<>'web'")
	exec("INSERT INTO samples VALUES('a','web',?,?,?)", fleetNow, fleetNow, []byte(`{"At":1,"CPU":12.3,"State":"ok"}`))
	for _, op := range []string{"catalog", "resource"} {
		o, err := db.manage(op, "viewer", input{Space: "a", Target: "web", Operation: "detail"})
		if err != nil || o.Asset == nil || len(o.History) != 1 {
			t.Fatal(op, err)
		}
		o, err = db.manage(op, "admin", input{Space: "b", Target: "web", Operation: "detail"})
		if o.Asset != nil || len(o.History) > 0 || err != nil && err != conflict {
			t.Fatal("other space", op, err)
		}
	}
	tx, e := db.Begin()
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback()
	catalog, e := readCatalog(tx, "a")
	if e != nil {
		t.Fatal(e)
	}
	catalog.Brief = new(dailyBrief)
	v := 0.0
	for _, n := range catalog.Resources {
		if n.Key == "web" {
			n.Latest = &point{CPU: &v}
		}
	}
	if e = readSparks(tx, "a", catalog, fleetNow); e != nil || len(catalog.Brief.Trends["web"]) != 1 {
		t.Fatal("shared spark", e)
	}
	// The project row and its spark must describe the same successful URL.
	fast, slow := 125, 815
	for _, n := range catalog.Resources {
		if n.Key != "web" {
			continue
		}
		n.Kind = "site"
		n.Latest = &point{State: "ok", MS: &slow}
		other := *n
		other.Key = "fast"
		other.Latest = &point{State: "ok", MS: &fast}
		catalog.Resources = append([]*resource{&other}, catalog.Resources...)
		break
	}
	if e = readSparks(tx, "a", catalog, fleetNow); e != nil || len(catalog.Brief.Trends["web"]) != 1 {
		t.Fatal("slowest site missing", e)
	}
}
