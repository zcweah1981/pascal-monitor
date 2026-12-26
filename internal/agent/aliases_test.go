package agent

import (
	"github.com/zcweah1981/pascal-monitor/internal/discovery"
	"strings"
	"testing"
)

func TestScopedAliases(t *testing.T) {
	s := discovery.Snapshot{Services: []discovery.Service{{Name: "edge", State: "running", Instance: strings.Repeat("c", 64), Networks: []string{"front"}}, {Name: "real", State: "running", Project: "shop", Instance: strings.Repeat("a", 64), Networks: []string{"front"}}, {Name: "other", State: "running", Project: "other", Instance: strings.Repeat("b", 64), Networks: []string{"back"}}}, Routes: []discovery.Route{{Proxy: "edge", Bindings: []discovery.Binding{{Upstream: "alias"}}}}}
	read := func(path string) ([]byte, error) {
		if strings.Contains(path, strings.Repeat("c", 64)) {
			return []byte("{\"NetworkSettings\":{\"Networks\":{\"front\":{}}}}"), nil
		}
		return []byte("{\"NetworkSettings\":{\"Networks\":{\"front\":{\"Aliases\":[\"alias\"]}}}}"), nil
	}
	resolveAliases(&s, read)
	b := &s.Routes[0].Bindings[0]
	if b.Upstream != "real" {
		t.Fatal(b)
	}
	b.Upstream = "alias"
	s.Services[2].Networks = []string{"front"}
	resolveAliases(&s, read)
	if b.Upstream != "alias" {
		t.Fatal("ambiguous")
	}
	resolveAliases(&s, func(string) ([]byte, error) { return nil, invalid })
	if b.Upstream != "alias" {
		t.Fatal("denied")
	}
}
