package intake

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

func TestReadiness(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, err := contractStore(t, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	handler := db.Handler()
	check := func(path string, code int, body string) {
		t.Helper()
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != code || w.Body.String() != body || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s: got %d %q", path, w.Code, w.Body.String())
		}
	}
	check("/", 200, `{"service":"Pascal Monitor","status":"ready"}`)
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, httptest.NewRequest("GET", "/admin", nil))
	if w.Code != 404 {
		t.Fatal("unexpected catch-all route")
	}
	db.Close()
	check("/", 503, "")
}

func TestLifecycle(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	now := time.Now().UTC()
	open := func() *Store {
		db, err := contractStore(t, dir)
		if err != nil {
			t.Fatal(err)
		}
		db.now = func() time.Time { return now }
		return db
	}
	db := open()
	defer func() { db.Close() }()
	request := func(op, token string, data any) (int, []byte) {
		raw, _ := json.Marshal(data)
		req := httptest.NewRequest("POST", "https://lab/api/pascal/v1/"+op, bytes.NewReader(raw))
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		db.Handler().ServeHTTP(w, req)
		return w.Code, w.Body.Bytes()
	}
	call := func(status int, op, token string, data any) []byte {
		t.Helper()
		got, body := request(op, token, data)
		if got != status {
			t.Fatalf("%s: got %d want %d", op, got, status)
		}
		return body
	}
	invite := func(space string) string {
		code, err := db.Invite(space, "lab")
		if err != nil {
			t.Fatal(err)
		}
		return code
	}
	pair := func(code string) string {
		var res struct{ Token string }
		if json.Unmarshal(call(200, "pair", code, map[string]string{"host": "lab"}), &res) != nil || res.Token == "" {
			t.Fatal("missing identity")
		}
		return res.Token
	}
	bad := invite("a")
	now = now.Add(6 * time.Minute)
	call(401, "pair", bad, map[string]string{"host": "lab"})
	code := invite("a")
	call(401, "pair", code, map[string]string{"host": "other"})
	token := pair(code)
	call(401, "pair", code, map[string]string{"host": "lab"})
	call(401, "heartbeat", code, nil)
	call(401, "heartbeat", "", nil)
	call(200, "heartbeat", token, nil)
	other := pair(invite("b"))
	call(400, "snapshots", token, map[string]string{"workspace": "b"})
	snap := discovery.Snapshot{Version: 2, Host: "lab", Docker: "ok", Proxy: "ok", CollectedAt: now,
		Services: []discovery.Service{{Name: "web", Instance: "old", Project: "docs", Service: "web", Slot: 1, State: "running", Networks: []string{"net"}}, {Name: "edge", Instance: "proxy", State: "running", Networks: []string{"net"}}},
		Routes:   []discovery.Route{{Domain: "docs.example", Proxy: "edge", Bindings: []discovery.Binding{{Upstream: "web"}}}}}
	snap.Host = "other"
	call(403, "snapshots", token, snap)
	snap.Host = "lab"
	call(200, "snapshots", token, snap)
	call(200, "snapshots", token, snap)
	lookup := func(space string, rev int) Status {
		s, err := db.Status(space, "lab", rev)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	if got := lookup("a", 0); got.State != "online" || got.Revision != 1 || len(got.Topology.Edges) != 3 {
		t.Fatal("missing topology")
	}
	if lookup("b", 0).Revision != 0 {
		t.Fatal("cross-workspace result")
	}
	previous := snap.CollectedAt
	now = now.Add(time.Second)
	snap.CollectedAt = now
	call(200, "snapshots", token, snap)
	if lookup("a", 0).Revision != 1 {
		t.Fatal("unchanged scan duplicated")
	}
	snap.Services[0].Instance = "replacement"
	call(409, "snapshots", token, snap)
	now = now.Add(time.Second)
	snap.CollectedAt = now
	call(200, "snapshots", token, snap)
	snap.CollectedAt = previous
	call(409, "snapshots", token, snap)
	db.Close()
	db = open()
	if got := lookup("a", 0); got.Revision != 2 || got.Topology.Candidates[0].Instance != "replacement" || lookup("a", 1).Topology.Candidates[0].Instance != "old" {
		t.Fatal("history lost")
	}
	now = now.Add(91 * time.Second)
	if lookup("a", 0).State != "offline" {
		t.Fatal("missing timeout")
	}
	call(200, "heartbeat", token, nil)
	if lookup("a", 0).State != "online" {
		t.Fatal("not reconnected")
	}
	if err := db.Revoke("a", "lab"); err != nil {
		t.Fatal(err)
	}
	call(401, "heartbeat", token, nil)
	call(401, "snapshots", token, snap)
	call(200, "heartbeat", other, nil)
	replacement := pair(invite("a"))
	call(200, "disconnect", token, nil)
	call(200, "heartbeat", replacement, nil)
	call(200, "disconnect", replacement, nil)
	call(200, "disconnect", replacement, nil)
	call(401, "heartbeat", replacement, nil)
	call(200, "heartbeat", other, nil)
	call(401, "heartbeat", token, nil)
	if lookup("a", 0).Revision != 2 {
		t.Fatal("repair erased topology")
	}

	snap = discovery.Snapshot{Host: "lab", Version: 1, CollectedAt: now, Docker: "denied", Proxy: "unchecked"}
	call(200, "snapshots", other, snap)
	snap.CollectedAt = now.Add(-10 * time.Minute)
	call(409, "snapshots", other, snap)
	snap.CollectedAt = now.Add(time.Minute)
	call(409, "snapshots", other, snap)
	if lookup("b", 0).Topology.Docker != "denied" || lookup("a", 0).Revision != 2 {
		t.Fatal("scope or permission lost")
	}
	race := invite("race")
	var group sync.WaitGroup
	results := make(chan int, 2)
	for range 2 {
		group.Add(1)
		go func() {
			defer group.Done()
			status, _ := request("pair", race, map[string]string{"host": "lab"})
			results <- status
		}()
	}
	group.Wait()
	if <-results+<-results != 601 {
		t.Fatal("pairing was not atomic")
	}

	db.Close()
	file := filepath.Join(dir, "intake.sqlite")
	if db.postgres {
		db = open()
		scanCount(t, db, 0, "SELECT count(*) FROM devices WHERE octet_length(credential)<>32")
		dst := filepath.Join(t.TempDir(), "from-postgres")
		if db.loadKey(dir) != nil || db.Backup(t.Context(), dst) != nil {
			t.Fatal("postgres backup")
		}
		file = filepath.Join(dst, "intake.sqlite")
		db.Close()
	}
	data, err := os.ReadFile(file)
	if err != nil || bytes.Contains(data, []byte(token)) || bytes.Contains(data, []byte(other)) || bytes.Contains(data, []byte(code)) {
		t.Fatal("unsafe database")
	}
	backup := t.TempDir()
	if err = os.Chmod(backup, 0700); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(backup, "intake.sqlite"), data, 0600); err != nil {
		t.Fatal(err)
	}
	copyDB, err := Open(backup)
	if err != nil {
		t.Fatal(err)
	}
	restored, err := copyDB.Status("a", "lab", 1)
	if err != nil || restored.Topology.Candidates[0].Instance != "old" {
		t.Fatal("restore failed")
	}
	if _, err = copyDB.Exec("PRAGMA user_version=13"); err != nil {
		t.Fatal(err)
	}
	copyDB.Close()
	if future, err := Open(backup); err == nil {
		future.Close()
		t.Fatal("future schema accepted")
	}
}
