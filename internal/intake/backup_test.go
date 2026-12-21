package intake

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestDailyBackup(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, e := contractStore(t, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	if db.loadKey(dir) != nil {
		t.Fatal("key")
	}
	if _, e = db.Exec("insert into spaces values('a','workspace',0)"); e != nil {
		t.Fatal(e)
	}
	tx, _ := db.Begin()
	if e = db.saveDestination(tx, &overview{Space: "a", User: "test"}, "save-destination", input{Target: "webhook", Destination: &channels{Webhook: "https://hooks.example.com/test"}}, 1); e != nil {
		t.Fatal(e)
	}
	if e = tx.Commit(); e != nil {
		t.Fatal(e)
	}
	var src string
	for i := 0; i < 9; i++ {
		at := time.Now().UTC().AddDate(0, 0, i)
		db.now = func() time.Time { return at }
		if e = db.daily(t.Context()); e != nil {
			t.Fatal(e)
		}
		if e = db.daily(t.Context()); e != nil {
			t.Fatal(e)
		}
		src = filepath.Join(dir, "backups", "daily-"+at.Format(dayLayout))
	}
	entries, _ := os.ReadDir(filepath.Dir(src))
	if len(entries) != 7 {
		t.Fatal(len(entries))
	}
	dst := filepath.Join(dir, "restored")
	if e = Restore(src, dst); e != nil {
		t.Fatal(e)
	}
	if Restore(src, dst) == nil {
		t.Fatal("overwrite")
	}
	if e = os.WriteFile(filepath.Join(src, "channels.key"), make([]byte, 32), 0600); e != nil {
		t.Fatal(e)
	}
	if Restore(src, dst+"2") == nil {
		t.Fatal("corrupt")
	}
	if _, e = os.Stat(dst + "2"); !os.IsNotExist(e) {
		t.Fatal("partial restore")
	}
}
