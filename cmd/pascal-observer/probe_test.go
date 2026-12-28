package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHealthSignals(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/ready" {
			t.Error("redirect followed")
		}
		w.Header().Set("Location", "/secret")
		w.WriteHeader(302)
	}))
	defer s.Close()
	v := target{Address: strings.TrimPrefix(s.URL, "http://"), Source: "health_http", Path: "/ready", Plaintext: true, Token: strings.Repeat("0", 64)}
	if m := v.measure(); m.Status == nil || *m.Status != 302 || m.MS == nil {
		t.Fatal(m)
	}
	c := config{Origin: "https://example.com", Seconds: 60, Targets: []target{v}}
	if !c.valid() {
		t.Fatal("invalid health config")
	}
	if v.run(c, true) {
		t.Fatal("redirect passed preflight")
	}
	c.Targets[0].Path = "/misc/ping"
	if !c.valid() {
		t.Fatal("missing ping path")
	}
	for _, path := range []string{"/misc/ping?param=1", "/", "//other", "/ready?token=key", "/../admin", "http://other", "/health#key"} {
		c.Targets[0].Path = path
		if c.valid() {
			t.Fatal(path)
		}
	}
	v.Source = "health_tcp"
	v.Path = ""
	if m := v.measure(); m.Failure != "" || m.MS == nil || m.Status != nil {
		t.Fatal(m)
	}
}
