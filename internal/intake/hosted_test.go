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

type platformTransport struct {
	t             *testing.T
	status, calls int
	deployments   string
}

func (p *platformTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	p.calls++
	if r.URL.Host != "api.vercel.com" || r.Method != "GET" || r.Header.Get("Authorization") != "Bearer test-fixture" {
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
		body = `{"domains":[{"name":"pine.example","verified":true},{"name":"branch.example","verified":true,"gitBranch":"test"}]}`
	default:
		p.t.Fatal("unknown endpoint")
	}
	return &http.Response{StatusCode: p.status, Body: io.NopCloser(strings.NewReader(body))}, nil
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
