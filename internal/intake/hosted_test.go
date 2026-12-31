package intake

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestGatewayScope(t *testing.T) {
	db := probeStore(t)
	tx, e := db.Begin()
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback()
	const key = "@web/site/https/front.example"
	q := probe{space: "a", key: key}
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := tx.Exec(sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("INSERT INTO resources VALUES('a',?,'',NULL,?)", key, []byte("{}"))
	exec("INSERT INTO project_resources VALUES('a','shop',?)", key)
	exec("INSERT INTO hosted_apps VALUES('a','auth','shop','supabase_public','unique',?,?,700,700,'')", []byte("x"), []byte(`{"ID":"abcdefghijklmnopqrst"}`))
	const ref = "abcdefghijklmnopqrst"
	if gatewayKey(tx, q, ref, 800) != "@web/platform/auth" || gatewayKey(tx, q, ref, 1301) != "" || gatewayKey(tx, q, "wrong", 800) != "" || gatewayKey(tx, probe{space: "b", key: key}, ref, 800) != "" {
		t.Fatal("gateway scope")
	}
	exec("UPDATE hosted_apps SET issue='denied'")
	if gatewayKey(tx, q, ref, 800) != "" {
		t.Fatal("revoked")
	}
	exec("UPDATE hosted_apps SET issue=''")
	exec("DELETE FROM project_resources WHERE resource=?", key)
	if gatewayKey(tx, q, ref, 800) != "" {
		t.Fatal("unlinked")
	}
}

type platformTransport struct {
	t             *testing.T
	status, calls int
	deployments   string
	domains       string
	token         string
	beforeReply   func()
}

func (p *platformTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	p.calls++
	if p.beforeReply != nil {
		p.beforeReply()
		p.beforeReply = nil
	}
	token := p.token
	if token == "" {
		token = "test-fixture"
	}
	if r.URL.Host != "api.vercel.com" || r.Method != "GET" || r.Header.Get("Authorization") != "Bearer "+token {
		p.t.Fatal("unexpected request")
	}
	body := ""
	switch r.URL.Path {
	case "/v10/projects":
		body = `{"projects":[{"id":"pine","name":"Pine","env":["not-shared"]}]}`
	case "/v7/deployments":
		body = `{"deployments":[{"uid":"preview","state":"ERROR","target":null,"url":"preview.example","created":1700000000000},{"uid":"prod","target":"production","readyState":"READY","created":1700000000000}]}`
		if p.deployments != "" {
			body = p.deployments
		}
	case "/v9/projects/pine/domains":
		if p.domains != "" {
			body = p.domains
			break
		}
		body = `{"domains":[{"name":"pine.example","verified":true},{"name":"branch.example","verified":true,"gitBranch":"test"}]}`
	default:
		p.t.Fatal("unknown endpoint")
	}
	return &http.Response{StatusCode: p.status, Body: io.NopCloser(strings.NewReader(body))}, nil
}

func TestHostedRenew(t *testing.T) {
	db := fleetStore(t)
	db.channelKey = make([]byte, 32)
	api := &platformTransport{t: t, status: 200}
	db.hostingClient.Transport = api
	now := fleetNow
	db.now = func() time.Time { return time.Unix(now, 0) }
	call := func(op string, in input) overview {
		t.Helper()
		o, err := db.manage(op, "admin", in)
		if err != nil {
			t.Fatal(op, err)
		}
		return o
	}
	cat := func() *catalog { return call("catalog", input{Space: "a"}).Catalog }
	call("project-create", input{Space: "a", Title: "Shop"})
	c := cat()
	in := input{Space: "a", Name: c.Projects[0].ID, Target: "pine", Operation: "production", Generation: c.Generation,
		Access: &hostedAccess{Provider: "vercel", Scope: "team", Token: "test-fixture"}}
	call("hosted-bind", in)
	now += 301
	api.status = 401
	db.pollHosted(context.Background())
	c = cat()
	id := c.Hosted[0].ID
	if len(c.Events) != 1 || c.Events[0].Rule != "authorization" || c.Events[0].Phase != "open" || c.Resources[0].Latest.State != "unknown" {
		t.Fatal("missing authorization incident")
	}
	incidentID := c.Events[0].ID
	if c.Hosted[0].Issue != "denied" {
		t.Fatal("expected denied")
	}
	in = input{Space: "a", Name: in.Name, Target: id, Generation: c.Generation,
		Access: &hostedAccess{Provider: "vercel", Token: "new-fixture"}}
	before := api.calls
	for _, field := range []string{"viewer", "space", "project", "environment", "stale"} {
		bad, actor := in, "admin"
		switch field {
		case "viewer":
			actor = "viewer"
		case "space":
			bad.Space = "b"
		case "project":
			bad.Name = "wrong"
		case "environment":
			bad.Operation = "preview"
		case "stale":
			bad.Generation--
		}
		if _, err := db.manage("hosted-renew", actor, bad); err == nil || before != api.calls {
			t.Fatal("unexpected renewal", field)
		}
	}
	api.token = in.Access.Token
	if call("hosted-renew", in).Hosted.Issue != "denied" || cat().Generation != in.Generation {
		t.Fatal("rejected token changed binding")
	}
	access := func() hostedAccess {
		var sealed []byte
		if err := db.QueryRow("SELECT sealed FROM hosted_apps WHERE space='a' AND id=?", id).Scan(&sealed); err != nil {
			t.Fatal(err)
		}
		a, err := db.openAccess("a", id, sealed)
		if err != nil {
			t.Fatal(err)
		}
		return a
	}
	if access().Token != "test-fixture" {
		t.Fatal("previous token lost")
	}
	api.status = 200
	now += 301
	api.beforeReply = func() {
		if _, err := db.Exec("UPDATE members SET role='viewer' WHERE name='owner' AND space='a'"); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.manage("hosted-renew", "admin", in); err == nil || access().Token != "test-fixture" {
		t.Fatal("renewed after permission change")
	}
	if _, err := db.Exec("UPDATE members SET role='owner' WHERE name='owner' AND space='a'"); err != nil {
		t.Fatal(err)
	}
	call("hosted-renew", in)
	c = cat()
	if len(c.Events) != 1 || c.Events[0].ID != incidentID || c.Events[0].Phase != "resolved" {
		t.Fatal("authorization incident not resolved")
	}
	if len(c.Hosted) != 1 || c.Hosted[0].ID != id || c.Hosted[0].Issue != "" || c.Hosted[0].Snapshot.Env != "production" || access().Scope != "team" || access().Token != api.token {
		t.Fatal("binding or scope changed")
	}
	if len(c.Resources) != 1 || c.Resources[0].Key != platformPrefix+id || c.Generation != in.Generation+1 {
		t.Fatal("resource replaced")
	}
	scanCount(t, db, 3, "SELECT count(*) FROM samples")
	scanCount(t, db, 1, "SELECT count(*) FROM audit WHERE action='hosted-renew'")
	scanCount(t, db, 0, "SELECT count(*) FROM audit WHERE target LIKE '%fixture%'")
	now += 301
	db.pollHosted(context.Background())
	if cat().Hosted[0].Checked != now {
		t.Fatal("polling not resumed")
	}
}

func TestDeploymentFailureRuns(t *testing.T) {
	// Reproduce the two observed sequences independently. Time and IDs are synthetic.
	for _, tc := range []struct {
		env, sequence string
		incidents     int
	}{{"production", "RERRER", 2}, {"preview", "REEERR", 1}} {
		t.Run(tc.env, func(t *testing.T) {
			db := fleetStore(t)
			db.channelKey = make([]byte, 32)
			api := &platformTransport{t: t, status: 200}
			db.hostingClient.Transport = api
			now := int64(fleetNow)
			db.now = func() time.Time { return time.Unix(now, 0) }
			in := input{Space: "a", Title: "Shop"}
			call := func(op string) overview {
				t.Helper()
				out, err := db.manage(op, "admin", in)
				if err != nil {
					t.Fatal(op, err)
				}
				return out
			}
			call("project-create")
			c := call("catalog").Catalog
			in.Name = c.Projects[0].ID
			in.Access = &hostedAccess{Provider: "vercel", Scope: "team", Token: "test-fixture"}
			in.Target = "pine"
			for i, state := range tc.sequence {
				prod, preview := "READY", "READY"
				if state == 'E' {
					if tc.env == "production" {
						prod = "ERROR"
					} else {
						preview = "ERROR"
					}
				}
				api.deployments = fmt.Sprintf(`{"deployments":[{"uid":"pre-%d","state":"%s","target":null},{"uid":"prod-%d","readyState":"%s","target":"production"}]}`, i, preview, i, prod)
				if i == 0 {
					for _, env := range []string{"production", "preview"} {
						in.Generation = call("catalog").Catalog.Generation
						in.Operation = env
						call("hosted-bind")
					}
				} else {
					now += 301
					db.pollHosted(context.Background())
				}
				c = call("catalog").Catalog
				if len(c.Hosted) != 2 {
					t.Fatal("missing environment")
				}
				for _, app := range c.Hosted {
					failing := app.Snapshot.Env == tc.env && state == 'E'
					open := 0
					for _, e := range c.Events {
						if e.Key == platformPrefix+app.ID && e.Ended == 0 {
							open++
						}
					}
					if app.Checked != now || (app.Snapshot.State == "ERROR") != failing || open > 1 || (open == 1) != failing {
						t.Fatalf("step %d %s: checked %d open %d", i, app.Snapshot.Env, app.Checked, open)
					}
				}
			}
			if len(c.Events) != tc.incidents {
				t.Fatalf("got %d incidents, want %d", len(c.Events), tc.incidents)
			}
		})
	}
}

// A rate limit on one binding must not stall the other bindings in the same workspace.
func TestHostedIndependentPolling(t *testing.T) {
	db := fleetStore(t)
	db.channelKey = make([]byte, 32)
	now := int64(fleetNow)
	db.now = func() time.Time { return time.Unix(now, 0) }
	upstream := &platformTransport{t: t, status: 200}
	db.hostingClient.Transport = upstream
	in := input{Space: "a", Title: "Continuous"}
	run := func(op string) overview {
		o, err := db.manage(op, "admin", in)
		if err != nil {
			t.Fatal(op, err)
		}
		return o
	}
	run("project-create")
	in.Name = run("catalog").Catalog.Projects[0].ID
	for _, env := range []string{"production", "preview"} {
		in.Generation = run("catalog").Catalog.Generation
		in.Access = &hostedAccess{Provider: "vercel", Scope: "team", Token: "test-fixture"}
		in.Target, in.Operation = "pine", env
		run("hosted-bind")
		now++
	}
	// Only production is due. Its next attempt must wait 900 seconds.
	now = fleetNow + 300
	upstream.status = 429
	db.pollHosted(t.Context())
	upstream.status = 200
	for _, offset := range []int64{301, 601, 901, 1200, 1201} {
		now = fleetNow + offset
		db.pollHosted(t.Context())
		calls := upstream.calls
		db.pollHosted(t.Context())
		if calls != upstream.calls {
			t.Fatal("repeat poll")
		}
		apps := run("catalog").Catalog.Hosted
		if len(apps) != 2 {
			t.Fatal("binding lost")
		}
		for _, a := range apps {
			checked := int64(fleetNow)
			issue := "limited"
			if a.Snapshot.Env == "preview" {
				checked += 1 + (offset-1)/300*300
				issue = ""
			} else if offset >= 1200 {
				checked += 1200
				issue = ""
			}
			if a.Checked != checked || a.Issue != issue {
				t.Fatalf("offset %d env %s checked %d issue %s", offset, a.Snapshot.Env, a.Checked, a.Issue)
			}
		}
	}
	// Advance a full day in the store clock only. Both bindings are now due
	// on each tick, although their last successful reads were a second apart.
	for tick := 1; tick <= 288; tick++ {
		now += 300
		db.pollHosted(t.Context())
		scanCount(t, db, 2, "SELECT count(*) FROM hosted_apps WHERE space='a' AND checked=? AND attempted=? AND issue=''", now, now)
	}
	scanCount(t, db, 2*288, "SELECT count(*) FROM samples WHERE space='a' AND at>?", fleetNow+1201)
}

func TestHostedLifecycle(t *testing.T) {
	db := fleetStore(t)
	db.channelKey = make([]byte, 32)
	upstream := &platformTransport{t: t, status: 200}
	db.hostingClient.Transport = upstream
	manage := func(op string, in input) overview {
		o, e := db.manage(op, "admin", in)
		if e != nil {
			t.Fatal(op, e)
		}
		b, _ := json.Marshal(o)
		if bytes.Contains(b, []byte("test-fixture")) || bytes.Contains(b, []byte("not-shared")) {
			t.Fatal("unexpected field")
		}
		return o
	}
	in := input{Space: "a", Title: "Monitor"}
	manage("project-create", in)
	c := manage("catalog", in).Catalog
	in.Name = c.Projects[0].ID
	in.Generation = c.Generation
	in.Access = &hostedAccess{Provider: "vercel", Scope: "team", Token: "test-fixture"}
	if _, e := db.manage("hosted-list", "viewer", in); e == nil || upstream.calls != 0 {
		t.Fatal("viewer")
	}
	if len(manage("hosted-list", in).Hosted.Choices) != 2 {
		t.Fatal("missing environments")
	}
	in.Target = "pine"
	in.Operation = "preview"
	snap := manage("hosted-preview", in).Hosted.Snapshot
	if snap.State != "ERROR" || len(snap.Domains) != 1 || snap.Domains[0] != "preview.example" {
		t.Fatal("preview")
	}
	scanCount(t, db, 0, "SELECT count(*) FROM hosted_apps")
	in.Operation = "production"
	manage("hosted-bind", in)
	if _, e := db.manage("hosted-bind", "admin", in); e != conflict {
		t.Fatal("stale")
	}
	c = manage("catalog", in).Catalog
	if len(c.Hosted) != 1 || c.Hosted[0].Snapshot.Deployment != "prod" || len(c.Hosted[0].Snapshot.Domains) != 1 {
		t.Fatal("production")
	}
	var b []byte
	if e := db.QueryRow("SELECT sealed FROM hosted_apps").Scan(&b); e != nil || bytes.Contains(b, []byte("test-fixture")) {
		t.Fatal("storage")
	}
	if _, e := db.openAccess("b", c.Hosted[0].ID, b); e == nil {
		t.Fatal("associated data")
	}
	scanCount(t, db, 0, "SELECT count(*) FROM audit WHERE target LIKE '%test-fixture%'")
	other := input{Space: "b", Target: c.Hosted[0].ID, Name: in.Name}
	if len(manage("catalog", other).Catalog.Hosted) != 0 {
		t.Fatal("leak")
	}
	if _, e := db.manage("hosted-revoke", "admin", other); e != conflict {
		t.Fatal("cross space")
	}
	now := int64(fleetNow)
	db.now = func() time.Time { return time.Unix(now, 0) }
	for _, s := range []struct {
		code  int
		issue string
	}{{429, "limited"}, {200, ""}, {401, "denied"}} {
		if s.code == 200 {
			calls := upstream.calls
			now += 899
			db.pollHosted(context.Background())
			if upstream.calls != calls {
				t.Fatal("retried during rate limit cooldown")
			}
			now++
		} else {
			now += 301
		}
		upstream.status = s.code
		db.pollHosted(context.Background())
		a := manage("catalog", in).Catalog.Hosted[0]
		if a.Issue != s.issue || a.Snapshot.Deployment != "prod" || ((a.Checked == now) != (s.code == 200)) {
			t.Fatal("refresh", s)
		}
	}
	calls := upstream.calls
	now += 601
	db.pollHosted(context.Background())
	other.Space = "a"
	manage("hosted-revoke", other)
	now += 601
	db.pollHosted(context.Background())
	if upstream.calls != calls {
		t.Fatal("unexpected poll")
	}
	scanCount(t, db, 0, "SELECT count(*) FROM hosted_apps")
}
