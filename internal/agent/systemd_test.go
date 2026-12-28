package agent

import (
	"context"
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
	if units, runs := parseSingleRun("Id=web.service\nType=simple", []string{"web.service"}); units != nil || runs != nil {
		t.Fatal("v4 inventory must omit both oneShot and runs before validating Docker")
	}
	got, _ := parseSingleRun("Type=oneshot\nId=backup.service\n\nId=web.service\nType=simple\n\nId=outside.service\nType=oneshot", []string{"backup.service", "web.service"})
	if len(got) != 1 || got[0] != "backup.service" {
		t.Fatal(got)
	}
}

func TestTaskResults(t *testing.T) {
	raw := "Type=oneshot\nId=backup.service\nActiveState=inactive\nResult=success\nExecMainExitTimestamp=Mon 2026-12-28 00:02:31 UTC"
	units, runs := parseSingleRun(raw+"\n\nId=idle.service\nType=oneshot\nActiveState=inactive\nResult=success\nExecMainExitTimestamp=\n\nId=other.service\nType=oneshot", []string{"backup.service", "idle.service"})
	if len(units) != 2 || len(runs) != 2 || runs["backup.service"].State != "success" || runs["idle.service"].State != "unknown" {
		t.Fatal("inactive services must retain only observed outcomes", runs)
	}
	for _, v := range []struct{ from, to, state string }{
		{"success", "success", "success"}, {"inactive", "activating", "running"}, {"success", "exit-code", "failed"}, {"UTC", "unknown", "unknown"},
	} {
		units, runs := parseSingleRun(strings.ReplaceAll(raw, v.from, v.to), []string{"backup.service"})
		s := discovery.Snapshot{Host: "lab", Systemd: "ok", Units: units, Runs: runs}
		key := "lab/systemd/backup.service"
		got := unitReadings(context.Background(), s, []string{key})[key]
		if !got.Valid() || got.Run == nil || got.Run.State != v.state {
			t.Fatal(v, got)
		}
	}
}

func TestAuthorizedTimers(t *testing.T) {
	_, runs := parseSingleRun("Type=oneshot\nId=sync.service\nActiveState=activating\nExecMainStartTimestamp=Mon 2026-12-28 00:00:00 UTC\nTimeoutStartUSec=1min 30s", []string{"sync.service"})
	addTimers(runs, "Unit=sync.service\nActiveState=active\nLastTriggerUSec=Mon 2026-12-28 00:00:00 UTC\nNextElapseUSecRealtime=Mon 2026-12-28 01:00:00 UTC\n\nUnit=private.service\nActiveState=active")
	r := runs["sync.service"]
	if len(runs) != 1 || r.Trigger != r.Started || r.Next-r.Trigger != 3600 || r.Timeout != 90 {
		t.Fatal(runs)
	}
}
