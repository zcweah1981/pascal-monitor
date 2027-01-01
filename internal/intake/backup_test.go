package intake

import (
	"context"
	"errors"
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
		if i == 7 {
			extra := filepath.Join(src, "unmanaged")
			if e = os.WriteFile(extra, []byte("keep"), 0600); e != nil {
				t.Fatal(e)
			}
			if db.daily(t.Context()) == nil {
				t.Fatal("mixed backup")
			}
			dirs, _ := os.ReadDir(filepath.Dir(src))
			if len(dirs) != 8 {
				t.Fatal("rotated despite unexpected file")
			}
			if e = os.Remove(extra); e != nil {
				t.Fatal(e)
			}
		}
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
	if days := backupDays(dir, db.now()); len(days) != 7 || days[6] != db.now().Format(dayLayout) {
		t.Fatal(days)
	}
	if days := backupDays(dir, db.now().AddDate(0, 0, 2)); len(days) != 5 {
		t.Fatal(days)
	}
	if e = os.Remove(filepath.Join(dir, "backups", "daily-"+db.now().AddDate(0, 0, -2).Format(dayLayout), "channels.key")); e != nil {
		t.Fatal(e)
	}
	if days := backupDays(dir, db.now()); len(days) != 6 {
		t.Fatal(days)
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

func TestSQLiteBackupYieldsWriter(t *testing.T) {
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	db, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err = db.loadKey(dir); err != nil {
		t.Fatal(err)
	}
	parent := filepath.Join(dir, "副本 # %")
	if err = os.Mkdir(parent, 0700); err != nil {
		t.Fatal(err)
	}
	dst := filepath.Join(parent, "copy")
	// Simulate a busy writer. An expired online copy must leave neither
	// a published backup nor a temporary file, and be safe to retry.
	conn, err := db.Conn(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	limited, cancel := context.WithTimeout(t.Context(), 300*time.Millisecond)
	err = db.Backup(limited, dst)
	cancel()
	conn.Close()
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatal("expected copy timeout", err)
	}
	if files, e := os.ReadDir(parent); e != nil || len(files) != 0 {
		t.Fatal("partial snapshot", e, len(files))
	}
	if _, err = db.Exec("INSERT INTO spaces VALUES('retry','Retry',0)"); err != nil {
		t.Fatal(err)
	}
	if err = db.Backup(t.Context(), dst); err != nil {
		t.Fatal(err)
	}
	if files, e := os.ReadDir(dst); e != nil || len(files) != 3 {
		t.Fatal("unexpected snapshot contents", e, len(files))
	}
	restored := filepath.Join(dir, "restored")
	if err = Restore(dst, restored); err != nil {
		t.Fatal(err)
	}
	after, err := Open(restored)
	if err != nil {
		t.Fatal(err)
	}
	defer after.Close()
	scanCount(t, after, 1, "SELECT count(*) FROM spaces WHERE id='retry'")
}

func TestDailyOnlineWriterRestore(t *testing.T) {
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	db, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err = db.loadKey(dir); err != nil {
		t.Fatal(err)
	}
	blocks := 12
	if os.Getenv("PASCAL_LARGE_RESTORE") == "1" {
		blocks = 2304
	}
	if _, err = db.Exec("CREATE TABLE fill(id INTEGER PRIMARY KEY, data BLOB); INSERT INTO spaces VALUES('live','live',0)"); err != nil {
		t.Fatal(err)
	}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < blocks; i++ {
		if _, err = tx.Exec("INSERT INTO fill VALUES(?,zeroblob(1048576))", i); err != nil {
			tx.Rollback()
			t.Fatal(err)
		}
	}
	if err = tx.Commit(); err != nil {
		t.Fatal(err)
	}
	begin := time.Now()
	done := make(chan error, 1)
	go func() { done <- db.daily(t.Context()) }()
	var longest time.Duration
	writes := 0
	var beforeFinish int
	ticker := time.NewTicker(5 * time.Millisecond)
	defer ticker.Stop()
loop:
	for {
		select {
		case err = <-done:
			if err != nil {
				t.Fatal(err)
			}
			break loop
		case <-ticker.C:
			start := time.Now()
			if _, err = db.Exec("UPDATE spaces SET generation=generation+1 WHERE id='live'"); err != nil {
				t.Fatal(err)
			}
			longest = max(longest, time.Since(start))
			writes++
			if blocks > 100 {
				ticker.Reset(100 * time.Millisecond)
			}
		}
	}
	dst := filepath.Join(dir, "restored")
	list, err := os.ReadDir(filepath.Join(dir, "backups"))
	if err != nil || len(list) != 1 {
		t.Fatal(err)
	}
	if err = Restore(filepath.Join(dir, "backups", list[0].Name()), dst); err != nil {
		t.Fatal(err)
	}
	after, err := Open(dst)
	if err != nil {
		t.Fatal(err)
	}
	defer after.Close()
	scanCount(t, after, blocks, "SELECT count(*) FROM fill WHERE length(data)=1048576")
	if err = after.QueryRow("SELECT generation FROM spaces WHERE id='live'").Scan(&beforeFinish); err != nil {
		t.Fatal(err)
	}
	t.Log(blocks, "MiB", writes, "writes", beforeFinish, "in copy", longest, "max write", time.Since(begin), "total")
	if beforeFinish == 0 || beforeFinish > writes || longest >= 5*time.Second {
		t.Fatal("writer blocked or inconsistent backup")
	}
}
