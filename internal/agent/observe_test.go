package agent

import (
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

func TestObserveRequiresEvidenceOfAbsence(t *testing.T) {
	s := discovery.Snapshot{Version: 2, Host: "node", CollectedAt: time.Now(), Docker: "denied", Proxy: "unchecked"}
	watch := []string{"node/compose/shop/app/1"}
	check := func(want string) {
		t.Helper()
		v := Observe(t.Context(), s, watch)[watch[0]]
		if !v.Valid() || v.State != want || v.Instance != "" {
			t.Fatalf("Docker %q: want %s, got %+v", s.Docker, want, v)
		}
	}
	check("unknown")
	s.Docker = "unchecked"
	check("unknown")
	s.Docker = "ok"
	check("missing")
	s.Services = []discovery.Service{{Name: "app", Project: "shop", Service: "app", Slot: 1, State: "running", Instance: "short"}}
	check("unknown")
	s.Services = append(s.Services, s.Services[0])
	check("unknown")
}
