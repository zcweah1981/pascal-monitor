package agent

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

const multiSite = `{
 email secret
}
(shared) {
 encode gzip
 tls {
  dns cloudflare secret
 }
}
docs.example {
 import shared
 basic_auth {
  user secret
 }
 @internal path /secret/*
 reverse_proxy @internal jobs-1:8000
 reverse_proxy docs-web-1:8080 {
  header_up X-Test secret
 }
}
work.example {
 handle /api/* {
  reverse_proxy docs-web-1:8080
 }
 handle {
  reverse_proxy jobs-1:8000
 }
}
external.example {
 handle /other/* {
  reverse_proxy https://remote.example
 }
}
go.example {
 redir https://docs.example
}
`

func TestCaddyMultiNetwork(t *testing.T) {
	cfg := Config{Host: "lab", Socket: "docker", Format: "caddy", Proxy: "edge", File: "Caddyfile"}
	source := strings.ReplaceAll(containers, `"webnet":{`, `"extra":{},"webnet":{`)
	source = strings.TrimSuffix(source, "]") + `,{"Id":"d4","Names":["/jobs-1"],"State":"exited","Labels":{"com.docker.compose.project":"ops","com.docker.compose.service":"jobs","com.docker.compose.container-number":"1"},"NetworkSettings":{"Networks":{"extra":{}}}}]`
	file := func(string) ([]byte, error) { return []byte(multiSite), nil }
	s, issues := discover(cfg, func(string) ([]byte, error) { return []byte(source), nil }, file)
	if len(issues) != 0 || s.Version != 2 || len(s.Routes) != 4 {
		t.Fatal(s, issues)
	}
	data, _ := json.Marshal(s)
	for _, bad := range []string{"secret", "remote.example", "/api", "cloudflare", "basic_auth", "X-Test"} {
		if strings.Contains(string(data), bad) {
			t.Fatal("raw field leaked", bad)
		}
	}
	if _, err := discovery.Decode(strings.NewReader(string(data))); err != nil {
		t.Fatal(err)
	}
	p, err := discovery.Classify(s)
	if err != nil {
		t.Fatal(err)
	}
	if len(p.Candidates) != 13 {
		t.Fatal(p)
	}
	for _, c := range p.Candidates {
		if c.Kind != "site" {
			continue
		}
		switch c.Name {
		case "docs.example":
			if !c.Recommended || strings.Join(c.Projects, ",") != "docs,ops" {
				t.Fatal(c)
			}
		case "work.example":
			if c.Recommended || c.Excluded != "exited" {
				t.Fatal(c)
			}
		case "external.example":
			if len(c.Projects) != 0 || c.Recommended {
				t.Fatal(c)
			}
		case "go.example":
			if len(c.Projects) != 0 || c.Recommended || c.Evidence != "route-unresolved:redirect" {
				t.Fatal(c)
			}
		}
	}
	cfg.Socket = ""
	s, issues = discover(cfg, nil, file)
	if len(issues) > 0 || s.Docker != "unchecked" || s.Proxy != "ok" {
		t.Fatal(issues)
	}
	p, err = discovery.Classify(s)
	if err != nil || len(p.Edges) != 4 {
		t.Fatal(p, err)
	}
}

func TestCaddyRejectUnsupported(t *testing.T) {
	for _, input := range []string{
		"x.example {\n import /etc/secret\n}",
		"x.example {\n import missing\n}",
		"(unsafe) {\n reverse_proxy other:80\n}\nx.example {\n import unsafe\n}",
		"x.example {\n reverse_proxy a:80 b:80\n}",
		"x.example {\n reverse_proxy a:80\n reverse_proxy b:80\n}",
		"x.example {\n reverse_proxy {env.SECRET}:80\n}",
		"x.example {\n reverse_proxy user:secret@web:80\n}",
		"x.example {\n reverse_proxy web:80",
		"x.example {\n reverse_proxy web:80\n}\nx.example {\n reverse_proxy other:80\n}",
	} {
		s, issues := discover(Config{Host: "lab", Format: "caddy", File: "file", Proxy: "edge"}, nil, func(string) ([]byte, error) { return []byte(input), nil })
		if s.Proxy != "unchecked" || len(s.Routes) != 0 || len(issues) != 1 {
			t.Fatal(s, issues)
		}
	}
}

func TestUnixUpstreamIsNotAContainer(t *testing.T) {
	site := "docs.example {\n handle /a/* {\n reverse_proxy unix//run/secret.sock\n }\n}"
	routes, err := caddySites("edge", []byte(site))
	if err != nil || len(routes) != 1 || len(routes[0].Bindings) != 1 {
		t.Fatal("lost site with a Unix upstream")
	}
	data, _ := json.Marshal(routes)
	if strings.Contains(string(data), "secret") || !strings.Contains(string(data), `"unresolved":"unix"`) {
		t.Fatal("unsafe Unix upstream")
	}
}

func TestInheritedSourceOptions(t *testing.T) {
	valid := Config{Host: "lab", Format: "caddy", Proxy: "edge", DockerListFD: 3, ConfigFD: 4}
	if !valid.Valid() {
		t.Fatal("expected inherited sources")
	}
	for _, change := range []func(*Config){
		func(c *Config) { c.DockerListFD = 2 },
		func(c *Config) { c.ConfigFD = -1 },
		func(c *Config) { c.ConfigFD = c.DockerListFD },
		func(c *Config) { c.File = "already-selected" },
		func(c *Config) { c.Format = "nginx" },
		func(c *Config) { c.ConfigFD = 0 },
	} {
		cfg := valid
		change(&cfg)
		if cfg.Valid() {
			t.Fatal("accepted unsafe combination", cfg)
		}
	}
}

func TestCaddySkipNonTLSRedirectBlocks(t *testing.T) {
	sites := `http://shop.example {
 redir https://shop.example{uri} permanent
}
shop.example:80 {
 redir https://shop.example{uri} permanent
}
shop.example {
 reverse_proxy web:80
}`
	v, e := caddySites("edge", []byte(sites))
	if e != nil || len(v) != 1 || v[0].Domain != "shop.example" || v[0].Bindings[0].Upstream != "web" {
		t.Fatal(e, v)
	}
}
