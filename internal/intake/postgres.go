package intake

import (
	"context"
	"database/sql"
	"database/sql/driver"
	_ "embed"
	"errors"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/lib/pq"
)

//go:embed postgres.sql
var postgresSchema string

// The queries in this package use ? only as a positional parameter. Values
// stay separate from the SQL, including JSON, passwords and all API input.
func pgParams(q string) string {
	var b strings.Builder
	for i := 1; ; i++ {
		at := strings.IndexByte(q, '?')
		if at < 0 {
			if i == 1 {
				return q
			}
			b.WriteString(q)
			return b.String()
		}
		b.WriteString(q[:at])
		b.WriteByte('$')
		b.WriteString(strconv.Itoa(i))
		q = q[at+1:]
	}
}

// Preserve lib/pq cancellation, pooling, and transaction support. Only
// statement parameter spelling differs at the database/sql boundary.
type postgresConnector struct {
	driver.Connector
	binding atomic.Pointer[string]
}
type pqConnection interface {
	driver.Conn
	driver.ConnBeginTx
	driver.ConnPrepareContext
	driver.ExecerContext
	driver.QueryerContext
	driver.Pinger
	driver.SessionResetter
	driver.Validator
}
type postgresConn struct{ pqConnection }

func (c *postgresConnector) Connect(ctx context.Context) (driver.Conn, error) {
	v, e := c.Connector.Connect(ctx)
	if e != nil {
		return nil, e
	}
	conn, ok := v.(pqConnection)
	if !ok {
		v.Close()
		return nil, invalid
	}
	// The first connection initializes or validates the schema. A new
	// connection after a failover must belong to that same state directory.
	if id := c.binding.Load(); id != nil {
		rows, err := conn.QueryContext(ctx, "SELECT state_id FROM pascal.pascal_meta WHERE singleton AND version=19", nil)
		val := make([]driver.Value, 1)
		if err == nil {
			err = rows.Next(val)
			if closeErr := rows.Close(); err == nil {
				err = closeErr
			}
		}
		if err != nil || val[0] != *id {
			v.Close()
			return nil, invalid
		}
	}
	return postgresConn{conn}, nil
}
func (c postgresConn) ExecContext(ctx context.Context, q string, args []driver.NamedValue) (driver.Result, error) {
	return c.pqConnection.ExecContext(ctx, pgParams(q), args)
}
func (c postgresConn) QueryContext(ctx context.Context, q string, args []driver.NamedValue) (driver.Rows, error) {
	return c.pqConnection.QueryContext(ctx, pgParams(q), args)
}
func (c postgresConn) PrepareContext(ctx context.Context, q string) (driver.Stmt, error) {
	return c.pqConnection.PrepareContext(ctx, pgParams(q))
}
func (c postgresConn) Prepare(q string) (driver.Stmt, error) {
	return c.pqConnection.Prepare(pgParams(q))
}

// Keep the same atomic read/check/write contract as SQLite BEGIN IMMEDIATE,
// including two independent service connections. A PostgreSQL advisory lock
// is scoped to this database and is released on rollback or disconnect.
func (db *Store) Begin() (*sql.Tx, error) {
	return db.beginWrite(false)
}

// Each report owns the device row until commit. Different devices can write
// together, but a catalog change, revocation, or policy edit must wait for
// every in-flight report and exclude new ones until it has committed.
func (db *Store) beginWrite(report bool) (*sql.Tx, error) {
	tx, e := db.DB.Begin()
	if e != nil || !db.postgres {
		return tx, e
	}
	query := "SELECT pg_advisory_xact_lock(1885434732,1)"
	if report {
		query = "SELECT pg_advisory_xact_lock_shared(1885434732,1)"
	}
	if _, e = tx.Exec(query); e != nil {
		tx.Rollback()
		return nil, e
	}
	return tx, nil
}

// Expire, count and trim one space without holding the lock used by every device.
// A concurrent report belongs to the next sweep. Saving a retention policy
// advances the space generation, so a concurrent change must invalidate
// this snapshot before any deletion is published.
func (db *Store) trimPostgresHistory(space string, now int64) error {
	tx, e := db.BeginTx(context.Background(), &sql.TxOptions{Isolation: sql.LevelRepeatableRead})
	if e != nil {
		return e
	}
	defer tx.Rollback()
	trimmed, e := db.trimHistory(tx, space, now)
	if e != nil || !trimmed {
		return e
	}
	if _, e = tx.Exec("SELECT id FROM spaces WHERE id=? FOR SHARE NOWAIT", space); e != nil {
		return e
	}
	return tx.Commit()
}

func (db *Store) consoleTx(op string) (*sql.Tx, error) {
	if db.postgres {
		switch op {
		case "overview", "catalog", "discovery", "workbench", "resource", "history", "probe-history", "policy", "notifications", "lifecycle-preview":
			return db.BeginTx(context.Background(), &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
		}
	}
	return db.Begin()
}

func postgresConfig(file string) (*pq.Connector, error) {
	if !privatePath(file, false) {
		return nil, invalid
	}
	b, e := os.ReadFile(file)
	if e != nil || len(b) > 8192 {
		return nil, invalid
	}
	raw := strings.TrimSpace(string(b))
	u, e := url.Parse(raw)
	if e != nil || (u.Scheme != "postgres" && u.Scheme != "postgresql") || u.User.Username() == "" || u.Hostname() == "" || len(u.Path) < 2 || u.Fragment != "" {
		return nil, invalid
	}
	params, e := url.ParseQuery(u.RawQuery)
	if e != nil {
		return nil, invalid
	}
	for k, v := range params {
		if len(v) != 1 || (k != "sslmode" && k != "sslrootcert") {
			return nil, invalid
		}
	}
	if params.Get("sslmode") == "" {
		params.Set("sslmode", "verify-full")
		u.RawQuery = params.Encode()
	}
	cfg, e := pq.NewConfig(u.String())
	if e != nil || len(cfg.Multi) != 0 || cfg.Hostaddr.IsValid() || cfg.Host != u.Hostname() || cfg.User != u.User.Username() || cfg.Database != strings.TrimPrefix(u.Path, "/") {
		return nil, invalid
	}
	if cfg.SSLMode != pq.SSLModeVerifyFull && !(cfg.SSLMode == pq.SSLModeDisable && net.ParseIP(cfg.Host).IsLoopback()) {
		return nil, invalid
	}
	cfg.ConnectTimeout = 6 * time.Second
	cfg.BinaryParameters = true
	cfg.Options = ""
	cfg.Runtime = map[string]string{"search_path": "pascal,pg_catalog", "statement_timeout": "30000", "lock_timeout": "8000", "idle_in_transaction_session_timeout": "60000", "application_name": "pascal-monitor"}
	return pq.NewConnectorConfig(cfg)
}

// OpenPostgres binds one private state directory to one database. Omitting
// the flag on restart or pointing an existing state at a fresh DB must fail.
func OpenPostgres(dir, file string) (*Store, error) {
	return openPostgres(dir, file, nil)
}

func openPostgres(dir, file string, source *Store) (*Store, error) {
	dir, e := filepath.Abs(dir)
	if e != nil || !privatePath(dir, true) {
		return nil, invalid
	}
	if _, e = os.Lstat(filepath.Join(dir, "intake.sqlite")); !os.IsNotExist(e) {
		return nil, invalid
	}
	connector, e := postgresConfig(file)
	if e != nil {
		return nil, invalid
	}
	connections := &postgresConnector{Connector: connector}
	db := &Store{DB: sql.OpenDB(connections), dir: dir, now: time.Now, postgres: true}
	db.SetMaxOpenConns(8)
	db.SetMaxIdleConns(3)
	db.SetConnMaxLifetime(30 * time.Minute)
	if e = db.migratePostgres(source, connections); e != nil {
		db.Close()
		return nil, e
	}
	return db, nil
}

func (db *Store) migratePostgres(source *Store, connections *postgresConnector) error {
	tx, e := db.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	marker := filepath.Join(db.dir, "postgres.id")
	var exists bool
	if e = tx.QueryRow("SELECT EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='pascal')").Scan(&exists); e != nil {
		return e
	}
	var version int
	var id string
	created := false
	defer func() {
		if created {
			os.Remove(marker)
		}
	}()
	if exists {
		if source != nil || !privatePath(marker, false) {
			return conflict
		}
		state, e := os.ReadFile(marker)
		if e != nil || len(state) != 64 {
			return invalid
		}
		id = string(state)
		if e = tx.QueryRow("SELECT version FROM pascal.pascal_meta WHERE singleton AND state_id=?", id).Scan(&version); e != nil {
			return invalid
		}
	} else {
		if _, e = os.Lstat(marker); !os.IsNotExist(e) {
			return conflict
		}
		// First use and offline restores require a dedicated database. An
		// incorrect URL must not install Pascal into another application's DB.
		var occupied bool
		if e = tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM pg_catalog.pg_class c
 JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema')`).Scan(&occupied); e != nil {
			return e
		}
		if occupied {
			return conflict
		}
		if _, e = tx.Exec("CREATE SCHEMA pascal; REVOKE ALL ON SCHEMA pascal FROM PUBLIC;" + postgresSchema); e != nil {
			return e
		}
		version = 10
		id = secret()
		if _, e = tx.Exec("INSERT INTO pascal_meta VALUES(TRUE,?,?)", version, id); e != nil {
			return e
		}
		f, err := os.OpenFile(marker, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
		if err != nil {
			return err
		}
		if _, err = f.WriteString(id); err == nil {
			err = f.Sync()
		}
		if closeErr := f.Close(); err == nil {
			err = closeErr
		}
		if err != nil {
			os.Remove(marker)
			return err
		}
		created = true
	}
	if version == 10 {
		if _, e = tx.Exec(lifecycleSchema + "UPDATE pascal_meta SET version=11 WHERE singleton"); e != nil {
			return e
		}
		version = 11
	}
	if version == 11 {
		if _, e = tx.Exec(webPostgres); e != nil {
			return e
		}
		version = 12
	}
	if version == 12 {
		if _, e = tx.Exec(assertionSchema + "UPDATE pascal_meta SET version=13 WHERE singleton"); e != nil {
			return e
		}
		version = 13
	}
	if version == 13 {
		if _, e = tx.Exec(hostedSchema + "UPDATE pascal_meta SET version=14 WHERE singleton"); e != nil {
			return e
		}
		version = 14
	}
	if version == 14 {
		if _, e = tx.Exec(jobSchema + "UPDATE pascal_meta SET version=15 WHERE singleton"); e != nil {
			return e
		}
		version = 15
	}
	if version == 15 {
		if e = migratePlatforms(tx); e != nil {
			return e
		}
		if _, e = tx.Exec("UPDATE pascal_meta SET version=16 WHERE singleton"); e != nil {
			return e
		}
		version = 16
	}
	if version == 16 {
		if _, e = tx.Exec(environmentSchema + "UPDATE pascal_meta SET version=17 WHERE singleton"); e != nil {
			return e
		}
		version = 17
	}
	if version == 17 {
		if _, e = tx.Exec(deskSchema + "UPDATE pascal_meta SET version=18 WHERE singleton"); e != nil {
			return e
		}
		version = 18
	}
	if version == 18 {
		if _, e = tx.Exec(gapSchema + "UPDATE pascal_meta SET version=19 WHERE singleton"); e != nil {
			return e
		}
		version = 19
	}
	if version != 19 {
		return errors.New("unsupported PostgreSQL schema")
	}
	if source != nil {
		if e = importPostgres(tx, source); e != nil {
			return e
		}
	}
	// An interrupted COMMIT may have succeeded on the server. Keep the
	// binding in that case so a reconnect can verify it.
	created = false
	if e = tx.Commit(); e != nil {
		return e
	}
	connections.binding.Store(&id)
	return nil
}
