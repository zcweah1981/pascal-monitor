package agent

import (
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

func TestContainerWorkingSet(t *testing.T) {
	for _, tc := range []struct {
		stats string
		want  uint64
	}{
		{`{"inactive_file":435}`, 76},
		{`{"total_inactive_file":411,"inactive_file":2}`, 100},
		{`{"cache":435,"active_file":210}`, 511},
		{`{"inactive_file":511}`, 511},
		{`{"inactive_file":512}`, 511},
		{`null`, 511},
	} {
		var r LocalReading
		r.readStats([]byte(`{"memory_stats":{"usage":511,"limit":512,"stats":` + tc.stats + `}}`))
		if r.Memory == nil || *r.Memory != tc.want || r.Limit == nil || *r.Limit != 512 {
			t.Errorf("%s: want working set %d with limit 512", tc.stats, tc.want)
		}
	}
	var missing LocalReading
	missing.readStats([]byte(`{"memory_stats":{"stats":{"inactive_file":12}}}`))
	if missing.Memory != nil {
		t.Fatal("missing usage reported")
	}
}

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
