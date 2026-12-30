package intake

import (
	"github.com/zcweah1981/pascal-monitor/internal/discovery"
	"slices"
	"testing"
	"time"
)

func TestSharedPublic(t *testing.T) {
	for _, first := range []bool{true, false} {
		db := fleetStore(t)
		token, s := scanDevice(t, db, "a", "east")
		s.Routes = []discovery.Route{{Domain: "shop.example", Proxy: "edge", Bindings: []discovery.Binding{{Upstream: "web"}}, Certificate: true}}
		in := input{Space: "a", Title: "Web", Target: "https://shop.example"}
		if _, e := db.manage("project-create", "admin", in); e != nil {
			t.Fatal(e)
		}
		if e := db.QueryRow("SELECT id FROM projects WHERE space='a'").Scan(&in.Name); e != nil {
			t.Fatal(e)
		}
		if first {
			confirmScan(t, db, scanDraft(t, db, token, s, 1))
		}
		in.Generation = 1
		if first {
			in.Generation++
		}
		o, e := db.manage("web-preview", "admin", in)
		if e != nil {
			t.Fatal(e)
		}
		in.PreviewID = o.Plan.ID
		if _, e = db.manage("web-confirm", "admin", in); e != nil {
			t.Fatal(e)
		}
		if !first {
			confirmScan(t, db, scanDraft(t, db, token, s, 2))
		}
		scanCount(t, db, 3, "SELECT count(*) FROM checks WHERE kind IN ('http','dns','tls')")
		scanCount(t, db, 6, "SELECT count(*) FROM project_resources p JOIN checks c ON p.space=c.space AND p.resource=c.resource WHERE c.kind IN ('http','dns','tls')")
	}
}
func TestWebEntry(t *testing.T) {
	db := fleetStore(t)
	call := func(op string, in input) overview {
		o, e := db.manage(op, "admin", in)
		if e != nil {
			t.Fatal(op, e)
		}
		return o
	}
	project := input{Space: "a", Title: "官网"}
	if _, err := db.manage("project-create", "viewer", project); err == nil {
		t.Fatal("viewer")
	}
	call("project-create", project)
	c := call("catalog", project).Catalog
	in := input{Space: "a", Name: c.Projects[0].ID, Generation: c.Generation, Target: "https://WWW.shop.example/ready"}
	for _, s := range []string{"http://127.0.0.1", "https://a.local", "https://10.0.0.1/", "https://a.example:88", "https://user@a.example", "https://a.example/?token", "file:///root", "https://a.example//other"} {
		if _, _, err := website(s); err == nil {
			t.Fatal(s)
		}
	}
	p := call("web-preview", in).Plan
	ticket := input{Space: "a", PreviewID: p.ID}
	call("web-cancel", ticket)
	if _, err := db.manage("web-confirm", "admin", ticket); err == nil {
		t.Fatal("cancelled")
	}
	scanCount(t, db, 0, "SELECT count(*) FROM checks")
	ticket.PreviewID = call("web-preview", in).Plan.ID
	if _, err := db.manage("web-confirm", "viewer", ticket); err == nil {
		t.Fatal("viewer")
	}
	if _, err := db.manage("web-confirm", "admin", input{Space: "b", PreviewID: ticket.PreviewID}); err == nil {
		t.Fatal("space")
	}
	call("web-confirm", ticket)
	call("web-confirm", ticket)
	c = call("catalog", project).Catalog
	if len(c.Resources) != 3 || len(c.Edges) != 3 {
		t.Fatal(c)
	}
	for _, r := range c.Resources {
		if r.Latest != nil || r.Host != "" || len(r.Checks) != 1 {
			t.Fatal(r)
		}
		call("resource", input{Space: "a", Target: r.Key})
	}
	in.Generation = c.Generation
	ticket.PreviewID = call("web-preview", in).Plan.ID
	call("web-confirm", ticket)
	scanCount(t, db, 0, "SELECT count(*) FROM devices")
	stale := call("catalog", project).Catalog
	in.Generation = stale.Generation
	ticket.PreviewID = call("web-preview", in).Plan.ID
	life := input{Space: "a", Target: stale.Resources[0].Key, Generation: stale.Generation, Operation: "archive"}
	life.Digest = call("lifecycle-preview", life).Impact.Digest
	call("lifecycle-confirm", life)
	if _, err := db.manage("web-confirm", "admin", ticket); err != conflict {
		t.Fatal("stale", err)
	}
	scanCount(t, db, 2, "SELECT count(*) FROM checks")
	in.Generation++
	restore := call("web-preview", in).Plan
	if !slices.ContainsFunc(restore.Rows, func(row importRow) bool { return row.Reactivate }) {
		t.Fatal("not marked for reactivation")
	}
	ticket.PreviewID = restore.ID
	call("web-confirm", ticket)
	scanCount(t, db, 3, "SELECT count(*) FROM checks")
	if _, err := db.Exec("INSERT INTO resources VALUES('a','bad','device',NULL,'{}')"); err == nil {
		t.Fatal("unbound device")
	}
	if _, err := db.Exec("INSERT INTO resources VALUES('a','bad','device',1,'{}')"); err == nil {
		t.Fatal("fake scan")
	}
	c = call("catalog", project).Catalog
	rule := input{Space: "a", Generation: c.Generation, Assertion: &httpAssertion{Status: 200, Contains: "healthy"}}
	for _, r := range c.Resources {
		rule.Target = r.Key
		if r.Protocol == "" {
			if _, err := db.manage("assertion", "admin", rule); err != conflict {
				t.Fatal("non-site", err)
			}
		} else {
			in.Target = r.Key
		}
	}
	rule.Target = in.Target
	if _, err := db.manage("assertion", "viewer", rule); err == nil {
		t.Fatal("viewer write")
	}
	other := rule
	other.Space = "b"
	other.Generation = 0
	if _, err := db.manage("assertion", "admin", other); err != conflict {
		t.Fatal("cross-space", err)
	}
	for _, bad := range []httpAssertion{{Status: 302}, {Status: 600}, {Contains: "\n"}, {Contains: " "}} {
		invalid := rule
		invalid.Assertion = &bad
		if _, err := db.manage("assertion", "admin", invalid); err != badBody {
			t.Fatal("invalid", err)
		}
	}
	call("assertion", rule)
	if _, err := db.manage("assertion", "admin", rule); err != conflict {
		t.Fatal("stale", err)
	}
	c = call("catalog", project).Catalog
	if !slices.ContainsFunc(c.Resources, func(r *resource) bool {
		return r.Key == rule.Target && r.Assertion != nil && *r.Assertion == *rule.Assertion && r.Latest == nil
	}) {
		t.Fatal("assertion missing")
	}
	scanCount(t, db, 0, "SELECT count(*) FROM audit WHERE target LIKE '%healthy%'")
	rule.Generation = c.Generation
	rule.Assertion = &httpAssertion{}
	call("assertion", rule)
	scanCount(t, db, 0, "SELECT count(*) FROM http_assertions")
}

func TestDelayedWebReading(t *testing.T) {
	db := fleetStore(t)
	in := input{Space: "a", Title: "Start", Target: "https://shop.example"}
	call := func(op string) overview {
		o, e := db.manage(op, "admin", in)
		if e != nil {
			t.Fatal(op, e)
		}
		return o
	}
	call("project-create")
	c := call("catalog").Catalog
	in.Name, in.Generation = c.Projects[0].ID, c.Generation
	in.PreviewID = call("web-preview").Plan.ID
	call("web-confirm")
	if _, err := db.Exec("UPDATE checks SET seconds=60 WHERE kind='http'"); err != nil {
		t.Fatal(err)
	}
	for _, age := range []int64{0, 75, 76} {
		db.now = func() time.Time { return time.Unix(fleetNow+age, 0) }
		current := call("catalog").Catalog
		for _, n := range current.Resources {
			if n.Kind == "site" && (n.Latest != nil || n.FirstPending != (age <= 75) || blindKeys(current)[n.Key] != (age > 75)) {
				t.Fatalf("first check at %d: %+v", age, n)
			}
		}
	}
	_, err := db.Exec(`INSERT INTO samples(space,resource,at,received,payload) SELECT space,resource,?,?,? FROM checks WHERE kind='http'`, fleetNow, fleetNow, `{"State":"ok","At":1900000000,"Code":200}`)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		age         int64
		state, text string
	}{{75, "ok", ""}, {76, "unknown", "检查延迟 · 上次正常，等待最新结果"}, {121, "unknown", "采样过期"}} {
		db.now = func() time.Time { return time.Unix(fleetNow+tc.age, 0) }
		var latest *point
		for _, r := range call("catalog").Catalog.Resources {
			if r.Latest != nil {
				latest = r.Latest
			}
		}
		if latest == nil || latest.State != tc.state || latest.Text != tc.text {
			t.Fatalf("%d: %+v", tc.age, latest)
		}
	}
	scanCount(t, db, 1, "select count(*) from samples")
	scanCount(t, db, 0, "select count(*) from incidents")
}

func TestSinglePublicCheck(t *testing.T) {
	for kind, check := range map[string]string{"domain": "dns", "certificate": "tls"} {
		t.Run(kind, func(t *testing.T) {
			db := fleetStore(t)
			in := input{Space: "a", Title: "官网", Target: "https://shop.example/", Operation: kind}
			for _, invalid := range []input{
				{Space: "a", Title: "官网", Target: "https://shop.example/path", Operation: kind},
				{Space: "a", Title: "官网", Target: "https://shop.example/", Operation: "other"},
			} {
				if _, err := db.manage("web-preview", "admin", invalid); err == nil {
					t.Fatal("accepted invalid selection")
				}
			}
			o, err := db.manage("web-preview", "admin", in)
			if err != nil || len(o.Plan.Web) != 1 || o.Plan.Web[0].Kind != kind {
				t.Fatal("preview", err)
			}
			scanCount(t, db, 0, "SELECT count(*) FROM checks")
			ticket := input{Space: "a", PreviewID: o.Plan.ID}
			for range 2 {
				if _, err = db.manage("web-confirm", "admin", ticket); err != nil {
					t.Fatal(err)
				}
			}
			scanCount(t, db, 1, "SELECT count(*) FROM checks")
			scanCount(t, db, 1, "SELECT count(*) FROM checks WHERE kind='"+check+"'")
		})
	}
}

func TestStandaloneWeb(t *testing.T) {
	db := fleetStore(t)
	in := input{Space: "a", Standalone: true, Sites: []webSelection{{Target: "https://shop.example"}}}
	o, err := db.manage("catalog", "admin", in)
	if err != nil {
		t.Fatal(err)
	}
	in.Generation = o.Catalog.Generation
	o, err = db.manage("web-preview", "admin", in)
	if err != nil {
		t.Fatal(err)
	}
	scanCount(t, db, 0, "SELECT count(*) FROM checks")
	if _, err = db.manage("web-confirm", "admin", input{Space: "a", PreviewID: o.Plan.ID}); err != nil {
		t.Fatal(err)
	}
	scanCount(t, db, 0, "SELECT count(*) FROM projects")
	scanCount(t, db, 3, "SELECT count(*) FROM resources")
}
