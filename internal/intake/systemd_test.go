package intake

import (
	"bytes"
	"encoding/json"
	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/operations"
	"testing"
	"time"
)

func TestSystemdJourney(t *testing.T) {
	db := fleetStore(t)
	now := fleetNow
	db.now = func() time.Time { return time.Unix(now, 0) }
	token, s := scanDevice(t, db, "a", "alpha")
	s.Version = 4
	s.Systemd = "ok"
	s.Units = []string{"app.service"}
	confirmScan(t, db, scanDraft(t, db, token, s, 0))
	key := "alpha/systemd/app.service"
	for _, pair := range [][2]string{{"active", "ok"}, {"failed", "bad"}, {"unknown", "unknown"}, {"active", "ok"}} {
		now += 35
		if _, e := db.heartbeat(token); e != nil {
			t.Fatal(e)
		}
		data, _ := json.Marshal(operations.Health{Version: secret(), Arch: "amd64", At: now, Containers: map[string]agent.Reading{key: {State: pair[0]}}})
		if _, e := db.handle("health", token, bytes.NewReader(data)); e != nil {
			t.Fatal(e)
		}
		o, e := db.manage("catalog", "admin", input{Space: "a"})
		if e != nil {
			t.Fatal(e)
		}
		found := false
		for _, n := range o.Catalog.Resources {
			if n.Key == key {
				found = n.Latest != nil && n.Latest.State == pair[1]
			}
		}
		if !found {
			t.Fatal(pair)
		}
	}
	if _, e := db.handle("disconnect", token, nil); e != nil {
		t.Fatal(e)
	}
	scanCount(t, db, 0, "SELECT count(*) FROM incidents WHERE resource='alpha/systemd/app.service' AND ended=0")
}
