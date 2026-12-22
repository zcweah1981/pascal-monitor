package webprobe

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestAssertions(t *testing.T) {
	for _, c := range []struct {
		code, want                 int
		body, match, state, reason string
	}{
		{200, 200, "ready", "ready", "ok", "200"},
		{200, 200, "private", "ready", "bad", "内容"},
		{503, 200, "private", "ready", "bad", "503"},
		{404, 404, "", "", "ok", "404"},
		{200, 0, strings.Repeat("a", 65536) + "ready", "ready", "bad", "内容"},
		{200, 0, "slow", "ready", "bad", "超时"},
	} {
		s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if c.body == "slow" {
				<-r.Context().Done()
				return
			}
			w.WriteHeader(c.code)
			w.Write([]byte(c.body))
		}))
		q := Target{"http", "http", strings.TrimPrefix(s.URL, "http://")}
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		if c.body == "slow" {
			cancel()
			ctx, cancel = context.WithTimeout(context.Background(), 50*time.Millisecond)
		}
		r := checkResponse(ctx, q, s.Client(), "/", Assertion{c.want, c.match})
		cancel()
		s.Close()
		state, text := r.Describe(q)
		if state != c.state || !strings.Contains(text, c.reason) || strings.Contains(text, "private") || strings.Contains(text, "ready") {
			t.Fatal(state, text)
		}
	}
}
