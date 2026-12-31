package intake

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// This opt-in test boots only the embedded console and an empty loopback
// store. It never uses a configured deployment or the user's browser profile.
func TestRescanBrowser(t *testing.T) {
	if os.Getenv("PASCAL_BROWSER") != "1" {
		t.Skip("set PASCAL_BROWSER=1 with Chrome and Playwright installed")
	}
	if _, e := os.Stat(filepath.Join("web", "app.js")); e != nil {
		t.Fatal("build the console first")
	}
	dir := t.TempDir()
	if e := os.Chmod(dir, 0700); e != nil {
		t.Fatal(e)
	}
	db, e := contractStore(t, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	code, e := db.OwnerCode("admin", "复扫验收", false)
	if e != nil {
		t.Fatal(e)
	}
	// This clock belongs only to the disposable browser fixture.
	var expired atomic.Bool
	db.now = func() time.Time {
		if expired.Load() {
			return time.Now().Add(sessionLife)
		}
		return time.Now()
	}
	mux := http.NewServeMux()
	mux.Handle("/", db.Handler())
	if os.Getenv("PM_DESK_FLOW") == "1" {
		db.channelKey = make([]byte, 32)
		db.hostingClient.Transport = deskTransport{&platformTransport{t: t, status: 200}}
	}
	if os.Getenv("PM_HOSTED_FLOW") == "1" {
		db.channelKey = make([]byte, 32)
		db.hostingClient.Transport = &platformTransport{t: t, status: 200,
			domains: `{"domains":[{"name":"pine.example","verified":true},{"name":"shop.example","verified":true}]}`}
	}
	if os.Getenv("PM_JOB_FLOW") == "1" || os.Getenv("PM_METRIC_FLOW") == "1" {
		var space string
		if e = db.QueryRow("SELECT id FROM spaces").Scan(&space); e != nil {
			t.Fatal(e)
		}
		received := make(chan int64, 10)
		receiver := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var msg struct{ ID int64 }
			if json.NewDecoder(r.Body).Decode(&msg) != nil || msg.ID < 1 {
				w.WriteHeader(400)
				return
			}
			select {
			case received <- msg.ID:
				w.Header().Set("X-Pascal-Receipt", strconv.FormatInt(msg.ID, 10))
				w.WriteHeader(204)
			default:
				t.Error("unexpected duplicate deliveries")
				w.WriteHeader(503)
			}
		}))
		defer receiver.Close()
		original := http.DefaultTransport
		http.DefaultTransport = receiver.Client().Transport
		defer func() { http.DefaultTransport = original }()
		db.channels = map[string]channels{space: {Webhook: receiver.URL}}
		mux.HandleFunc("POST /test/deliver", func(w http.ResponseWriter, r *http.Request) {
			db.deliver(r.Context())
			select {
			case id := <-received:
				json.NewEncoder(w).Encode(id)
			default:
				w.WriteHeader(204)
			}
		})
	}
	if os.Getenv("PM_BRIEF_OVERFLOW") == "1" {
		mux.HandleFunc("POST /test/overflow", func(w http.ResponseWriter, r *http.Request) {
			if err := seedBriefOverflow(db); err != nil {
				t.Error(err)
				w.WriteHeader(http.StatusInternalServerError)
				return
			}
			w.WriteHeader(http.StatusNoContent)
		})
	}
	mux.HandleFunc("POST /test/advance-session", func(w http.ResponseWriter, r *http.Request) {
		expired.Store(true)
		w.WriteHeader(http.StatusNoContent)
	})
	srv := httptest.NewTLSServer(mux)
	defer srv.Close()
	cmd := exec.CommandContext(t.Context(), "node", filepath.Join("tests", "rescan.browser.cjs"))
	cmd.Dir = filepath.Join("..", "..")
	cmd.Env = append(os.Environ(), "PM_LOCAL_CLOCK=1")
	cmd.Stdin = strings.NewReader(srv.URL + "\n" + code + "\n")
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if e = cmd.Run(); e != nil {
		t.Fatal(e)
	}
}
