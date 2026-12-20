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
