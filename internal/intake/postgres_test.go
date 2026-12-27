package intake

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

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

// Hold the oldest row, not the whole table. This stops the cap delete
// after its count without blocking a simultaneous device or policy write.
func TestPostgresRetentionDuringReports(t *testing.T) {
	if os.Getenv("PASCAL_TEST_PG") == "" {
		t.Skip("requires disposable PostgreSQL")
	}
	t.Run("row cap", func(t *testing.T) { testPostgresRetentionDuringReports(t, 20000) })
	t.Run("expiry", func(t *testing.T) { testPostgresRetentionDuringReports(t, 7*86400+2) })
}

func testPostgresRetentionDuringReports(t *testing.T, now int64) {
	db, _ := capacityFixture(t)
	const space = "space12345678901234567890"
	p := defaults()
	p.MaxRows = 10000
	cfg, _ := json.Marshal(p)
	if _, err := db.Exec("INSERT INTO policies VALUES(?,?)", space, cfg); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO samples SELECT space,key,i,i,'{}'
 FROM resources CROSS JOIN generate_series(1,10001) i WHERE key='dev/compose/monitor/service/1'`); err != nil {
		t.Fatal(err)
	}
	hold, err := db.DB.Begin()
	if err != nil {
		t.Fatal(err)
	}
	var pid int
	if err = hold.QueryRow("SELECT pg_backend_pid() FROM samples WHERE at=1 FOR UPDATE").Scan(&pid); err != nil {
		hold.Rollback()
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- db.checkOffline(now) }()
	defer func() {
		hold.Rollback()
		if done != nil {
			<-done
		}
	}()
	for deadline := time.Now().Add(4 * time.Second); ; {
		var blocked bool
		if err := db.QueryRow("SELECT EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND ?=ANY(pg_blocking_pids(pid)))", pid).Scan(&blocked); err != nil {
			t.Fatal(err)
		}
		if blocked {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("no history deletion in progress")
		}
		time.Sleep(10 * time.Millisecond)
	}
	var ok bool
	if err = db.QueryRow("SELECT pg_try_advisory_xact_lock_shared(1885434732,1)").Scan(&ok); err != nil || !ok {
		t.Fatal("retention blocks reports", err)
	}
	report, err := db.beginWrite(true)
	if err != nil {
		t.Fatal(err)
	}
	defer report.Rollback()
	if _, err = report.Exec("UPDATE devices SET heartbeat=?", now+1); err != nil {
		t.Fatal(err)
	}
	if err = report.Commit(); err != nil {
		t.Fatal(err)
	}
	edit, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer edit.Rollback()
	p.MaxRows = 20000
	p.RawDays++
	if err = db.policyAction(edit, &overview{Space: space, User: "owner"}, "save-policy", input{Policy: &p}, now+1); err != nil {
		t.Fatal(err)
	}
	if err = edit.Commit(); err != nil {
		t.Fatal(err)
	}
	hold.Rollback()
	err = <-done
	done = nil
	var pgErr *pq.Error
	if !errors.As(err, &pgErr) || pgErr.Code != "40001" || db.lastPrune != 0 {
		t.Fatal("stale retention should roll back", err)
	}
	if err = db.checkOffline(now + 5); err != nil || db.lastPrune != now+5 {
		t.Fatal("retry", err)
	}
	scanCount(t, db, 10001, "SELECT count(*) FROM samples")
	scanCount(t, db, int(now+1), "SELECT heartbeat FROM devices")
}

func TestPostgresPortableBatchBoundary(t *testing.T) {
	conn := testConnection(t, localPostgres(t))
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err = db.loadKey(dir); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<?)
 INSERT INTO audit SELECT i,i,'actor','space','action','ok' FROM seq`, portableBatchSize); err != nil {
		t.Fatal(err)
	}
	full := filepath.Join(dir, "full")
	if err = db.Backup(t.Context(), full); err != nil {
		t.Fatal(err)
	}
	// A NUL in a later batch cannot be imported into a PostgreSQL text
	// column. Neither the schema nor the first batch may survive rollback.
	if _, err = db.Exec("INSERT INTO audit VALUES(NULL,0,'actor','space','action',char(0))"); err != nil {
		t.Fatal(err)
	}
	bad := filepath.Join(dir, "bad")
	if err = db.Backup(t.Context(), bad); err != nil {
		t.Fatal(err)
	}
	dst := filepath.Join(dir, "restore")
	var pgErr *pq.Error
	if err = RestorePostgres(bad, dst, conn); !errors.As(err, &pgErr) || pgErr.Code != "22021" {
		t.Fatal("expected invalid text in COPY", err)
	}
	if _, err = os.Stat(dst); !os.IsNotExist(err) {
		t.Fatal("partial state after rollback", err)
	}
	if err = RestorePostgres(full, dst, conn); err != nil {
		t.Fatal("retry on the same database", err)
	}
	pg, err := OpenPostgres(dst, conn)
	if err != nil {
		t.Fatal(err)
	}
	defer pg.Close()
	scanCount(t, pg, portableBatchSize, "SELECT count(*) FROM audit")
	roundtrip := filepath.Join(dir, "roundtrip")
	if err = pg.Backup(t.Context(), roundtrip); err != nil {
		t.Fatal(err)
	}
	final, err := Open(roundtrip)
	if err != nil {
		t.Fatal(err)
	}
	defer final.Close()
	scanCount(t, final, portableBatchSize, "SELECT count(*) FROM audit WHERE at=id AND target='ok'")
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
	password := secret()
	session, e := db.authenticate("login", "", input{Name: "admin", Code: code, Password: password})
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
	web := input{Space: ov.Space, Name: cat.Catalog.Projects[0].ID, Generation: in.Generation + 1, Target: "https://service.example/ready"}
	webPlan, e := db.manage("web-preview", session, web)
	if e != nil {
		t.Fatal(e)
	}
	web.PreviewID = webPlan.Plan.ID
	if _, e = db.manage("web-confirm", session, web); e != nil {
		t.Fatal(e)
	}
	rule := input{Space: ov.Space, Target: "@web/site/https/service.example/ready", Generation: web.Generation + 1, Assertion: &httpAssertion{Status: 200, Contains: "ready"}}
	if _, e = db.manage("assertion", session, rule); e != nil {
		t.Fatal("save website rule", e)
	}
	db.hostingClient.Transport = &platformTransport{t: t, status: 200}
	if _, e = db.manage("hosted-bind", session, input{Space: ov.Space, Name: web.Name, Generation: rule.Generation + 1, Target: "pine", Operation: "production", Access: &hostedAccess{Provider: "vercel", Token: "test-fixture"}}); e != nil {
		t.Fatal("bind", e)
	}
	before, e := db.manage("catalog", session, input{Space: ov.Space})
	if e != nil {
		t.Fatal(e)
	}
	job, e := db.manage("job-create", session, input{Space: ov.Space, Name: web.Name, Title: "Backup check", Operation: "worker", Revision: 3600, Cursor: 30, Generation: before.Catalog.Generation})
	if e != nil {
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
		if e != nil || len(v.Catalog.Resources) != 6 || len(v.Catalog.Inactive) != 1 || v.Catalog.Inactive[0].Key != key || len(v.Catalog.Projects) != 1 {
			t.Fatal("catalog after restore", e)
		}
		scanCount(t, store, 1, "SELECT count(*) FROM incidents WHERE initial='original' AND message='later' AND phase='disabled'")
		scanCount(t, store, 1, "SELECT count(*) FROM hosted_apps")
		scanCount(t, store, 1, "SELECT count(*) FROM http_assertions WHERE status=200 AND expected='ready'")
		scanCount(t, store, 2, "SELECT count(*) FROM samples")
		scanCount(t, store, 6, "SELECT count(*) FROM aggregates")
		scanCount(t, store, 1, "SELECT count(*) FROM job_monitors WHERE credential=?", digest(job.Code))
		scanCount(t, store, 5, "SELECT count(*) FROM topology_versions")
		scanCount(t, store, 5, "SELECT count(*) FROM resources WHERE host='' AND revision IS NULL")
		if replay, e := store.manage("web-confirm", session, web); e != nil || !replay.Plan.replayed {
			t.Fatal("website receipt", e)
		}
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
	scanCount(t, copyDB, 2, "SELECT count(*) FROM pg_class WHERE oid IN ('samples'::regclass,'aggregates'::regclass) AND reltuples>0")
	verify(copyDB)
	assertPortableTables(t, local, copyDB)
	verifyRecoveredWrites(t, copyDB, ov.Space, password, job.Code)
	for _, unchanged := range []*Store{db, local} {
		scanCount(t, unchanged, 1, "SELECT count(*) FROM incidents")
		scanCount(t, unchanged, 0, "SELECT count(*) FROM deliveries")
	}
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

// Exercise the restored database without starting workers or delivering notifications.
func verifyRecoveredWrites(t *testing.T, db *Store, space, password, token string) {
	t.Helper()
	session, err := db.authenticate("login", "", input{Name: "admin", Password: password})
	if err != nil {
		t.Fatal("fresh login after restore", err)
	}
	if _, err = db.manage("channel", session, input{Space: space, Target: "webhook", Name: "on"}); err != nil {
		t.Fatal(err)
	}
	at := db.now().Unix() + 1
	db.now = func() time.Time { return time.Unix(at, 0) }
	send := func(event string) {
		t.Helper()
		data, err := json.Marshal(jobReceipt{Event: event, Run: at})
		if err != nil {
			t.Fatal(err)
		}
		if _, err = db.receipt(token, strings.NewReader(string(data))); err != nil {
			t.Fatal(event, err)
		}
	}
	send("start")
	send("failure")
	send("failure")
	daily := input{Space: space, Operation: "daily"}
	v, err := db.manage("catalog", session, daily)
	if err != nil || v.Catalog.Brief.Active != 1 || len(v.Catalog.Events) != 1 {
		t.Fatal("incident after restore", err)
	}
	id := v.Catalog.Events[0].ID
	if _, err = db.manage("ack", session, input{Space: space, Target: id}); err != nil {
		t.Fatal(err)
	}
	at++
	send("start")
	send("success")
	backup := filepath.Join(t.TempDir(), "after-writes")
	if err = db.Backup(t.Context(), backup); err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(t.TempDir(), "second-restore")
	if err = Restore(backup, target); err != nil {
		t.Fatal(err)
	}
	again, err := Open(target)
	if err != nil {
		t.Fatal(err)
	}
	defer again.Close()
	for _, store := range []*Store{db, again} {
		store.now = db.now
		snapshot, err := store.manage("catalog", session, daily)
		if err != nil || snapshot.Catalog.Brief.Active != 0 || snapshot.Catalog.Brief.Recovered != 1 || len(snapshot.Catalog.Events) != 1 {
			t.Fatal("daily after recovery", err)
		}
		event := snapshot.Catalog.Events[0]
		if event.ID != id || event.Phase != "resolved" || event.Actor != "admin" || event.Ended != at {
			t.Fatal("lost incident history")
		}
		scanCount(t, store, 1, "SELECT count(*) FROM incident_actions WHERE incident=?", id)
		scanCount(t, store, 2, "SELECT count(*) FROM deliveries WHERE cluster=? AND status='pending' AND attempts=0", id)
		scanCount(t, store, 2, "SELECT count(*) FROM samples WHERE resource=? AND at>=?", event.Key, at-1)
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
	if _, e = db.Exec("DROP TABLE dismissed_dependencies;DROP TABLE project_environments;DROP TABLE job_monitors;DROP TABLE hosted_apps;DROP TABLE http_assertions;DROP VIEW active_resources;DROP TABLE resource_lifecycle;UPDATE pascal_meta SET version=10;CREATE TABLE active_resources(guard INT)"); e != nil {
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
	scanCount(t, next, 17, "SELECT version FROM pascal_meta")
	if _, e = db.Exec("UPDATE pascal_meta SET version=18"); e != nil {
		t.Fatal(e)
	}
	if future, e := OpenPostgres(dir, path); e == nil {
		future.Close()
		t.Fatal("future schema accepted")
	}
	if _, e = db.Exec("UPDATE pascal_meta SET version=17"); e != nil {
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
