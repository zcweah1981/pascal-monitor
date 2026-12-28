package uplink

import (
	"context"
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
	"github.com/zcweah1981/pascal-monitor/internal/intake"
)

func TestPairReconnectAndRevoke(t *testing.T) {
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	db, err := intake.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var beats atomic.Int32
	handler := db.Handler()
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "heartbeat") && beats.Add(1) == 1 {
			w.WriteHeader(503)
			return
		}
		handler.ServeHTTP(w, r)
	}))
	defer server.Close()
	path := filepath.Join(dir, "device")
	ca := filepath.Join(dir, "cert")
	if err = os.WriteFile(ca, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: server.Certificate().Raw}), 0600); err != nil {
		t.Fatal(err)
	}
	code, err := db.Invite("docs", "host")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 7*time.Second)
	defer cancel()
	pair := func(origin string) error { return Pair(ctx, path, origin, "host", ca, strings.NewReader(code)) }
	if pair("http://localhost") == nil || pair(server.URL+"/unexpected") == nil {
		t.Fatal("invalid URL accepted")
	}
	if err = pair(server.URL); err != nil {
		t.Fatal(err)
	}
	if pair(server.URL) == nil {
		t.Fatal("overwrote identity")
	}
	c, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	var log strings.Builder
	// The database commit can precede receipt of the HTTP response. Wait for
	// the client acknowledgement before cancelling its request.
	err = c.RunReady(ctx, func() discovery.Snapshot {
		return discovery.Snapshot{Host: "host", Version: 1, Docker: "unchecked", Proxy: "unchecked", CollectedAt: time.Now()}
	}, &log, cancel)
	status, statusErr := db.Status("docs", "host", 0)
	if statusErr != nil || status.Revision != 1 || status.State != "online" {
		t.Fatal("snapshot missing after reconnect")
	}
	if err != nil || beats.Load() != 2 || !strings.Contains(log.String(), "reconnected") {
		t.Fatal("retry failed")
	}
	if strings.Contains(log.String(), code) || strings.Contains(log.String(), c.id.Token) {
		t.Fatal("credential logged")
	}
	if err = db.Revoke("docs", "host"); err != nil {
		t.Fatal(err)
	}
	if c.Run(context.Background(), nil, &log) != denied {
		t.Fatal("revocation ignored")
	}
}
