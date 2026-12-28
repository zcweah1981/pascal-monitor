package discovery

import "testing"

func TestUnitRoute(t *testing.T) {
	s := orion(t)
	s.Version = 4
	s.Systemd = "ok"
	s.Units = []string{"docs.service"}
	s.Routes = []Route{{Domain: "docs.example", Proxy: "caddy-edge", Bindings: []Binding{{Unresolved: "unix", Unit: "docs.service"}}}}
	p := preview(t, s)
	if find(t, p, "systemd", "docs.service").Recommended || len(p.Edges) != 3 || find(t, p, "site", "docs.example").Projects[0] != "docs" {
		t.Fatal(p)
	}
	s.Routes[0].Bindings[0].Conditional = true
	p = preview(t, s)
	site := find(t, p, "site", "docs.example")
	if site.Recommended || site.Evidence != "systemd-conditional" || len(p.Edges) != 3 {
		t.Fatal(site)
	}
	s.Units = nil
	if s.valid() {
		t.Fatal("missing unit")
	}
	s.Units = []string{"docs.service"}
	s.Version = 3
	if s.valid() {
		t.Fatal("old protocol")
	}
}

func TestTaskEvidence(t *testing.T) {
	s := orion(t)
	s.Version = 5
	s.Routes = nil
	s.Systemd = "ok"
	s.Units = []string{"backup.service", "web.service"}
	s.OneShot = []string{"backup.service"}
	p := preview(t, s)
	if find(t, p, "systemd", "backup.service").Evidence != "systemd-oneshot" || find(t, p, "systemd", "web.service").Evidence != "systemd-local" {
		t.Fatal("type")
	}
	for _, v := range [][]string{{"other.service"}, {"backup.service", "backup.service"}} {
		s.OneShot = v
		if s.Validate() == nil {
			t.Fatal(v)
		}
	}
	s.Version = 4
	s.OneShot = s.Units
	if s.Validate() == nil {
		t.Fatal("old protocol")
	}
}
