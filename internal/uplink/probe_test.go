package uplink

import (
	"context"
	"encoding/json"
	"encoding/pem"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/webprobe"
)

func TestProbeCredentialAndLocalScope(t *testing.T) {
	dir := t.TempDir()
	if e := os.Chmod(dir, 0700); e != nil {
		t.Fatal(e)
	}
	path := filepath.Join(dir, "probe.json")
	ca := filepath.Join(dir, "ca.pem")
	code := strings.Repeat("a", 64)
	key := strings.Repeat("b", 64)
	var paired, polls atomic.Int32
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/pascal/v1/probe-pair":
			if r.Header.Get("Authorization") != "Bearer "+code {
				t.Error("wrong code")
			}
			paired.Add(1)
			json.NewEncoder(w).Encode(map[string]string{"token": key})
		case "/ready":
			if r.Header.Get("Authorization") != "" {
				t.Error("credential on readiness request")
			}
			io.WriteString(w, `{"service":"Pascal Monitor","status":"ready"}`)
		case "/api/pascal/v1/probe-pull":
			if r.Header.Get("Authorization") != "Bearer "+key {
				t.Error("wrong credential")
			}
			var beat webprobe.Heartbeat
			if json.NewDecoder(r.Body).Decode(&beat) != nil || beat.Control != "ready" {
				t.Error("control check")
			}
			if polls.Add(1) == 1 {
				w.WriteHeader(503)
				return
			}
			json.NewEncoder(w).Encode(webprobe.Batch{Jobs: []webprobe.Job{{Lease: code, Target: webprobe.Target{Domain: "outside.example", Scheme: "https", Kind: "dns"}}}})
		default:
			t.Error("unexpected request")
		}
	}))
	defer server.Close()
	if err := os.WriteFile(ca, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: server.Certificate().Raw}), 0600); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()
	for _, domains := range []string{"", "127.0.0.1", "demo.local", "*.example", "www.example,other:80", "https://app.example/a?token", "https://app.example/../b", "app.example/path", "https://app.example/", "https://app.example:8080/a", "http://app.local/status"} {
		if PairProbe(ctx, path, server.URL, "edge", ca, domains, strings.NewReader(code)) == nil {
			t.Fatal("unbounded probe")
		}
	}
	if err := PairProbe(ctx, path, server.URL, "edge", ca, "app.example", strings.NewReader(code)); err != nil {
		t.Fatal(err)
	}
	if paired.Load() != 1 {
		t.Fatal("contacted server before validation")
	}
	c, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	if c.Disconnect(ctx) != invalid {
		t.Fatal("crossed into device transport")
	}
	var diag strings.Builder
	err = c.RunProbe(ctx, &diag)
	if err != invalid || polls.Load() != 2 || strings.Contains(diag.String(), key) || strings.Contains(diag.String(), code) {
		t.Fatal("allowlist and retry", err, polls.Load())
	}
}

func TestProbePathRequiresExactLocalApproval(t *testing.T) {
	for _, tc := range []struct {
		local, scheme, path string
		paths               bool
	}{
		{"app.example", "https", "/health", false},
		{"https://app.example/health", "https", "/other", true},
		{"https://app.example/health", "http", "/health", true},
		{"https://app.example/health", "https", "", true},
	} {
		srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch r.URL.Path {
			case "/ready":
				io.WriteString(w, `{"Service":"Pascal Monitor","Status":"ready"}`)
			case "/api/pascal/v1/probe-pull":
				var h webprobe.Heartbeat
				if json.NewDecoder(r.Body).Decode(&h) != nil || h.Paths != tc.paths {
					t.Error("unexpected capability")
				}
				json.NewEncoder(w).Encode(webprobe.Batch{Jobs: []webprobe.Job{{Lease: strings.Repeat("a", 64), Target: webprobe.Target{Kind: "http", Scheme: tc.scheme, Domain: "app.example"}, Path: tc.path}}})
			default:
				t.Error("unexpected report")
			}
		}))
		c := Client{id: Identity{Domains: []string{tc.local}, Server: srv.URL}, http: srv.Client()}
		_, err := c.probeRound(t.Context())
		srv.Close()
		if err != invalid {
			t.Fatal("unapproved path", err)
		}
	}
}
