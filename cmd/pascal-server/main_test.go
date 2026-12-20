package main

import (
	"os"
	"testing"

	"github.com/zcweah1981/pascal-monitor/internal/intake"
)

func TestPrivateListenerAndAdmin(t *testing.T) {
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	for _, args := range [][]string{
		{"serve", "-state", dir, "-listen", "0.0.0.0:0", "-local-http"},
		{"serve", "-state", dir, "-listen", "127.0.0.1:0", "-local-http", "-cert", "ignored"},
		{"invite", "-state", dir, "-host", "only"},
		{"invite", "-state", dir, "-workspace", "../bad", "-host", "lab"},
		{"status", "-state", dir, "-workspace", "studio", "-host", "unknown"},
	} {
		if err := run(args); err == nil {
			t.Fatal("unexpected success", args[0])
		}
	}
	db, err := intake.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Invite("studio", "lab"); err != nil {
		t.Fatal(err)
	}
	if err = run([]string{"revoke", "-state", dir, "-workspace", "studio", "-host", "lab"}); err != nil {
		t.Fatal(err)
	}
	var n int
	if err = db.QueryRow("SELECT count(*) FROM invitations").Scan(&n); err != nil || n != 0 {
		t.Fatal("pending invitation not revoked")
	}
}
