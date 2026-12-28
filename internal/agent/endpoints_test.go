package agent

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
)

func TestContainerEndpoints(t *testing.T) {
	var info endpointInfo
	if json.Unmarshal([]byte(`{"Config":{"Image":"searxng/searxng:latest","ExposedPorts":{"8080/tcp":{},"53/udp":{},"0/tcp":{},"88/sctp":{}},"Labels":{"pascal.monitor.health":"8080/admin?secret"}}, "NetworkSettings":{"Networks":{"n":{"IPAddress":"172.20.0.4"}}}}`), &info) != nil {
		t.Fatal()
	}
	r := LocalReading{Reading: Reading{State: "running", Instance: strings.Repeat("a", 64)}}
	r.discover(info)
	if len(r.Options) != 2 {
		t.Fatal("unsafe label")
	}
	delete(info.Config.Labels, "pascal.monitor.health")
	r.Options = nil
	r.discover(info)
	if len(r.Options) != 3 || !r.Valid() {
		t.Fatalf("unexpected options %+v", r.Options)
	}
	none := Complete(t.Context(), map[string]LocalReading{"a": r}, map[string][]Endpoint{})["a"]
	b, _ := json.Marshal(none)
	if len(none.Results) != 0 || strings.Contains(string(b), "172.20.") || strings.Contains(string(b), "secret") {
		t.Fatal("leak or auto activation")
	}
	bad := Endpoint{Kind: "http", Port: 8080, Path: "/admin"}
	if bad.Valid() {
		t.Fatal("unsafe path")
	}
	info.HostConfig.NetworkMode = "host"
	blocked := LocalReading{}
	blocked.discover(info)
	if len(blocked.Options) != 0 {
		t.Fatal("host network")
	}
}
func TestRebuiltHealthPath(t *testing.T) {
	var x endpointInfo
	if err := json.Unmarshal([]byte(`{"Config":{"Image":"sha256:abcd","ExposedPorts":{"8080/tcp":{}},"Labels":{"org.opencontainers.image.source":"https://github.com/searxng/searxng","org.opencontainers.image.title":"SearXNG"}},"NetworkSettings":{"Networks":{"backend":{"IPAddress":"172.17.0.2"}}}}`), &x); err != nil {
		t.Fatal(err)
	}
	for _, want := range []int{2, 1} {
		var r LocalReading
		r.discover(x)
		if len(r.Options) != want || want == 2 && r.Options[1].Path != "/healthz" {
			t.Fatal(r.Options)
		}
		x.Config.Labels["org.opencontainers.image.source"] += ".invalid"
	}
}

func TestNativeHTTP(t *testing.T) {
	calls := 0
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Path != "/healthz" {
			t.Error("redirect followed")
		}
		w.Header().Set("Location", "/business")
		w.WriteHeader(302)
	}))
	defer s.Close()
	h, p, _ := net.SplitHostPort(s.Listener.Addr().String())
	port, _ := strconv.Atoi(p)
	target := Endpoint{"http", port, "/healthz"}
	r := LocalReading{IP: h, Reading: Reading{Options: []Endpoint{target}}}
	if result := r.check(context.Background(), target); result.Code != 302 || result.State != "bad" || calls != 1 {
		t.Fatalf("%+v", result)
	}
	if result := r.check(context.Background(), Endpoint{"http", port, "/ready"}); result.State != "unknown" || calls != 1 {
		t.Fatal("unconfirmed path")
	}
}
