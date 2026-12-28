package agent

import (
	"encoding/json"
	"github.com/zcweah1981/pascal-monitor/internal/discovery"
	"strings"
	"testing"
)

func TestNativeSocket(t *testing.T) {
	raw := []byte("[{\"Names\":[\"/edge\"],\"Mounts\":[{\"Type\":\"bind\",\"Source\":\"/run/private\",\"Destination\":\"/sockets\"}]}]")
	var cs []containerInfo
	if err := json.Unmarshal(raw, &cs); err != nil {
		t.Fatal(err)
	}
	socket := "/run/private/app.sock"
	link := unitResolver(cs, map[string]string{socket: "docs.service"})
	if link("edge", "/sockets/app.sock") != "docs.service" || link("other", "/sockets/app.sock") != "" || link("edge", "/sockets/../app.sock") != "" {
		t.Fatal("unverified socket")
	}
	rs, e := parseCaddy("edge", []byte("docs.example {\n reverse_proxy unix//sockets/app.sock\n}"), true, link)
	conditional, err := parseCaddy("edge", []byte("docs.example {\n handle /api/* {\n reverse_proxy unix//sockets/app.sock\n }\n}"), true, link)
	if err != nil || len(conditional) != 1 || len(conditional[0].Bindings) != 1 || !conditional[0].Bindings[0].Conditional || conditional[0].Bindings[0].Unit != "docs.service" {
		t.Fatal("missing conditional service", err)
	}
	b, _ := json.Marshal(rs)
	if e != nil || !strings.Contains(string(b), "docs.service") || strings.Contains(string(b), "sock/") || strings.Contains(string(b), "app.sock") {
		t.Fatal(string(b), e)
	}
}
func TestLocalServices(t *testing.T) {
	rows := "docs.service loaded active running private description\ncron.service loaded active running secret\nbad@.service loaded active running template\n"
	names := localServices(rows, func(name string) bool { return name != "cron.service" })
	if len(names) != 1 || names[0] != "docs.service" {
		t.Fatal(names)
	}
	if discovery.ValidUnit("../bad.service") || discovery.ValidUnit("x.socket") {
		t.Fatal("unsafe name")
	}
}

func TestOneShotSubset(t *testing.T) {
	got := parseSingleRun("Type=oneshot\nId=backup.service\n\nId=web.service\nType=simple\n\nId=outside.service\nType=oneshot", []string{"backup.service", "web.service"})
	if len(got) != 1 || got[0] != "backup.service" {
		t.Fatal(got)
	}
}
