package intake

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/lib/pq"
	"modernc.org/sqlite"
)

// Parent rows precede their references. A backup is data only. Never take
// SQL, schema names, sequence values or connection settings from a dump.
var portableTables = strings.Fields(`
 invitations devices scans accounts spaces members gap_states gap_reads discovery_desks sessions joins audit
 projects project_environments resources project_resources dependencies dismissed_dependencies checks ignored imports
 telemetry tasks protocols samples incidents subscriptions deliveries policies
 destinations registrations aggregates scoped_policies incident_actions
 topology_versions agent_cost host_profiles probes probe_targets probe_samples
 scan_requests resource_lifecycle http_assertions hosted_apps job_monitors`)

func (db *Store) storageBytes() (int64, error) {
	if db.postgres {
		var size int64
		e := db.QueryRow("SELECT pg_database_size(current_database())").Scan(&size)
		return size, e
	}
	f, e := os.Stat(filepath.Join(db.dir, "intake.sqlite"))
	if e != nil {
		return 0, e
	}
	return f.Size(), nil
}

// Release the sole writer between bounded steps. A different source
// connection would restart the copy on every concurrent commit.
func (db *Store) copySQLite(ctx context.Context, target string, automatic bool) error {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Minute)
	defer cancel()
	var active *sqlite.Backup
	for {
		acquire := ctx
		if active != nil {
			// Even after cancellation we must finish on the owning connection.
			acquire = context.Background()
		}
		conn, err := db.Conn(acquire)
		if err != nil {
			return err
		}
		more := false
		err = conn.Raw(func(raw any) error {
			c, ok := raw.(*guardedConn)
			if !ok || c.copying != active {
				return errors.New("backup connection unavailable")
			}
			if e := ctx.Err(); e != nil {
				return errors.Join(e, c.finishCopy())
			}
			if active == nil {
				b, e := c.NewBackup(target)
				if e != nil {
					return e
				}
				c.copying = b
				active = b
			}
			var e error
			more, e = active.Step(128)
			if !more || e != nil {
				return errors.Join(e, c.finishCopy())
			}
			return nil
		})
		conn.Close()
		if err != nil || !more {
			return err
		}
		if automatic {
			time.Sleep(time.Millisecond)
		}
	}
}

func (db *Store) exportData(ctx context.Context, stage string, automatic bool) error {
	if !db.postgres {
		tmp, e := filepath.Abs(filepath.Join(stage, "working.sqlite"))
		if e != nil {
			return e
		}
		u := sqliteFile(tmp)
		if e = db.copySQLite(ctx, u.String(), automatic); e != nil {
			return errors.Join(errBackupCopy, e)
		}
		// Compact the private copy and remove free pages before publishing.
		u.RawQuery = "mode=ro"
		source, e := sql.Open("sqlite", u.String())
		if e != nil {
			return e
		}
		dest := filepath.Join(stage, "intake.sqlite")
		_, e = source.ExecContext(ctx, "VACUUM INTO ?", dest)
		if err := errors.Join(e, source.Close()); err != nil {
			return err
		}
		if e = os.Remove(tmp); e != nil {
			return e
		}
		return os.Chmod(dest, 0600)
	}
	// A single MVCC snapshot, independent of the monitor's write transaction.
	from, e := db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	if e != nil {
		return e
	}
	defer from.Rollback()
	dest, e := Open(stage)
	if e != nil {
		return e
	}
	defer dest.Close()
	to, e := dest.BeginTx(ctx, nil)
	if e != nil {
		return e
	}
	defer to.Rollback()
	// This trigger is for new events only. Preserve the original fault message
	// even if a later reading changed it.
	var trigger string
	if e = to.QueryRow("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='fault_message'").Scan(&trigger); e != nil {
		return e
	}
	if _, e = to.Exec("DROP TRIGGER fault_message"); e != nil {
		return e
	}
	for _, table := range portableTables {
		if e = copyTable(ctx, from, to, table, false); e != nil {
			return e
		}
	}
	if _, e = to.Exec(trigger); e != nil {
		return e
	}
	return to.Commit()
}

func importPostgres(to *sql.Tx, source *Store) error {
	from, e := source.Begin()
	if e != nil {
		return e
	}
	defer from.Rollback()
	if _, e = to.Exec("ALTER TABLE incidents DISABLE TRIGGER fault_message"); e != nil {
		return e
	}
	for _, table := range portableTables {
		if e = copyTable(context.Background(), from, to, table, true); e != nil {
			return e
		}
	}
	if _, e = to.Exec("ALTER TABLE incidents ENABLE TRIGGER fault_message"); e != nil {
		return e
	}
	for _, table := range []string{"audit", "deliveries", "incident_actions", "topology_versions"} {
		if _, e = to.Exec("SELECT setval(pg_get_serial_sequence('" + table + "','id'), coalesce(max(id),0)+1, false) FROM " + table); e != nil {
			return e
		}
	}
	// A restored database may start checking retention immediately, before
	// autovacuum has statistics for any of its high-volume history tables.
	_, e = to.Exec("ANALYZE samples, aggregates, probe_samples")
	return e
}

const portableBatchSize = 4096

// Bound memory to one row. SQLite's dynamic column types and PostgreSQL's
// bytea/text both round-trip through database/sql without JSON conversion.
func copyTable(ctx context.Context, from, to *sql.Tx, table string, intoPG bool) error {
	order := ""
	if table == "spaces" || table == "tasks" {
		order = " ORDER BY rowid"
	}
	read := "SELECT * FROM " + table + order
	// A single PostgreSQL SELECT can hit statement_timeout while the
	// SQLite writer consumes a large table. Keep all fetches in the same
	// repeatable-read transaction without relaxing the connection limits.
	if !intoPG {
		if _, e := from.ExecContext(ctx, "DECLARE pascal_export NO SCROLL CURSOR FOR "+read); e != nil {
			return e
		}
		read = "FETCH FORWARD " + strconv.Itoa(portableBatchSize) + " FROM pascal_export"
	}
	rows, e := from.QueryContext(ctx, read)
	if e != nil {
		return e
	}
	defer func() { rows.Close() }()
	cols, e := rows.Columns()
	if e != nil {
		return e
	}
	names := make([]string, 0, len(cols))
	for i, col := range cols {
		if !intoPG && col == "rowid" && order != "" && i == len(cols)-1 {
			continue
		}
		names = append(names, col)
	}
	var query string
	if intoPG {
		query = pq.CopyIn(table, names...)
	} else {
		for i, col := range names {
			names[i] = pq.QuoteIdentifier(col)
		}
		query = "INSERT INTO " + table + " (" + strings.Join(names, ",") + ") VALUES (" + strings.Repeat("?,", len(names)-1) + "?)"
	}
	// Bound the reverse COPY as well. Only a statement ends at a batch
	// boundary, never the transaction that installs the restored schema.
	for {
		n, err := copyBatch(ctx, rows, to, query, cols, len(names), intoPG)
		if err != nil {
			return err
		}
		if n < portableBatchSize {
			break
		}
		if !intoPG {
			if err := rows.Close(); err != nil {
				return err
			}
			next, err := from.QueryContext(ctx, read)
			if err != nil {
				return err
			}
			rows = next
		}
	}
	if !intoPG {
		_, e = from.ExecContext(ctx, "CLOSE pascal_export")
	}
	return e
}

func copyBatch(ctx context.Context, rows *sql.Rows, to *sql.Tx, query string, cols []string, width int, intoPG bool) (int, error) {
	stmt, e := to.PrepareContext(ctx, query)
	if e != nil {
		return 0, e
	}
	defer stmt.Close()
	values := make([]any, len(cols))
	args := make([]any, len(cols))
	for i := range args {
		args[i] = &values[i]
	}
	n := 0
	for n < portableBatchSize && rows.Next() {
		n++
		if e = rows.Scan(args...); e != nil {
			return 0, e
		}
		if intoPG {
			for i, col := range cols {
				switch col {
				case "snapshot", "topology", "node", "plan", "health", "choices", "result", "payload", "config":
					if raw, ok := values[i].([]byte); ok {
						values[i] = string(raw)
					}
				}
			}
		}
		if _, e = stmt.ExecContext(ctx, values[:width]...); e != nil {
			return 0, e
		}
	}
	if e = rows.Err(); e != nil {
		return 0, e
	}
	if intoPG {
		if _, e = stmt.ExecContext(ctx); e != nil {
			return 0, e
		}
	}
	return n, stmt.Close()
}

// Restore into a new state directory and an unused database schema only.
// Verification runs offline, with no monitor, task, or delivery workers.
func RestorePostgres(src, dst, file string) error {
	if _, e := os.Lstat(dst); !os.IsNotExist(e) {
		return invalid
	}
	stage, e := os.MkdirTemp(filepath.Dir(dst), ".pascal-restore-")
	if e != nil {
		return e
	}
	defer os.RemoveAll(stage)
	tmp := filepath.Join(stage, "verified")
	if e = Restore(src, tmp); e != nil {
		return e
	}
	db, e := Open(tmp)
	if e != nil {
		return e
	}
	defer db.Close()
	if e = os.Mkdir(dst, 0700); e != nil {
		return e
	}
	done := false
	defer func() {
		if !done {
			if _, err := os.Lstat(filepath.Join(dst, "postgres.id")); os.IsNotExist(err) {
				os.RemoveAll(dst)
			}
		}
	}()
	for _, n := range []string{"channels.key", "notifications.json"} {
		if _, e = os.Lstat(filepath.Join(tmp, n)); os.IsNotExist(e) && n == "notifications.json" {
			continue
		}
		if e = copyPrivate(filepath.Join(tmp, n), filepath.Join(dst, n)); e != nil {
			return e
		}
	}
	pg, e := openPostgres(dst, file, db)
	if e != nil {
		return e
	}
	done = true
	return pg.Close()
}
