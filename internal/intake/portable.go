package intake

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"strings"

	"github.com/lib/pq"
)

// Parent rows precede their references. A backup is data only. Never take
// SQL, schema names, sequence values or connection settings from a dump.
var portableTables = strings.Fields(`
 invitations devices scans accounts spaces members sessions joins audit
 projects resources project_resources dependencies checks ignored imports
 telemetry tasks protocols samples incidents subscriptions deliveries policies
 destinations registrations aggregates scoped_policies incident_actions
 topology_versions agent_cost host_profiles probes probe_targets probe_samples
 scan_requests resource_lifecycle`)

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

func (db *Store) exportData(ctx context.Context, stage string) error {
	if !db.postgres {
		source, e := sql.Open("sqlite", db.dsn+"&mode=ro")
		if e != nil {
			return e
		}
		defer source.Close()
		dest := filepath.Join(stage, "intake.sqlite")
		if _, e = source.ExecContext(ctx, "VACUUM INTO ?", dest); e != nil {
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
	return nil
}

// Bound memory to one row. SQLite's dynamic column types and PostgreSQL's
// bytea/text both round-trip through database/sql without JSON conversion.
func copyTable(ctx context.Context, from, to *sql.Tx, table string, intoPG bool) error {
	order := ""
	if table == "spaces" || table == "tasks" {
		order = " ORDER BY rowid"
	}
	rows, e := from.QueryContext(ctx, "SELECT * FROM "+table+order)
	if e != nil {
		return e
	}
	defer rows.Close()
	cols, e := rows.Columns()
	if e != nil {
		return e
	}
	names := make([]string, 0, len(cols))
	values := make([]any, len(cols))
	args := make([]any, len(cols))
	for i, col := range cols {
		args[i] = &values[i]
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
	stmt, e := to.PrepareContext(ctx, query)
	if e != nil {
		return e
	}
	defer stmt.Close()
	for rows.Next() {
		if e = rows.Scan(args...); e != nil {
			return e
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
		if _, e = stmt.ExecContext(ctx, values[:len(names)]...); e != nil {
			return e
		}
	}
	if e = rows.Err(); e != nil {
		return e
	}
	if intoPG {
		if _, e = stmt.ExecContext(ctx); e != nil {
			return e
		}
	}
	return stmt.Close()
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
