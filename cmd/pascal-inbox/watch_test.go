package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestIndependentOutage(t *testing.T) {
	ok := true
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/ready" {
			w.WriteHeader(404)
			return
		}
		if ok {
			w.Write([]byte("{\"status\":\"ready\",\"service\":\"Pascal Monitor\"}"))
		} else {
			w.Write([]byte("maintenance"))
		}
	}))
	defer srv.Close()
	dir := t.TempDir()
	tick := func() {
		t.Helper()
		if err := watchStep(dir, ready(srv.Client(), srv.URL)); err != nil {
			t.Fatal(err)
		}
	}
	tick()
	ok = false
	tick()
	tick()
	ok = true
	tick()
	ok = false
	for range 5 {
		tick()
	}
	ok = true
	tick()
	tick()
	tick()
	b, e := os.ReadFile(dir + "/events")
	if e != nil || strings.Count(string(b), "down") != 1 || strings.Count(string(b), "recovered") != 1 {
		t.Fatal(string(b), e)
	}
	srv.Close()
	if ready(srv.Client(), srv.URL) {
		t.Fatal("unreachable reported healthy")
	}
}
