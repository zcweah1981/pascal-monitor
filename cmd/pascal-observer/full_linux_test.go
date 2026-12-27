package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"

	"github.com/zcweah1981/pascal-monitor/internal/business"
)

// Run with TMPDIR on a dedicated small tmpfs. Never fill a host volume.
func TestPrivateBufferFull(t *testing.T) {
	if os.Getenv("PASCAL_TEST_FULL") != "1" {
		t.Skip("requires isolated tmpfs")
	}
	dir := t.TempDir()
	var fs syscall.Statfs_t
	if err := syscall.Statfs(dir, &fs); err != nil || fs.Type != 0x01021994 || fs.Blocks*uint64(fs.Bsize) > 256<<10 {
		t.Fatal("require tmpfs <=256 KiB")
	}
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	v := target{Token: strings.Repeat("a", 64), Source: "health_tcp"}
	read := func() *spool {
		q, err := v.openSpool(dir, "https://localhost")
		if err != nil {
			t.Fatal(err)
		}
		return q
	}
	ms := int64(3)
	obs := func(n int64) business.Observation {
		return business.Observation{Run: n, Sample: business.Sample{MS: &ms}}
	}
	q := read()
	if err := q.push(obs(60)); err != nil {
		t.Fatal(err)
	}
	pad := filepath.Join(dir, "pad")
	if err := os.WriteFile(pad, make([]byte, 260<<10), 0600); !errors.Is(err, syscall.ENOSPC) {
		t.Fatal(err)
	}
	if err := q.push(obs(120)); !errors.Is(err, syscall.ENOSPC) {
		t.Fatal(err)
	}
	if _, err := os.Stat(q.path + ".new"); !os.IsNotExist(err) {
		t.Fatal("partial file")
	}
	restart := read()
	if len(restart.Pending) != 1 || restart.Pending[0].Run != 60 {
		t.Fatal("damaged committed sample")
	}
	if err := os.Remove(pad); err != nil {
		t.Fatal(err)
	}
	if err := restart.push(obs(180)); err != nil {
		t.Fatal(err)
	}
	got := read().Pending
	if len(got) != 2 || got[0].Run != 60 || got[1].Run != 180 {
		t.Fatal("invalid recovery or invented sample")
	}
}
