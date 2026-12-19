package discovery

import (
	"bytes"
	"encoding/json"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
)

func orion(t *testing.T) Snapshot {
	t.Helper()
	f, err := os.Open("testdata/orion.json")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	s, err := Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func preview(t *testing.T, s Snapshot) Preview {
	t.Helper()
	p, err := Classify(s)
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func find(t *testing.T, p Preview, kind, name string) Candidate {
	t.Helper()
	for _, c := range p.Candidates {
		if c.Kind == kind && c.Name == name {
			return c
		}
	}
	t.Fatalf("missing %s %s", kind, name)
	return Candidate{}
}

func TestOrion(t *testing.T) {
	p := preview(t, orion(t))
	if len(p.Candidates) != 13 {
		t.Fatal(p.Candidates)
	}
	totals := map[string]int{}
	keys := map[string]bool{}
	for _, c := range p.Candidates {
		if keys[c.Key] || c.Evidence == "" || c.Confidence == "" {
			t.Fatal(c)
		}
		keys[c.Key] = true
		if c.Recommended {
			totals[strings.Join(c.Projects, ",")]++
		}
	}
	if !reflect.DeepEqual(totals, map[string]int{"pine,whale": 2, "pine": 5, "whale": 3}) {
		t.Fatal(totals)
	}
	for _, name := range []string{"pine-stage", "migrate-once", "worker-07"} {
		if c := find(t, p, "container", name); c.Recommended {
			t.Fatal(c)
		}
	}
	if len(find(t, p, "container", "worker-07").Projects) != 0 {
		t.Fatal("guessed project")
	}
	if len(p.Edges) != 8 {
		t.Fatal(p.Edges)
	}
	for _, e := range p.Edges {
		if !keys[e.From] || !keys[e.To] || e.Evidence == "" {
			t.Fatal(e)
		}
	}
}

func TestExcludeNonProduction(t *testing.T) {
	for _, reason := range []string{"test", "one-off", "stopped", "exited"} {
		s := orion(t)
		web := &s.Services[1]
		switch reason {
		case "test":
			web.Test = true
		case "one-off":
			web.OneOff = true
		default:
			web.State = reason
		}
		p := preview(t, s)
		for _, c := range []Candidate{find(t, p, "container", "pine-web"), find(t, p, "site", "pine.example")} {
			if c.Recommended || c.Excluded != reason {
				t.Fatal(reason, c)
			}
		}
		if !find(t, p, "container", "caddy-edge").Recommended {
			t.Fatal("whale still uses the shared proxy")
		}
	}
}

func TestOwnershipIndependentOfSelection(t *testing.T) {
	s := orion(t)
	s.Services[0].Project, s.Services[0].Service, s.Services[0].Slot = "infra", "caddy", 1
	for i := range s.Services {
		if s.Services[i].Project == "pine" {
			s.Services[i].State = "stopped"
		}
	}
	p := preview(t, s)
	for _, c := range []Candidate{find(t, p, "host", s.Host), find(t, p, "container", "caddy-edge")} {
		if !slices.Equal(c.Projects, []string{"pine", "whale"}) {
			t.Fatal(c)
		}
	}
	if find(t, p, "container", "pine-web").Recommended {
		t.Fatal("stopped service recommended")
	}
}

func TestRescanAndReplacement(t *testing.T) {
	s := orion(t)
	p := preview(t, s)
	slices.Reverse(s.Services)
	slices.Reverse(s.Routes)
	if !reflect.DeepEqual(preview(t, s), p) {
		t.Fatal("order changed result")
	}
	before := find(t, p, "container", "pine-web")
	for i, v := range s.Services {
		if v.Name == "pine-web" {
			s.Services[i].Instance = "new-id"
		}
	}
	after := find(t, preview(t, s), "container", "pine-web")
	if after.Key != before.Key || after.Instance == before.Instance {
		t.Fatal(before, after)
	}
	s.Host = "orion-02"
	other := find(t, preview(t, s), "container", "pine-web")
	if other.Key == before.Key {
		t.Fatal("host collision")
	}
}

func TestDeniedIsNotEmpty(t *testing.T) {
	s := orion(t)
	s.Docker = "denied"
	s.Services = nil
	p := preview(t, s)
	if p.Docker != "denied" || len(p.Candidates) != 6 {
		t.Fatal(p)
	}
	if c := find(t, p, "site", "pine.example"); len(c.Projects) > 0 || c.Recommended {
		t.Fatal(c)
	}
	s.Docker = "ok"
	if preview(t, s).Docker != "ok" {
		t.Fatal("empty scan is authorized")
	}
	s = orion(t)
	s.Proxy = "denied"
	s.Routes = nil
	if p = preview(t, s); p.Proxy != "denied" || len(p.Candidates) != 8 || len(p.Edges) != 0 {
		t.Fatal(p)
	}
}

func TestRouteRequiresUniqueNetworkMatch(t *testing.T) {
	for _, mode := range []string{"wrong-network", "ambiguous", "no-proxy"} {
		t.Run(mode, func(t *testing.T) {
			s := orion(t)
			switch mode {
			case "wrong-network":
				s.Routes[0].Network = "whale-net"
			case "ambiguous":
				v := s.Services[1]
				v.Project, v.Name, v.Instance = "another", "another-web", "c8"
				s.Services = append(s.Services, v)
			case "no-proxy":
				s.Routes[0].Proxy = "unknown"
			}
			p := preview(t, s)
			if c := find(t, p, "site", "pine.example"); c.Recommended || len(c.Projects) != 0 || c.Confidence != "low" {
				t.Fatal(c)
			}
		})
	}
}

func TestRejectInvalidSnapshot(t *testing.T) {
	for _, mutate := range []func(*Snapshot){
		func(s *Snapshot) { s.Version++ },
		func(s *Snapshot) { s.Docker = "denied" },
		func(s *Snapshot) { s.Proxy = "" },
		func(s *Snapshot) { s.Services[1].Slot = 0 },
		func(s *Snapshot) { s.Services = append(s.Services, s.Services[1]) },
		func(s *Snapshot) { s.Services[2].Service = s.Services[1].Service },
		func(s *Snapshot) { s.Routes = append(s.Routes, s.Routes[0]) },
		func(s *Snapshot) { s.Routes[0].Domain = "user:secret@pine.example" },
		func(s *Snapshot) { s.Services[1].Name = "PASSWORD=secret" },
	} {
		s := orion(t)
		mutate(&s)
		if _, err := Classify(s); err == nil {
			t.Fatal("invalid input accepted")
		}
	}
}

func TestWireAllowlist(t *testing.T) {
	raw, err := os.ReadFile("testdata/orion.json")
	if err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"env", "password", "privateKey", "command", "logs", "workspace"} {
		bad := bytes.Replace(raw, []byte(`"name":`), []byte(`"`+key+`":"secret","name":`), 1)
		if _, err := Decode(bytes.NewReader(bad)); err == nil || strings.Contains(err.Error(), "secret") {
			t.Fatal(key, err)
		}
	}
	if _, err := Decode(bytes.NewReader(append(raw, []byte("{}")...))); err == nil {
		t.Fatal("trailing input")
	}
	if _, err := Decode(bytes.NewReader(bytes.Replace(raw, []byte("{"), []byte(`{"workspace":"fake",`), 1))); err == nil {
		t.Fatal("client supplied workspace")
	}
	out, err := json.Marshal(preview(t, orion(t)))
	if err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"env", "password", "privateKey", "command", "logs", "workspace", "networks"} {
		if bytes.Contains(out, []byte(`"`+field+`":`)) {
			t.Fatal("unexpected output field", field)
		}
	}
}
