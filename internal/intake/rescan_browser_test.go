package intake

import (
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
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
