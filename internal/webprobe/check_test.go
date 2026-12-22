package webprobe

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestOnlySupportedPublicTargets(t *testing.T) {
	for _, domain := range []string{"localhost", "app.local", "api.internal", "169.254.169.254", "10.0.0.1", "127.1", "010.0.1.1", "foo.example:8080", "a.example/path", "u@host.example", "foo.example#route", "local.onion"} {
		q := Target{Domain: domain, Kind: "http", Scheme: "https"}
		if q.Valid() {
			t.Errorf("invalid target %s", domain)
		}
	}
	for _, q := range []Target{{"ssh", "https", "foo.example"}, {"tls", "http", "foo.example"}, {"http", "file", "foo.example"}} {
		if q.Valid() {
			t.Fatal(q)
		}
	}
	q := Target{"http", "https", "foo.example"}
	if !q.Valid() {
		t.Fatal("rejected public hostname")
	}
	ms, days := 4, 80
	for _, r := range []Result{{Outcome: "ok"}, {Outcome: "dns-ok"}, {Outcome: "http", Code: 200, MS: &ms}, {Outcome: "connect", Code: 204}, {Outcome: "http", Code: 700, MS: &ms, Days: &days}} {
		if r.Valid(q) {
			t.Fatal("invalid result", r)
		}
	}
	if !(Result{Outcome: "http", Code: 200, MS: &ms, Days: &days}).Valid(q) {
		t.Fatal("valid reading")
	}
}

func TestPublicPathNoRedirect(t *testing.T) {
	receiver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/ready" {
			t.Error("unexpected path")
		}
		http.Redirect(w, r, "http://127.0.0.1/private", 302)
	}))
	defer receiver.Close()
	q := Target{"http", "http", strings.TrimPrefix(receiver.URL, "http://")}
	client := receiver.Client()
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	if r := webCheck(context.Background(), q, client, "/ready"); r.Outcome != "blocked" {
		t.Fatal(r)
	}
}
func TestHTTPSAndHTTPFailure(t *testing.T) {
	receiver := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) }))
	defer receiver.Close()
	q := Target{"http", "https", strings.TrimPrefix(receiver.URL, "https://")}
	p := webCheck(context.Background(), q, receiver.Client(), "/")
	if state, _ := p.Describe(q); state != "ok" || p.Days == nil || *p.Days <= 14 || p.MS == nil || p.Code != 200 {
		t.Fatal(p)
	}
	plain := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(503) }))
	defer plain.Close()
	q.Scheme = "http"
	q.Domain = strings.TrimPrefix(plain.URL, "http://")
	p = webCheck(context.Background(), q, plain.Client(), "/")
	if state, _ := p.Describe(q); state != "bad" || p.Code != 503 || p.Days != nil {
		t.Fatal(p)
	}
}
