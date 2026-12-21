package intake

import (
	"context"
	"database/sql"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	"github.com/lib/pq"
)

// A test may only provision a fresh, randomly named database on a loopback
// test instance. In particular, never treat the supplied DB as disposable.
func localPostgres(t *testing.T) string {
	t.Helper()
	raw := os.Getenv("PASCAL_TEST_PG")
	if raw == "" {
		t.Skip("set PASCAL_TEST_PG to a local disposable PostgreSQL instance")
	}
	u, e := url.Parse(raw)
	if e != nil || u.Hostname() != "127.0.0.1" || u.Scheme != "postgres" || u.Path != "/postgres" || u.RawQuery != "sslmode=disable" || u.User.Username() != "pmtest" {
		t.Fatal("expected local pmtest connection")
	}
	master, e := sql.Open("postgres", raw)
	if e != nil {
		t.Fatal("open PostgreSQL test instance")
	}
	t.Cleanup(func() { master.Close() })
	name := "pascal_test_" + secret()[:20]
	if _, e = master.Exec("CREATE DATABASE " + pq.QuoteIdentifier(name)); e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() {
		if _, e := master.Exec("DROP DATABASE " + pq.QuoteIdentifier(name)); e != nil {
			t.Error(e)
		}
	})
	u.Path = "/" + name
	return u.String()
}
func testConnection(t *testing.T, dsn string) string {
	t.Helper()
	f := filepath.Join(t.TempDir(), "connection")
	if e := os.WriteFile(f, []byte(dsn), 0600); e != nil {
		t.Fatal(e)
	}
	return f
}
func (db *Store) fixtureSQL(q string) string {
	if db.postgres {
		return strings.ReplaceAll(q, "json_object(", "json_build_object(")
	}
	return q
}
func contractStore(t *testing.T, dir string) (*Store, error) {
	t.Helper()
	if os.Getenv("PASCAL_TEST_PG") == "" {
		return Open(dir)
	}
	p := filepath.Join(dir, "test-pg-connection")
	if _, e := os.Lstat(p); os.IsNotExist(e) {
		if e = os.WriteFile(p, []byte(localPostgres(t)), 0600); e != nil {
			return nil, e
		}
	}
	return OpenPostgres(dir, p)
}
func TestPostgresPortableBackup(t *testing.T) {
	t.Run("postgres-source", func(t *testing.T) { portableBackup(t, true) })
	t.Run("sqlite-source", func(t *testing.T) { portableBackup(t, false) })
}

func portableBackup(t *testing.T, fromPostgres bool) {
	// SQLite stores the original scan and plan as BLOBs. A PostgreSQL
	// export alone would exercise only the TEXT representation.
	path := testConnection(t, localPostgres(t))
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	var db *Store
	var e error
	if fromPostgres {
		db, e = OpenPostgres(dir, path)
	} else {
		db, e = Open(dir)
	}
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	if fromPostgres {
		if other, e := Open(dir); e == nil {
			other.Close()
			t.Fatal("implicit SQLite fallback")
		}
	} else if other, e := OpenPostgres(dir, path); e == nil {
		other.Close()
		t.Fatal("bound PostgreSQL over an existing SQLite state")
	}
	code, e := db.OwnerCode("admin", "测试工作空间", false)
	if e != nil {
		t.Fatal(e)
	}
	session, e := db.authenticate("login", "", input{Name: "admin", Code: code, Password: secret()})
	if e != nil {
		t.Fatal(e)
	}
	ov, e := db.manage("overview", session, input{})
	if e != nil || ov.Role != "owner" {
		t.Fatal("owner", e)
	}
	token, s := scanDevice(t, db, ov.Space, "host-db")
	draft := scanDraft(t, db, token, s, 0)
	draft.Space = ov.Space
	plan, e := db.manage("preview", session, draft)
	if e != nil {
		t.Fatal(e)
	}
	draft.PreviewID = plan.Plan.ID
	if _, e = db.manage("confirm", session, draft); e != nil {
		t.Fatal(e)
	}
	if e := db.loadKey(dir); e != nil {
		t.Fatal(e)
	}
	key := "host-db/compose/shop/web/1"
	if _, e = db.manage("save-destination", session, input{Space: ov.Space, Target: "webhook", Destination: &channels{Webhook: "https://hooks.example.org/portable"}}); e != nil {
		t.Fatal(e)
	}
	tx, e := db.Begin()
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback()
	now := db.now().Unix()
	if e = db.record(tx, ov.Space, key, point{State: "ok", At: now, Instance: s.Services[0].Instance, Text: "正常"}, now); e != nil {
		t.Fatal(e)
	}
	if _, e = tx.Exec("INSERT INTO incidents(id,space,resource,rule,message,opened) VALUES('prior',?,?,'state','original',?)", ov.Space, key, now); e != nil {
		t.Fatal(e)
	}
	if _, e = tx.Exec("UPDATE incidents SET message='later' WHERE id='prior'"); e != nil {
		t.Fatal(e)
	}
	if e = tx.Commit(); e != nil {
		t.Fatal(e)
	}
	cat, e := db.manage("catalog", session, input{Space: ov.Space})
	if e != nil {
		t.Fatal(e)
	}
	in := input{Space: ov.Space, Target: key, Generation: cat.Catalog.Generation, Operation: "archive"}
	p, e := db.manage("lifecycle-preview", session, in)
	if e != nil {
		t.Fatal(e)
	}
	in.Digest = p.Impact.Digest
	if _, e = db.manage("lifecycle-confirm", session, in); e != nil {
		t.Fatal(e)
	}
	if e := db.daily(context.Background()); e != nil {
		t.Fatal("automatic backup", e)
	}
	backup := filepath.Join(t.TempDir(), "export")
	if e := db.Backup(context.Background(), backup); e != nil {
		t.Fatal("backup", e)
	}
	dst := filepath.Join(t.TempDir(), "restore")
	if e := Restore(backup, dst); e != nil {
		t.Fatal("sqlite restore", e)
	}
	local, e := Open(dst)
	if e != nil {
		t.Fatal(e)
	}
	defer local.Close()
	verify := func(store *Store) {
		v, e := store.manage("catalog", session, input{Space: ov.Space})
		if e != nil || len(v.Catalog.Resources) != 1 || len(v.Catalog.Inactive) != 1 || v.Catalog.Inactive[0].Key != key || len(v.Catalog.Projects) != 1 {
			t.Fatal("catalog after restore", e)
		}
		scanCount(t, store, 1, "SELECT count(*) FROM incidents WHERE initial='original' AND message='later' AND phase='disabled'")
		scanCount(t, store, 1, "SELECT count(*) FROM samples")
		scanCount(t, store, 3, "SELECT count(*) FROM aggregates")
		scanCount(t, store, 2, "SELECT count(*) FROM topology_versions")
		if e = store.loadKey(store.dir); e != nil {
			t.Fatal(e)
		}
		tx, e := store.Begin()
		if e != nil {
			t.Fatal(e)
		}
		cfg, custom, e := store.destination(tx, ov.Space, "webhook")
		tx.Rollback()
		if e != nil || !custom || cfg.Webhook != "https://hooks.example.org/portable" {
			t.Fatal("encrypted destination not restored")
		}
		if _, e = store.handle("heartbeat", token, nil); e != nil {
			t.Fatal("credentials", e)
		}
		if _, e = store.manage("rescan", session, input{Space: ov.Space, Hosts: []string{"host-db"}}); e != nil {
			t.Fatal("sequence after restore", e)
		}
	}
	verify(local)
	copyPath := path
	if fromPostgres {
		copyPath = testConnection(t, localPostgres(t))
	}
	target := filepath.Join(t.TempDir(), "restored-pg")
	if e = RestorePostgres(backup, target, copyPath); e != nil {
		t.Fatal(e)
	}
	copyDB, e := OpenPostgres(target, copyPath)
	if e != nil {
		t.Fatal(e)
	}
	defer copyDB.Close()
	verify(copyDB)
	assertPortableTables(t, local, copyDB)
	if e = RestorePostgres(backup, filepath.Join(t.TempDir(), "unsafe"), copyPath); e == nil {
		t.Fatal("overwrote existing schema")
	}
	if other, e := OpenPostgres(dir, copyPath); e == nil {
		other.Close()
		t.Fatal("accepted unrelated state")
	}
	if fromPostgres {
		second, e := OpenPostgres(dir, path)
		if e != nil {
			t.Fatal("reopen", e)
		}
		second.Close()
	}
}

func assertPortableTables(t *testing.T, local, pg *Store) {
	t.Helper()
	expected := slices.Clone(portableTables)
	slices.Sort(expected)
	for store, q := range map[*Store]string{
		local: "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
		pg:    "SELECT tablename FROM pg_tables WHERE schemaname='pascal' AND tablename<>'pascal_meta' ORDER BY tablename",
	} {
		rows, e := store.Query(q)
		if e != nil {
			t.Fatal(e)
		}
		defer rows.Close()
		var tables []string
		for rows.Next() {
			var name string
			if e = rows.Scan(&name); e != nil {
				t.Fatal(e)
			}
			tables = append(tables, name)
		}
		if rows.Err() != nil || !slices.Equal(tables, expected) {
			t.Fatal("portable tables", tables, rows.Err())
		}
	}
}

func TestPostgresFileAndPlaceholders(t *testing.T) {
	const safe = "postgresql://local@127.0.0.1:5432/monitor?sslmode=disable"
	for _, raw := range []string{"", "postgres://127.0.0.1/db", "postgres://login@db.example/db?sslmode=disable", "postgres://login@db.example/db?sslmode=require", safe + "&options=work_mem", safe + "&sslmode=disable", safe + "#fragment", "postgres://name@a,b/db", strings.Repeat("x", 8193)} {
		if _, e := postgresConfig(testConnection(t, raw)); e == nil {
			t.Fatal("accepted invalid database configuration")
		}
	}
	for _, raw := range []string{safe, "postgres://login@db.example/monitor", "postgresql://local@[::1]:5432/monitor?sslmode=disable"} {
		path := testConnection(t, raw)
		if _, e := postgresConfig(path); e != nil {
			t.Fatal("valid configuration rejected")
		}
		if runtime.GOOS != "windows" {
			if e := os.Chmod(path, 0644); e != nil {
				t.Fatal(e)
			}
			if _, e := postgresConfig(path); e == nil {
				t.Fatal("public connection file accepted")
			}
		}
	}
	if pgParams("SELECT 1") != "SELECT 1" || pgParams("VALUES("+strings.Repeat("?,", 9)+"?)") != "VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)" {
		t.Fatal("incorrect parameters")
	}
}

func TestPostgresMigrationAndWriterExclusion(t *testing.T) {
	path := testConnection(t, localPostgres(t))
	dir := t.TempDir()
	if e := os.Chmod(dir, 0700); e != nil {
		t.Fatal(e)
	}
	db, e := OpenPostgres(dir, path)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	if _, e = db.Exec("DROP VIEW active_resources;DROP TABLE resource_lifecycle;UPDATE pascal_meta SET version=10;CREATE TABLE active_resources(guard INT)"); e != nil {
		t.Fatal(e)
	}
	if next, e := OpenPostgres(dir, path); e == nil {
		next.Close()
		t.Fatal("expected migration collision")
	}
	scanCount(t, db, 10, "SELECT version FROM pascal_meta")
	scanCount(t, db, 0, "SELECT count(*) FROM pg_tables WHERE schemaname='pascal' AND tablename='resource_lifecycle'")
	if _, e = db.Exec("DROP TABLE active_resources"); e != nil {
		t.Fatal(e)
	}
	next, e := OpenPostgres(dir, path)
	if e != nil {
		t.Fatal(e)
	}
	defer next.Close()
	scanCount(t, next, 11, "SELECT version FROM pascal_meta")
	if _, e = db.Exec("UPDATE pascal_meta SET version=12"); e != nil {
		t.Fatal(e)
	}
	if future, e := OpenPostgres(dir, path); e == nil {
		future.Close()
		t.Fatal("future schema accepted")
	}
	if _, e = db.Exec("UPDATE pascal_meta SET version=11"); e != nil {
		t.Fatal(e)
	}
	a, e := db.beginWrite(true)
	if e != nil {
		t.Fatal(e)
	}
	defer a.Rollback()
	b, e := next.beginWrite(true)
	if e != nil {
		t.Fatal(e)
	}
	defer b.Rollback()
	var locked bool
	try := func(want bool) {
		t.Helper()
		tx, e := db.DB.Begin()
		if e != nil {
			t.Fatal(e)
		}
		defer tx.Rollback()
		if e = tx.QueryRow("SELECT pg_try_advisory_xact_lock(1885434732,1)").Scan(&locked); e != nil || locked != want {
			t.Fatal("writer exclusion", e)
		}
	}
	try(false)
	a.Rollback()
	try(false)
	b.Rollback()
	try(true)
}

func TestPostgresRefusesUnrelatedDatabase(t *testing.T) {
	raw := localPostgres(t)
	path := testConnection(t, raw)
	dir := t.TempDir()
	if e := os.Chmod(dir, 0700); e != nil {
		t.Fatal(e)
	}
	other, e := sql.Open("postgres", raw)
	if e != nil {
		t.Fatal(e)
	}
	defer other.Close()
	if _, e = other.Exec("CREATE SCHEMA other; CREATE TABLE other.in_use(id integer)"); e != nil {
		t.Fatal(e)
	}
	if db, e := OpenPostgres(dir, path); e != conflict {
		if db != nil {
			db.Close()
		}
		t.Fatal("expected rejection of nonempty database", e)
	}
	var n int
	if e = other.QueryRow("SELECT count(*) FROM pg_namespace WHERE nspname='pascal'").Scan(&n); e != nil || n != 0 {
		t.Fatal("unrelated database was modified", e)
	}
	if _, e = os.Lstat(filepath.Join(dir, "postgres.id")); !os.IsNotExist(e) {
		t.Fatal("unrelated database was bound")
	}
}

func TestPostgresMarkerRequiredOnReconnect(t *testing.T) {
	path := testConnection(t, localPostgres(t))
	dir := t.TempDir()
	if e := os.Chmod(dir, 0700); e != nil {
		t.Fatal(e)
	}
	db, e := OpenPostgres(dir, path)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	if _, e = db.Exec("UPDATE pascal_meta SET state_id=?", secret()); e != nil {
		t.Fatal(e)
	}
	db.SetMaxIdleConns(0)
	if _, e = db.Exec("INSERT INTO spaces VALUES('unexpected','unexpected',0)"); e == nil {
		t.Fatal("reconnected without checking the database binding")
	}
}
