package intake

import (
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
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
	srv := httptest.NewTLSServer(db.Handler())
	defer srv.Close()
	cmd := exec.CommandContext(t.Context(), "node", filepath.Join("tests", "rescan.browser.cjs"))
	cmd.Dir = filepath.Join("..", "..")
	cmd.Stdin = strings.NewReader(srv.URL + "\n" + code + "\n")
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	if e = cmd.Run(); e != nil {
		t.Fatal(e)
	}
}
