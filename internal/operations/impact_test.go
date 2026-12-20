package operations

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

func TestImpact(t *testing.T) {
	model := map[string]composeService{
		"web": {DependsOn: map[string]json.RawMessage{"db": nil}},
		"job": {DependsOn: map[string]json.RawMessage{"web": nil}},
		"app": {DependsOn: map[string]json.RawMessage{"job": nil}},
		"db":  {},
	}
	svc := Service{Service: "web", Project: "docs"}
	i := composeImpact(model, svc)
	if !slices.Equal(i.Dependencies, []string{"db"}) || !slices.Equal(i.Dependents, []string{"app", "job"}) {
		t.Fatal(i)
	}
	file := filepath.Join(t.TempDir(), "snapshot.json")
	snapshot := discovery.Snapshot{Version: 1, Host: "lab", CollectedAt: time.Now(), Docker: "ok", Proxy: "ok"}
	for _, v := range []string{"web", "job", "other", "proxy"} {
		project := "docs"
		if v == "other" || v == "proxy" {
			project = v
		}
		snapshot.Services = append(snapshot.Services, discovery.Service{Name: v, Instance: v, Project: project, Service: v, Slot: 1, Networks: []string{"edge"}, State: "running"})
		if v != "proxy" {
			snapshot.Routes = append(snapshot.Routes, discovery.Route{Domain: v + ".example", Proxy: "proxy", Upstream: v, Network: "edge"})
		}
	}
	write := func() {
		data, err := json.Marshal(snapshot)
		if err != nil || os.WriteFile(file, data, 0600) != nil {
			t.Fatal("snapshot")
		}
	}
	write()
	i.routes(file, "web", svc)
	if i.Routes != "snapshot" || !slices.Equal(i.Sites, []string{"job.example", "web.example"}) || !slices.Equal(i.Projects, []string{"docs"}) {
		t.Fatal(i)
	}
	proxy := &Impact{}
	proxy.routes(file, "proxy", Service{})
	if len(proxy.Sites) != 3 || !slices.Equal(proxy.Projects, []string{"docs", "other"}) {
		t.Fatal(proxy)
	}
	missing := &Impact{}
	missing.routes(file, "replaced", svc)
	if missing.Routes != "unmatched" {
		t.Fatal(missing)
	}
	snapshot.CollectedAt = time.Now().Add(-time.Hour)
	write()
	stale := &Impact{}
	stale.routes(file, "web", svc)
	if stale.Routes != "stale" || len(stale.Sites) > 0 {
		t.Fatal(stale)
	}
}
