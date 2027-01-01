package webprobe

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestGatewayHint(t *testing.T) {
	const ref = "abcdefghijklmnopqrst"
	s := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Vercel-Id", "private")
		h.Set("Sb-Project-Ref", ref)
		h.Set("Sb-Gateway-Version", "1")
		h.Set("Cf-Ray", "private")
		if r.URL.Path != "/ambiguous" {
			h.Set("X-Vercel-Cache", "MISS")
		}
		if r.URL.Path != "/missing" {
			h.Set("Sb-Request-Id", "private")
		}
		if r.URL.Path == "/duplicate" {
			h.Add("Sb-Project-Ref", ref)
		}
		if r.URL.Path == "/error" {
			w.WriteHeader(503)
		}
	}))
	defer s.Close()
	for _, path := range []string{"/", "/missing", "/duplicate", "/error", "/ambiguous"} {
		a := webCheck(t.Context(), Target{"http", "https", s.Listener.Addr().String()}, s.Client(), path)
		raw, _ := json.Marshal(a)
		if (a.GatewayRef == ref) != (path == "/") || strings.Contains(string(raw), ref) || strings.Contains(string(raw), "private") {
			t.Fatal(path)
		}
	}
}

func TestCallEvidence(t *testing.T) {
	var last string
	s := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := r.Header.Get("Pascal-Probe")
		if len(id) != 32 {
			t.Error("missing challenge")
		}
		if last == "" {
			last = fmt.Sprintf("%x 503", sha256.Sum256([]byte(id+"\ngateway.example/check\napi.example/login")))
		}
		w.Header().Set("Pascal-Call", last)
		w.WriteHeader(503)
	}))
	defer s.Close()
	run := func() Result {
		return webCheck(t.Context(), Target{"http", "https", s.Listener.Addr().String()}, s.Client(), "/check")
	}
	a := run()
	if a.Code != 503 || a.CallStatus("gateway.example/check", "api.example/login") != 503 || a.CallStatus("other.example", "api.example/login") != 0 || run().CallStatus("gateway.example/check", "api.example/login") != 0 {
		t.Fatal("endpoint or replay mismatch")
	}
	raw, _ := json.Marshal(a)
	if strings.Contains(string(raw), last[:64]) || strings.Contains(string(raw), a.probeID) {
		t.Fatal("probe metadata leaked")
	}
}

func TestResponseVia(t *testing.T) {
	h := http.Header{"X-Vercel-Id": {"private"}}
	if responseVia(h) != "vercel" {
		t.Fatal("not recognized")
	}
	h.Set("CF-Ray", "other")
	if responseVia(h) != "" {
		t.Fatal("ambiguous")
	}
}

func TestRedirectPathOnly(t *testing.T) {
	for _, loc := range []string{"/login?next=/", "//elsewhere.example/login", "/admin", "/login#fragment", "https://elsewhere.example/login"} {
		srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/" {
				t.Error("followed redirect")
			}
			w.Header().Set("Location", loc)
			w.WriteHeader(302)
		}))
		client := srv.Client()
		client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
		q := Target{"http", "https", srv.Listener.Addr().String()}
		result := checkResponse(context.Background(), q, client, "/", Assertion{302, "path:/login"})
		srv.Close()
		state, _ := result.Describe(q)
		if (state == "ok") != (loc == "/login?next=/") || result.TLSExpires == 0 || result.Days == nil {
			t.Fatal(loc, result)
		}
	}
	for _, a := range []Assertion{{302, ""}, {302, "path://target"}, {307, "path:/login?token=x"}, {302, "path:"}} {
		if a.Valid() {
			t.Fatal(a)
		}
	}
}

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

func TestUnconfirmedEntrances(t *testing.T) {
	for _, code := range []int{302, 307} {
		for _, location := range []string{"/home", "/login?next=private", "https://elsewhere.example/", "/"} {
			srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/" {
					t.Error("unexpected follow")
				}
				w.Header().Set("Location", location)
				w.WriteHeader(code)
			}))
			client := srv.Client()
			client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
			q := Target{"http", "https", srv.Listener.Addr().String()}
			result := webCheck(context.Background(), q, client, "/")
			srv.Close()
			state, text := result.Describe(q)
			if state != "unknown" || result.redirectStatus != code || strings.Contains(text, "private") {
				t.Fatal(code, location, result, text)
			}
		}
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
	r := webCheck(context.Background(), q, client, "/ready")
	state, text := r.Describe(q)
	if r.Outcome != "blocked" || !r.Valid(q) || state != "unknown" || !strings.Contains(text, "HTTP 302") || strings.Contains(text, "private") {
		t.Fatal(r, text)
	}
	if _, previous := (Result{Outcome: "blocked"}).Describe(q); strings.Contains(previous, "302") {
		t.Fatal("remote result inferred local evidence")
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

func TestPathScopeAndDistinctReadings(t *testing.T) {
	j := Job{Target: Target{"http", "https", "app.example/Status/live"}}
	j.SplitName()
	if !j.Valid() || j.Scope() != "https://app.example/Status/live" || j.Domain != "app.example" {
		t.Fatal("scope mismatch")
	}
	for _, path := range []string{"/", "//other", "/a/./b", "/a/..", "/a?b", "/a#b", "/%2E", "/a b", "/" + strings.Repeat("a", 256)} {
		other := j
		other.Path = path
		if other.Valid() {
			t.Errorf("accepted %q", path)
		}
	}
	for _, kind := range []string{"dns", "tls"} {
		other := j
		other.Kind = kind
		if other.Valid() {
			t.Error("non HTTP path")
		}
	}
	receiver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" {
			w.WriteHeader(200)
			return
		}
		if r.URL.Path != j.Path {
			t.Error("unexpected target")
		}
		w.WriteHeader(503)
	}))
	defer receiver.Close()
	target := Target{"http", "http", strings.TrimPrefix(receiver.URL, "http://")}
	if webCheck(context.Background(), target, receiver.Client(), "/").Code != 200 || webCheck(context.Background(), target, receiver.Client(), j.Path).Code != 503 {
		t.Fatal("path result lost")
	}
}

func TestExpectedPermanentRedirect(t *testing.T) {
	a := Assertion{Status: 308, Contains: "https://shop.example/"}
	if !a.Valid() {
		t.Fatal("expected https target")
	}
	for _, u := range []string{"", "http://shop.example/", "https://127.0.0.1/", "https://site.example:123/", "https://shop.example/?token=x", "https://user@shop.example/"} {
		if (Assertion{Status: 301, Contains: u}).Valid() {
			t.Fatal(u)
		}
	}
	receiver := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, "https://different.example/", 308) }))
	defer receiver.Close()
	client := receiver.Client()
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	q := Target{"http", "http", strings.TrimPrefix(receiver.URL, "http://")}
	if r := checkResponse(context.Background(), q, client, "/", a); r.Outcome != "location" {
		t.Fatal(r)
	}
}

func TestPinnedLoginRedirect(t *testing.T) {
	for _, rule := range []Assertion{{307, "/station/login"}, {301, "https://shop.example/ 307 /station/login"}} {
		if !rule.Valid() {
			t.Fatal(rule)
		}
	}
	for _, v := range []string{"//private.example/", "/../x", "/a?token=x", "https://shop.example/ 307 //other.example/", "https://shop.example/ 307 /a 307 /b", "https://shop.example/ 307 "} {
		if (Assertion{307, v}).Valid() {
			t.Fatal(v)
		}
	}
}

func TestHomepageNegotiatesHTML(t *testing.T) {
	s := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.Contains(r.Header.Get("Accept"), "text/html") {
			w.WriteHeader(503)
		}
	}))
	defer s.Close()
	q := Target{Kind: "http", Scheme: "https", Domain: strings.TrimPrefix(s.URL, "https://")}
	for _, path := range []string{"/", "/ready"} {
		r := checkMethod(t.Context(), q, s.Client(), path, Assertion{}, "")
		if (path == "/" && r.Code != 200) || (path == "/ready" && r.Code != 503) {
			t.Fatal(path, r)
		}
	}
}
