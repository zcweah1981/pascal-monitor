package agent

import (
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

func TestMetrics(t *testing.T) {
	first := "cpu 10 10 10 60 10 0 0 0 5 2\ncpu0 123"
	second := "cpu 20 20 20 110 20 5 5 0 12 3"
	cpu, err := cpuPercent(first, second)
	if err != nil || cpu != 40 {
		t.Fatal(cpu, err)
	}
	for _, bad := range []string{"", "cpu 1 2", "cpu0 20 20 20 110 20 5 5 0", "cpu 20 20 20 60 x 0 0 0", first, "cpu 0 0 0 0 0 0 0 0"} {
		if _, err := cpuPercent(first, bad); err == nil {
			t.Fatal("accepted invalid cpu")
		}
	}
	m, err := memory("MemTotal: 100 kB\nMemFree: 5 kB\nMemAvailable: 35 kB\n")
	if err != nil || m.TotalBytes != 102400 || m.AvailableBytes != 35840 {
		t.Fatal(m, err)
	}
	for _, bad := range []string{"MemTotal: 100 kB", "MemTotal: 1 kB\nMemAvailable: 2 kB", "MemTotal: 3 MB\nMemAvailable: 1 kB"} {
		if _, err := memory(bad); err == nil {
			t.Fatal("accepted invalid memory")
		}
	}
}

const containers = `[
 {"Id":"a1","Names":["/edge"],"State":"running","NetworkSettings":{"Networks":{"webnet":{"IPAddress":"secret-ip"}}}},
 {"Id":"b2","Names":["/docs-web-1"],"State":"running","Labels":{"com.docker.compose.project":"docs","com.docker.compose.service":"web","com.docker.compose.container-number":"1","com.docker.compose.oneoff":"False","other":"secret-label"},"Command":"secret-command","Env":["secret-env"],"NetworkSettings":{"Networks":{"webnet":{}}}},
 {"Id":"c3","Names":["/migrate"],"State":"exited","Labels":{"com.docker.compose.oneoff":"True","com.docker.compose.service":"job","com.docker.compose.project":"docs"}}
]`

func TestDiscovery(t *testing.T) {
	cfg := Config{Host: "lab-01", Socket: "/run/list.sock", Format: "caddy", Proxy: "edge", Network: "webnet", File: "/test/Caddyfile"}
	read := func(string) ([]byte, error) { return []byte(containers), nil }
	routes := func(string) ([]byte, error) {
		return []byte("docs.example {\n reverse_proxy web:8080\n} # secret-comment"), nil
	}
	s, issues := discover(cfg, read, routes)
	if len(issues) > 0 || s.Docker != "ok" || s.Proxy != "ok" || len(s.Services) != 3 || !s.Services[2].OneOff || len(s.Routes) != 1 {
		t.Fatal(s, issues)
	}
	data, _ := json.Marshal(s)
	if strings.Contains(string(data), "secret") {
		t.Fatal("unexpected private data")
	}
	roundtrip, err := discovery.Decode(strings.NewReader(string(data)))
	if err != nil {
		t.Fatal(err)
	}
	p, err := discovery.Classify(roundtrip)
	if err != nil || len(p.Edges) != 3 || len(p.Candidates) != 6 {
		t.Fatal(p, err)
	}
	for _, c := range p.Candidates {
		if c.Kind == "site" && (!c.Recommended || strings.Join(c.Projects, ",") != "docs") {
			t.Fatal(c)
		}
	}
	denied := func(string) ([]byte, error) { return nil, os.ErrPermission }
	failed := func(string) ([]byte, error) { return nil, errors.New("secret") }
	for _, test := range []struct {
		docker, proxy reader
		d, p          string
	}{
		{denied, routes, "denied", "ok"}, {read, denied, "ok", "denied"}, {failed, failed, "unchecked", "unchecked"}, {read, routes, "ok", "ok"},
	} {
		s, issues := discover(cfg, test.docker, test.proxy)
		if s.Docker != test.d || s.Proxy != test.p || strings.Contains(strings.Join(issues, " "), "secret") {
			t.Fatal(s, issues)
		}
		if (s.Docker != "ok" && len(s.Services) != 0) || (s.Proxy != "ok" && len(s.Routes) != 0) {
			t.Fatal("stale data")
		}
		if _, err := discovery.Classify(s); err != nil {
			t.Fatal(err)
		}
	}
	never := func(string) ([]byte, error) { t.Fatal("read disabled module"); return nil, nil }
	s, issues = discover(Config{Host: "lab"}, never, never)
	if len(issues) > 0 || s.Proxy != "unchecked" || s.Docker != "unchecked" || time.Since(s.CollectedAt) > time.Minute {
		t.Fatal(s, issues)
	}
}

func TestProxyScope(t *testing.T) {
	for _, test := range []struct {
		format, input string
		ok            bool
	}{
		{"caddy", "https://docs.example {\n reverse_proxy http://web:80\n}", true},
		{"nginx", "server { listen 443 ssl; server_name docs.example; location / { proxy_pass http://web:80; } }", true},
		{"nginx", "server { listen 80; server_name docs.example; location / { proxy_pass http://web:80; } }", false},
		{"nginx", "server { listen 443 ssl; server_name docs.example; location /private { proxy_pass http://web:80; } }", false},
		{"caddy", "docs.example {\n reverse_proxy web:8080 other:8080\n}", false},
		{"caddy", "docs.example {\n reverse_proxy web:65536\n}", false},
		{"caddy", "docs.example {\n reverse_proxy user:secret@web:80\n}", false},
		{"caddy", "import secret\n", false},
		{"nginx", "include secret;", false},
	} {
		cfg := Config{Format: test.format, Proxy: "edge", Network: "webnet"}
		rows, err := parseRoutes(cfg, []byte(test.input))
		if (err == nil) != test.ok {
			t.Fatalf("%s got %v %v", test.format, rows, err)
		}
		if test.ok && (len(rows) != 1 || rows[0].Domain != "docs.example" || rows[0].Upstream != "web" || rows[0].Certificate) {
			t.Fatal(rows)
		}
	}
}

func TestComposeIdentity(t *testing.T) {
	body := strings.Replace(containers, `"other":"secret-label"`, `"pascal.monitor.environment":"test","pascal.monitor.kind":"database"`, 1)
	cfg := Config{Host: "lab", Socket: "test"}
	for _, id := range []string{"old-id", "new-id"} {
		s, issues := discover(cfg, func(string) ([]byte, error) {
			return []byte(strings.Replace(body, "b2", id, 1)), nil
		}, nil)
		p, err := discovery.Classify(s)
		if err != nil || len(issues) != 0 {
			t.Fatal(err, issues)
		}
		found := false
		for _, c := range p.Candidates {
			if c.Key == "lab/compose/docs/web/1" && c.Instance == id && c.Kind == "database" && !c.Recommended && c.Excluded == "test" {
				found = true
			}
		}
		if !found {
			t.Fatal(p)
		}
	}
}
