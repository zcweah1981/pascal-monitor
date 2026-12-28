package agent

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestTreeBytes(t *testing.T) {
	root := t.TempDir()
	id := strings.Repeat("a", 64)
	dir := filepath.Join(root, id)
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	log := filepath.Join(dir, id+"-json.log")
	if err := os.WriteFile(log, make([]byte, 4096), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Link(log, log+".1"); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("/", filepath.Join(dir, "skip")); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "config.json"), make([]byte, 8192), 0600); err != nil {
		t.Fatal(err)
	}
	var largest int64
	logs, total := treeBytes(t.Context(), root, &largest), treeBytes(t.Context(), root, nil)
	if logs == nil || largest != 4096 || *logs != 4096 || total == nil || *total != 12288 {
		t.Fatal("unexpected allocated blocks")
	}
	if treeBytes(t.Context(), filepath.Join(root, "absent"), nil) != nil {
		t.Fatal("absent directory")
	}
}
