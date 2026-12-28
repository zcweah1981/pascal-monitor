package intake

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestCompareBackups(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, e := Open(dir)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	if db.loadKey(dir) != nil {
		t.Fatal("key")
	}
	exec := func(q string) {
		t.Helper()
		if _, e := db.Exec(q); e != nil {
			t.Fatal(e)
		}
	}
	snap := func(name string) string {
		t.Helper()
		p := filepath.Join(dir, name)
		if e := db.Backup(context.Background(), p); e != nil {
			t.Fatal(e)
		}
		return p
	}
	exec("INSERT INTO spaces VALUES('a','private A',0),('b','private B',0)")
	exec("INSERT INTO projects VALUES('a','same','one'),('b','same','two'),('a','removed','old')")
	before := snap("before")
	after := snap("identical")
	report, e := CompareBackups(dir, before, after)
	if e != nil || !report.Equal || report.Tables != len(portableTables) {
		t.Fatal(report, e)
	}
	exec("UPDATE projects SET title='changed' WHERE space='a' AND id='same'")
	exec("DELETE FROM projects WHERE id='removed'")
	exec("INSERT INTO projects VALUES('b','added','new')")
	newer := snap("after")
	report, e = CompareBackups(dir, before, newer)
	if e != nil || report.Equal || len(report.Changes) != 1 || report.Changes["projects"] != (RowDelta{Added: 1, Removed: 1, Changed: 1}) {
		t.Fatal(report, e)
	}
	if e = os.WriteFile(filepath.Join(dir, "channels.key"), make([]byte, 32), 0600); e != nil {
		t.Fatal(e)
	}
	if e = os.WriteFile(filepath.Join(dir, "notifications.json"), []byte("{}"), 0600); e != nil {
		t.Fatal(e)
	}
	config := snap("different-config")
	report, e = CompareBackups(dir, newer, config)
	if e != nil || report.Equal || !report.KeyChanged || !report.NotificationsChanged || len(report.Changes) != 0 {
		t.Fatal(report, e)
	}
	exec("ALTER TABLE projects ADD COLUMN extra TEXT")
	if _, e = CompareBackups(dir, config, snap("bad-schema")); e == nil {
		t.Fatal("column drift ignored")
	}
	if e = os.WriteFile(filepath.Join(newer, "channels.key"), []byte("damaged"), 0600); e != nil {
		t.Fatal(e)
	}
	if _, e = CompareBackups(dir, before, newer); e == nil {
		t.Fatal("damaged snapshot accepted")
	}
	if matches, _ := filepath.Glob(filepath.Join(dir, ".compare-*")); len(matches) != 0 {
		t.Fatal("scratch retained")
	}
}
