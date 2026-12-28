package intake

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"sync/atomic"
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/operations"
	"github.com/zcweah1981/pascal-monitor/internal/uplink"
)

func TestPersistentHealth(t *testing.T) {
	if dir := os.Getenv("PASCAL_RESTART_LAB"); dir != "" {
		var in struct {
			Credential []byte
			At         int64
		}
		if json.NewDecoder(os.Stdin).Decode(&in) != nil {
			t.Fatal("stdin")
		}
		c, e := uplink.FromCredential(in.Credential)
		if e != nil {
			t.Fatal(e)
		}
		keys, e := c.Resume(dir)
		if e != nil || !slices.Contains(keys, "lab/systemd/worker.service") {
			t.Fatal("missing watch")
		}
		_, _, _, e = c.Health(context.Background(), operations.Health{At: in.At, Version: secret(), Arch: "amd64", Containers: map[string]agent.Reading{"lab/systemd/worker.service": {State: "failed"}}})
		if e == nil {
			t.Fatal("expected offline")
		}
		return
	}
	db := fleetStore(t)
	now := time.Now().Unix() - 26*3600
	db.now = func() time.Time { return time.Unix(now, 0) }
	token, s := scanDevice(t, db, "a", "lab")
	s.Version, s.Systemd, s.Units = 4, "ok", []string{"worker.service"}
	confirmScan(t, db, scanDraft(t, db, token, s, 0))
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	var mode atomic.Int32
	handler := db.Handler()
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if mode.Load() == 1 {
			w.WriteHeader(503)
			return
		}
		if mode.Load() == 2 && r.URL.Path == "/api/pascal/v1/health-history" {
			handler.ServeHTTP(httptest.NewRecorder(), r)
			w.WriteHeader(503)
			return
		}
		handler.ServeHTTP(w, r)
	}))
	defer srv.Close()
	key := "lab/systemd/worker.service"
	raw, _ := json.Marshal(uplink.Identity{Server: srv.URL, Host: "lab", Token: token, CA: pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: srv.Certificate().Raw})})
	client := func(cached bool) *uplink.Client {
		c, e := uplink.FromCredential(raw)
		if e != nil {
			t.Fatal(e)
		}
		watch, e := c.Resume(dir)
		if e != nil || (len(watch) > 0) != cached {
			t.Fatal(e, watch)
		}
		return c
	}
	c := client(false)
	send := func(state string) {
		_, _, _, e := c.Health(context.Background(), operations.Health{At: now, Version: secret(), Arch: "amd64", Containers: map[string]agent.Reading{key: {State: state}}})
		if (e != nil) != (mode.Load() == 1) {
			t.Fatal(e)
		}
	}
	now += 30
	send("active")
	mode.Store(1)
	// Simulate 24 hours at the longest supported interval, including a process restart.
	for i := 0; i < 287; i++ {
		now += 300
		send("failed")
	}
	now += 300
	child := exec.Command(os.Args[0], "-test.run=^TestPersistentHealth$")
	child.Env = append(os.Environ(), "PASCAL_RESTART_LAB="+dir)
	data, _ := json.Marshal(struct {
		Credential []byte
		At         int64
	}{raw, now})
	child.Stdin = bytes.NewReader(data)
	if out, e := child.CombinedOutput(); e != nil {
		t.Fatal(e, string(out))
	}
	c = client(true)
	now += 30
	mode.Store(2)
	send("active")
	scanCount(t, db, 14, "SELECT count(*) FROM samples WHERE resource='lab/systemd/worker.service'")
	c = client(true)
	mode.Store(0)
	for range 24 {
		now += 30
		send("active")
	}
	scanCount(t, db, 314, "SELECT count(*) FROM samples WHERE resource='lab/systemd/worker.service'")
	scanCount(t, db, 0, "SELECT count(*) FROM incidents WHERE resource='lab/systemd/worker.service'")
	if files, _ := filepath.Glob(filepath.Join(dir, "*.sample")); len(files) != 0 {
		t.Fatal("queue not drained", len(files))
	}
	var b []byte
	if e := db.QueryRow("SELECT health FROM telemetry WHERE host='lab'").Scan(&b); e != nil {
		t.Fatal(e)
	}
	var h operations.Health
	if json.Unmarshal(b, &h) != nil || h.At != now {
		t.Fatal("stale telemetry")
	}
}
