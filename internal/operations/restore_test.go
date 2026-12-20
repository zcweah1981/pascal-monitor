package operations

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestIsolatedRestore(t *testing.T) {
	p := setup(t)
	call := func(args ...string) Result { return execute(context.Background(), p, args, nil) }
	src := filepath.Join(p.Backup["docs"], "notes")
	if err := os.Mkdir(src, 0700); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(src, "a.txt")
	write := func(value string) {
		if err := os.WriteFile(file, []byte(value), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write("old")
	b := call("backup", "docs", "--confirm", call("backup", "docs").Confirm)
	if b.Status != "completed" {
		t.Fatal(b)
	}
	write("live")
	if r := call("restore", "docs", b.Digest); r.Status != "rejected" {
		t.Fatal(r)
	}
	p.Restore = map[string]bool{"docs": true}
	plan := call("restore", "docs", b.Digest)
	if plan.Status != "preview" || plan.Files != 1 || plan.Bytes != 3 || plan.Output != "" {
		t.Fatal(plan)
	}
	if r := call("restore", "docs", b.Digest, "--confirm", b.Confirm); r.Status != "rejected" {
		t.Fatal(r)
	}
	r := call("restore", "docs", b.Digest, "--confirm", plan.Confirm)
	if r.Status != "completed" || r.Output == "" {
		t.Fatal(r)
	}
	for path, expected := range map[string]string{file: "live", filepath.Join(p.State, r.Output, "notes", "a.txt"): "old"} {
		if data, err := os.ReadFile(path); err != nil || string(data) != expected {
			t.Fatal(path, err)
		}
	}
	if err := os.WriteFile(archiveName(p.State, "docs", b.Digest), []byte("broken"), 0600); err != nil {
		t.Fatal(err)
	}
	if r := call("restore", "docs", b.Digest, "--confirm", plan.Confirm); r.Status != "rejected" {
		t.Fatal(r)
	}
}

func TestUnsafeRestore(t *testing.T) {
	p := setup(t)
	p.Restore = map[string]bool{"docs": true}
	for _, h := range []tar.Header{{Name: "../escape"}, {Name: "/etc/file"}, {Name: "link", Typeflag: tar.TypeSymlink, Linkname: "../x"}, {Name: "link", Typeflag: tar.TypeLink, Linkname: "x"}, {Name: "a/b"}, {Name: "a\\b"}, {Name: "a", Typeflag: tar.TypeFifo}} {
		var buf bytes.Buffer
		gz := gzip.NewWriter(&buf)
		w := tar.NewWriter(gz)
		if err := w.WriteHeader(&h); err != nil {
			t.Fatal(err)
		}
		if w.Close() != nil || gz.Close() != nil {
			t.Fatal("test archive")
		}
		digest := fmt.Sprintf("%x", sha256.Sum256(buf.Bytes()))
		if err := os.WriteFile(archiveName(p.State, "docs", digest), buf.Bytes(), 0600); err != nil {
			t.Fatal(err)
		}
		if r := execute(context.Background(), p, []string{"restore", "docs", digest}, nil); r.Status != "rejected" {
			t.Fatal(h, r)
		}
	}
}
