package discovery

import (
	"reflect"
	"slices"
	"testing"
)

func TestBindings(t *testing.T) {
	s := orion(t)
	s.Version = 2
	s.Routes = []Route{{Domain: "pine.example", Proxy: "caddy-edge", Bindings: []Binding{
		{Upstream: "pine-web"}, {Upstream: "api", Conditional: true},
	}}}
	s.Services[1].Networks = []string{"whale-net", "pine-net"}
	p := preview(t, s)
	site := find(t, p, "site", "pine.example")
	if !site.Recommended || !slices.Equal(site.Projects, []string{"pine", "whale"}) || len(p.Edges) != 5 ||
		site.Evidence != "route:caddy-edge/pine-net,whale-net/pine-web/pine.example/default" {
		t.Fatal(p)
	}
	slices.Reverse(s.Services[1].Networks)
	slices.Reverse(s.Routes[0].Bindings)
	slices.Reverse(s.Services)
	if !reflect.DeepEqual(p, preview(t, s)) {
		t.Fatal("ordering changed preview")
	}
	s.Services = append(s.Services, Service{Name: "collision", Instance: "new", Project: "other", Service: "pine-web", Networks: []string{"whale-net"}, Slot: 1, State: "running"})
	p = preview(t, s)
	site = find(t, p, "site", "pine.example")
	if site.Recommended || site.Confidence != "low" || len(p.Edges) != 3 || !slices.Equal(site.Projects, []string{"whale"}) {
		t.Fatal(p)
	}
}

func TestBindingValidation(t *testing.T) {
	s := orion(t)
	s.Version = 2
	s.Routes = []Route{{Domain: "pine.example", Proxy: "caddy-edge"}}
	for _, bad := range [][]Binding{
		nil, {{}}, {{Upstream: "a"}, {Upstream: "b"}}, {{Upstream: "user:secret@host"}},
		{{Upstream: "a", Unresolved: "unix"}}, {{Unresolved: "secret"}},
	} {
		s.Routes[0].Bindings = bad
		if s.Validate() == nil {
			t.Fatal("accepted invalid bindings")
		}
	}
	s = orion(t)
	s.Routes[0].Bindings = []Binding{{Upstream: "web"}}
	if s.Validate() == nil {
		t.Fatal("v1 accepted v2 fields")
	}
	s.Version = 3
	if s.Validate() == nil {
		t.Fatal("unknown version")
	}
}

func TestRedirectOwnership(t *testing.T) {
	s := orion(t)
	s.Version = 3
	s.Routes = []Route{{Domain: "go.example", Proxy: "caddy-edge", Bindings: []Binding{{Unresolved: "redirect", Redirect: "pine.example"}}}, {Domain: "pine.example", Proxy: "caddy-edge", Bindings: []Binding{{Upstream: "pine-web"}}}}
	v := find(t, preview(t, s), "site", "go.example")
	if v.Recommended || !slices.Equal(v.Projects, []string{"pine"}) {
		t.Fatal(v)
	}
	s.Version = 2
	if s.valid() {
		t.Fatal("v2 accepted a new field")
	}
	s.Version = 3
	s.Routes[1].Proxy = "different"
	if s.valid() {
		t.Fatal("other proxy accepted")
	}
}
