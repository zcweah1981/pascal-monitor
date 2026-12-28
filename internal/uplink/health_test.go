package uplink

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"

	"sync"
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
)

func TestDiskRollback(t *testing.T) {
	calls := make(chan string, 2)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		calls <- string(b)
		if strings.Contains(string(b), "Sources") {
			w.WriteHeader(400)
			return
		}
		io.WriteString(w, `{"Interval":30}`)
	}))
	defer srv.Close()
	c := &Client{id: Identity{Server: srv.URL}, http: srv.Client(), DiskSupported: true, Sources: &agent.DiskSources{Current: agent.DiskUsage{At: 100}}}
	if _, n, _, e := c.Health(t.Context(), struct{ At int }{100}); e != nil || n != 30 || c.DiskSupported {
		t.Fatal(n, e)
	}
	if !strings.Contains(<-calls, "Sources") || <-calls != `{"At":100}` {
		t.Fatal("rollback failed")
	}
}

func TestHealthCutover(t *testing.T) {
	var mu sync.Mutex
	var calls []string
	status := 503
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		b, _ := io.ReadAll(r.Body)
		calls = append(calls, string(b))
		if status != 200 {
			w.WriteHeader(status)
			return
		}
		io.WriteString(w, `{"Watch":["api"],"Interval":30}`)
	}))
	defer srv.Close()
	c := &Client{id: Identity{Server: srv.URL}, http: srv.Client()}
	send := func(at int, limit time.Duration) error {
		ctx, cancel := context.WithTimeout(context.Background(), limit)
		defer cancel()
		_, _, _, e := c.Health(ctx, struct{ At int }{at})
		return e
	}
	if send(10, 250*time.Millisecond) != retry || len(c.health) != 1 {
		t.Fatal("sample not retained")
	}
	mu.Lock()
	status = 200
	mu.Unlock()
	if send(40, 2*time.Second) != nil {
		t.Fatal("reconnect")
	}
	mu.Lock()
	if !slices.Equal(calls, []string{`{"At":10}`, `{"At":10}`, `{"At":40}`}) {
		t.Error(calls)
	}
	status = 403
	mu.Unlock()
	if send(70, time.Second) != denied || len(c.health) != 0 {
		t.Fatal("denial")
	}
	c.health = []queuedSample{{time.Now().Add(-2 * time.Minute), []byte(`{"At":1}`)}}
	mu.Lock()
	status = 200
	mu.Unlock()
	if send(100, time.Second) != nil {
		t.Fatal("recovery")
	}
	mu.Lock()
	defer mu.Unlock()
	if len(calls) != 5 {
		t.Fatal("stale replay")
	}
}
