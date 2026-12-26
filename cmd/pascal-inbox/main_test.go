package main

import (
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
