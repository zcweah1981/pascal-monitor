package hosting

import (
	"context"
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"
)

type transport func(*http.Request) (*http.Response, error)

func (f transport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestVercelTimeoutIsNotRevocation(t *testing.T) {
	c := Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Query().Get("teamId") != "team" {
			t.Fatal("missing scope")
		}
		return nil, context.DeadlineExceeded
	})}
	_, err := c.Open(t.Context(), Access{"vercel", "team", "fixture-only"}).List()
	if err != Timeout {
		t.Fatalf("unexpected issue %v", err)
	}
}

func TestCloudflarePartialAccess(t *testing.T) {
	c := Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		if r.Method != http.MethodGet || r.URL.Host != "api.cloudflare.com" {
			t.Fatal("unexpected request")
		}
		status, body := 403, `{"success":false,"errors":[{"code":10000}]}`
		switch r.URL.Path {
		case "/client/v4/accounts/team/pages/projects":
		case "/client/v4/accounts/team/workers/scripts":
			status, body = 200, `{"success":true,"result":[]}`
		case "/client/v4/accounts/team/workers/scripts/previous/deployments":
			status, body = 200, `{"success":true,"result":{"deployments":[{"id":"example"}]}}`
		case "/client/v4/accounts/team/workers/domains":
		default:
			t.Fatalf("unexpected path %s", r.URL.Path)
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	pages := c.Open(context.Background(), Access{"pages", "team", "fixture-only"})
	if rows, err := pages.List(); err != Denied || len(rows) != 0 {
		t.Fatalf("pages denial: %v, %v", rows, err)
	}
	workers := c.Open(context.Background(), Access{"workers", "team", "fixture-only"})
	if rows, err := workers.List(); err != nil || len(rows) != 0 {
		t.Fatalf("empty workers list: %v, %v", rows, err)
	}
	// A prior binding may retain deployment access but lose domain access.
	if _, err := workers.Snapshot(Choice{ID: "previous", Env: "production"}); err != Denied {
		t.Fatalf("partial worker read: %v", err)
	}
}

func TestHostingProviders(t *testing.T) {
	for _, test := range []struct{ platform, env, state, domain string }{
		{"railway", "east", "SUCCESS", "app.example"},
		{"workers", "production", "ACTIVE", "api.example"},
		{"pages", "production", "failure", "www.example"},
		{"pages", "preview", "success", "preview.example"},
		{"dns", "dns", "DNS", "www.example"},
	} {
		t.Run(test.platform+test.env, func(t *testing.T) {
			c := Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
				if r.URL.Scheme != "https" || r.Header.Get("Authorization") != "Bearer fixture-only" {
					t.Fatal("bad request")
				}
				var b string
				if test.platform == "railway" {
					if r.Method != "POST" || r.URL.Host != "backboard.railway.com" {
						t.Fatal("wrong target")
					}
					q, _ := io.ReadAll(r.Body)
					if strings.Contains(string(q), "mutation") {
						t.Fatal("write request")
					}
					if strings.Contains(string(q), "latestDeployment") {
						b = `{"data":{"serviceInstance":{"latestDeployment":{"id":"abc","status":"SUCCESS"}},"domains":{"customDomains":[{"domain":"app.example"}]}}}`
					} else {
						b = `{"data":{"projects":{"edges":[{"node":{"id":"team","name":"shop","services":{"edges":[{"node":{"id":"api","name":"api"}}]},"environments":{"edges":[{"node":{"id":"east","name":"east"}}]}}}]}}}`
					}
				} else {
					if r.Method != "GET" || r.URL.Host != "api.cloudflare.com" {
						t.Fatal("unexpected request")
					}
					switch strings.TrimPrefix(r.URL.Path, "/client/v4/") {
					case "accounts/team/workers/scripts":
						b = `[{"id":"edge"}]`
					case "accounts/team/workers/scripts/edge/deployments":
						b = `{"deployments":[{"id":"latest"},{"id":"old"}]}`
					case "accounts/team/workers/domains":
						b = `[{"service":"edge","environment":"production","hostname":"api.example"},{"service":"other","environment":"production","hostname":"other.example"}]`
					case "accounts/team/pages/projects":
						b = `[{"id":"pr","name":"web"}]`
					case "accounts/team/pages/projects/web":
						b = `{"id":"pr","domains":["www.example"]}`
					case "accounts/team/pages/projects/web/deployments":
						if r.URL.Query().Get("env") == "preview" {
							b = `[{"environment":"preview","id":"new","url":"https://preview.example","latest_stage":{"status":"success"}}]`
						} else {
							b = `[{"environment":"production","id":"failed","latest_stage":{"status":"failure"}}]`
						}
					case "zones/team":
						b = `{"id":"team","name":"example.com"}`
					case "zones/team/dns_records":
						b = `[{"type":"A","name":"www.example"},{"type":"TXT","name":"secret.example"}]`
					default:
						t.Fatal("unrecognized read")
					}
					b = `{"success":true,"result":` + b + "}"
				}
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(b))}, nil
			})}
			p := c.Open(context.Background(), Access{test.platform, "team", "fixture-only"})
			opts, e := p.List()
			if e != nil {
				t.Fatal(e)
			}
			i := slices.IndexFunc(opts, func(v Choice) bool { return v.Env == test.env })
			if i < 0 {
				t.Fatal("not selectable")
			}
			s, e := p.Snapshot(opts[i])
			if e != nil || s.State != test.state || !slices.Equal(s.Domains, []string{test.domain}) {
				t.Fatal(s, e)
			}
		})
	}
}

func TestRailwayProjectToken(t *testing.T) {
	response := ""
	client := Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		if r.Header.Get("Project-Access-Token") != "test-only" || r.Header.Get("Authorization") != "" || r.URL.Host != "backboard.railway.com" {
			t.Fatal("wrong scope")
		}
		q, _ := io.ReadAll(r.Body)
		if strings.Contains(string(q), "mutation") {
			t.Fatal("mutation")
		}
		body := response
		if body == "" {
			switch {
			case strings.Contains(string(q), "projectToken"):
				body = `{"data":{"projectToken":{"projectId":"lab","environmentId":"preview"}}}`
			case strings.Contains(string(q), "latestDeployment"):
				body = `{"data":{"serviceInstance":{"latestDeployment":{"status":"SUCCESS","id":"dep"}}}}`
			default:
				body = `{"data":{"project":{"id":"lab","name":"A","services":{"edges":[{"node":{"id":"svc","name":"api"}}]}},"environment":{"id":"preview","name":"preview"}}}`
			}
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	a := client.Open(t.Context(), Access{"railway", "project:lab", "test-only"})
	choices, e := a.List()
	if e != nil || len(choices) != 1 || choices[0].Env != "preview" || choices[0].Project != "lab" {
		t.Fatal("scoped choices", e)
	}
	c := choices[0]
	if snap, e := a.Snapshot(c); e != nil || snap.State != "SUCCESS" {
		t.Fatal("deployment", e)
	}
	c.Env = "production"
	if _, e := a.Snapshot(c); e != Denied {
		t.Fatal("cross-environment", e)
	}
	for msg, want := range map[string]error{"Project Token not found": Denied, "Temporary failure": Unavailable} {
		response = `{"errors":[{"message":"` + msg + `","extensions":{"code":"INTERNAL_SERVER_ERROR"}}]}`
		if _, e := a.Snapshot(choices[0]); e != want {
			t.Fatal(msg, e)
		}
	}
}
