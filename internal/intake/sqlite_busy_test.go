package intake

import (
	"database/sql"
	"os"
	"strings"
	"testing"
)

// An independent reader (for example an online backup) may outlive busy_timeout.
func TestSQLiteBusyCommitReleasesWriter(t *testing.T) {
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	db, e := Open(dir)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	if _, e = db.Exec("PRAGMA busy_timeout=50"); e != nil {
		t.Fatal(e)
	}
	u := sqliteFile(db.dir + "/intake.sqlite")
	other, e := sql.Open("sqlite", u.String())
	if e != nil {
		t.Fatal(e)
	}
	defer other.Close()
	reader, e := other.Begin()
	if e != nil {
		t.Fatal(e)
	}
	defer reader.Rollback()
	var count int
	if e = reader.QueryRow("SELECT count(*) FROM spaces").Scan(&count); e != nil {
		t.Fatal(e)
	}
	tx, e := db.Begin()
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback()
	if _, e = tx.Exec("INSERT INTO spaces(id,title) VALUES('qa','QA')"); e != nil {
		t.Fatal(e)
	}
	if e = tx.Commit(); e == nil || !strings.Contains(e.Error(), "SQLITE_BUSY") {
		t.Fatalf("expected busy, got %v", e)
	}
	if e = reader.Rollback(); e != nil {
		t.Fatal(e)
	}
	next, e := db.Begin()
	if e != nil {
		t.Fatal("writer blocked after failed commit", e)
	}
	defer next.Rollback()
	if e = next.QueryRow("SELECT count(*) FROM spaces WHERE id='qa'").Scan(&count); e != nil || count != 0 {
		t.Fatal("uncommitted row escaped", count, e)
	}
	if _, e = next.Exec("INSERT INTO spaces(id,title) VALUES('qa','QA')"); e != nil {
		t.Fatal(e)
	}
	if e = next.Commit(); e != nil {
		t.Fatal(e)
	}
}
