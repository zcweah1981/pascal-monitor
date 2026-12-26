package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

func TestReceipt(t *testing.T) {
	i := inbox{path: t.TempDir() + "/receipts"}
	for _, body := range []string{"告警 · private", "恢复 · private", "Pascal Monitor · 测试通知"} {
		w := httptest.NewRecorder()
		i.ServeHTTP(w, httptest.NewRequest("POST", "/", strings.NewReader("{\"id\":7,\"message\":\""+body+"\"}")))
		if w.Code != 204 || w.Header().Get("X-Pascal-Receipt") != "7" {
			t.Fatal(w.Code)
		}
	}
	b, e := os.ReadFile(i.path)
	if e != nil || strings.Contains(string(b), "private") || !strings.Contains(string(b), "7 recovery") || !strings.Contains(string(b), "7 test") {
		t.Fatal(e)
	}
	i.path += "/missing"
	w := httptest.NewRecorder()
	i.ServeHTTP(w, httptest.NewRequest("POST", "/", strings.NewReader("{\"id\":7,\"message\":\"alert\"}")))
	if w.Code != 503 || w.Header().Get("X-Pascal-Receipt") != "" {
		t.Fatal(w.Code)
	}
}

func TestRelayReceipt(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer unit" || r.URL.Path != "/api/pascal/v1/relay" {
			w.WriteHeader(401)
			return
		}
		w.Write([]byte("{\"ID\":23,\"Kind\":\"alert\"}"))
	}))
	defer server.Close()
	i := inbox{path: t.TempDir() + "/log"}
	if id, e := i.exchange(server.Client(), server.URL, "unit", 0); id != 23 || e != nil {
		t.Fatal(id, e)
	}
	i.path += "/missing"
	if id, e := i.exchange(server.Client(), server.URL, "unit", 0); id != 0 || e == nil {
		t.Fatal("failed write acknowledged")
	}
}
