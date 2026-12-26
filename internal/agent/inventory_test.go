package agent

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func TestInventoryScope(t *testing.T) {
	never := func(string) ([]byte, error) { t.Fatal("unexpected source read"); return nil, invalid }
	missing := func(string) (os.FileInfo, error) { return nil, os.ErrNotExist }
	r, err := inventory("host", "host", never, never, missing)
	if err != nil || r.Snapshot.Docker != "unchecked" || r.Snapshot.Proxy != "unchecked" {
		t.Fatal("host scope")
	}
	denied := func(string) ([]byte, error) { return nil, os.ErrPermission }
	r, err = inventory("host", "docker", denied, never, missing)
	if err != nil || r.Snapshot.Docker != "denied" || r.Snapshot.Proxy != "unchecked" {
		t.Fatal("permissions")
	}
	if _, err = inventory("host", "ops", never, never, missing); err == nil {
		t.Fatal("unsupported scope")
	}
}

func TestNginxCertificateEvidenceIsScopedAndRedacted(t *testing.T) {
	config := `http {
 server { listen 443 ssl; server_name a.example;
 ssl_certificate /private/leaf.pem; ssl_certificate_key /private/key.pem;
 location / { proxy_pass http://web:8000; } }
 server { listen 443 ssl; server_name b.example; location / { proxy_pass http://web:8000; } }
 }`
	routes, err := nginxSites("edge", []byte(config))
	if err != nil || len(routes) != 2 || !routes[0].Certificate || routes[1].Certificate {
		t.Fatalf("certificate evidence is not scoped to server: %v %v", routes, err)
	}
	b, _ := json.Marshal(routes)
	if strings.Contains(string(b), "private") || strings.Contains(string(b), "pem") {
		t.Fatal("certificate paths exposed")
	}
	dynamic, _ := nginxSites("edge", []byte(strings.ReplaceAll(config, "/private/leaf.pem", "/private/$host.pem")))
	for _, r := range dynamic {
		if r.Certificate {
			t.Fatal("dynamic certificate accepted")
		}
	}
}
func TestNginxForwardedHeaders(t *testing.T) {
	const common = `proxy_http_version 1.1;
 proxy_set_header Host $host;
 proxy_set_header X-Real-IP $remote_addr;
 proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
 proxy_set_header X-Forwarded-Proto $scheme;`
	for _, tc := range []struct {
		directives string
		ok         bool
	}{
		{common + " proxy_pass http://app:8080;", true},
		{"proxy_pass http://app:8080; " + common, true},
		{common + " proxy_pass http://$target:8080;", false},
		{common + " proxy_pass http://app:8080; proxy_pass http://other:80;", false},
		{"proxy_set_header Host other.example; proxy_pass http://app:8080;", false},
		{"include extra.conf; proxy_pass http://app:8080;", false},
		{"proxy_set_header Authorization secret; proxy_pass http://app:8080;", false},
	} {
		config := "server { listen 443 ssl; server_name demo.example; location / { " + tc.directives + " } }"
		rows, _ := nginxSites("edge", []byte(config))
		if !tc.ok && len(rows) != 0 {
			t.Error("accepted unsupported location")
		}
		if tc.ok && (len(rows) != 1 || len(rows[0].Bindings) != 1 || rows[0].Bindings[0].Upstream != "app" || rows[0].Certificate) {
			t.Error("missing literal root route")
		}
	}
}

func TestInventoryReadOnlyBindings(t *testing.T) {
	list := func(path string) ([]byte, error) {
		if path != "/run/docker.sock" {
			t.Fatal("unexpected socket")
		}
		return []byte(`[
 {"Id":"aaa","Names":["/edge"],"State":"running","Image":"caddy:2","Labels":{"secret":"never-forward"},"Mounts":[{"Type":"bind","Source":"/data/Caddyfile","Destination":"/etc/caddy/Caddyfile","RW":false}]},
 {"Id":"bbb","Names":["/front"],"State":"running","Image":"nginx:latest","Mounts":[{"Type":"bind","Source":"/data/example.conf","Destination":"/etc/nginx/conf.d/site.conf","RW":false},{"Type":"bind","Source":"/tmp/ephemeral.conf","Destination":"/etc/nginx/conf.d/ephemeral.conf","RW":false},{"Type":"bind","Source":"/data/write.conf","Destination":"/etc/nginx/conf.d/bad.conf","RW":true}]}
 ]`), nil
	}
	missing := func(string) (os.FileInfo, error) { return nil, os.ErrNotExist }
	read := func(path string) ([]byte, error) {
		switch path {
		case "/data/Caddyfile":
			return []byte("docs.example {\n reverse_proxy web:80\n}\n"), nil
		case "/data/example.conf":
			return []byte("http { server { listen 443 ssl; server_name shop.example; location / { proxy_pass http://store:9000; } } }"), nil
		default:
			t.Fatal("unexpected file read")
			return nil, invalid
		}
	}
	for scope, want := range map[string]int{"auto": 2, "docker": 0, "nginx": 1, "caddy": 1} {
		r, err := inventory("test", scope, list, read, missing)
		if err != nil || len(r.Snapshot.Routes) != want || r.Snapshot.Validate() != nil || len(r.Snapshot.Services) != 2 {
			t.Fatal(scope, r.Docker, r.Caddy, r.Nginx)
		}
		data, _ := json.Marshal(r.Snapshot)
		for _, field := range []string{"/data/", "never-forward", "proxy_pass", "caddy:2"} {
			if strings.Contains(string(data), field) {
				t.Fatal("metadata leak")
			}
		}
	}
}

func TestRedirectScope(t *testing.T) {
	list := func(string) ([]byte, error) {
		return []byte("[{\"Id\":\"aaa\",\"Names\":[\"/edge\"],\"State\":\"running\",\"Mounts\":[{\"Type\":\"bind\",\"Source\":\"/data/Caddyfile\",\"Destination\":\"/etc/caddy/Caddyfile\"}]}]"), nil
	}
	read := func(path string) ([]byte, error) {
		if path != "/data/Caddyfile" {
			return nil, os.ErrNotExist
		}
		return []byte("alias.example {\n redir https://shop.example/private?token=value\n}\nshop.example {\n reverse_proxy app:80\n}\nother.example {\n redir https://external.example/hidden\n}"), nil
	}
	report, err := inventory("lab", "caddy", list, read, func(string) (os.FileInfo, error) { return nil, os.ErrNotExist })
	b, _ := json.Marshal(report.Snapshot)
	if err != nil || report.Snapshot.Version != 3 || !strings.Contains(string(b), "\"redirect\":\"shop.example\"") {
		t.Fatal(err, string(b))
	}
	for _, field := range []string{"external.example", "hidden", "private", "token"} {
		if strings.Contains(string(b), field) {
			t.Fatal("redirect details leaked")
		}
	}
}
