package intake

import (
	"bytes"
	"database/sql"
	"os"
	"path/filepath"
	"strings"

	"github.com/lib/pq"
)

type RowDelta struct {
	Added   int64
	Removed int64
	Changed int64
}

type BackupComparison struct {
	Equal                bool
	Tables               int
	KeyChanged           bool
	NotificationsChanged bool
	Changes              map[string]RowDelta
}

// Restore privately first so both sides pass the normal backup checks and
// use this binary's schema. Never open a live store or run its scheduler.
func CompareBackups(scratch, before, after string) (BackupComparison, error) {
	var empty BackupComparison
	if !privatePath(scratch, true) {
		return empty, invalid
	}
	base, err := filepath.Abs(scratch)
	if err != nil {
		return empty, err
	}
	tmp, err := os.MkdirTemp(base, ".compare-")
	if err != nil {
		return empty, err
	}
	defer os.RemoveAll(tmp)
	a, b := filepath.Join(tmp, "a"), filepath.Join(tmp, "b")
	if err = Restore(before, a); err != nil {
		return empty, err
	}
	if err = Restore(after, b); err != nil {
		return empty, err
	}
	report := BackupComparison{Changes: make(map[string]RowDelta)}
	for name, changed := range map[string]*bool{"channels.key": &report.KeyChanged, "notifications.json": &report.NotificationsChanged} {
		x, ex := os.ReadFile(filepath.Join(a, name))
		y, ey := os.ReadFile(filepath.Join(b, name))
		if ex != nil && !os.IsNotExist(ex) || ey != nil && !os.IsNotExist(ey) {
			return empty, invalid
		}
		*changed = os.IsNotExist(ex) != os.IsNotExist(ey) || !bytes.Equal(x, y)
	}
	uri := func(dir string) string {
		u := sqliteFile(filepath.Join(dir, "intake.sqlite"))
		u.RawQuery = "mode=ro&immutable=1"
		return u.String()
	}
	db, err := sql.Open("sqlite", uri(a))
	if err != nil {
		return empty, err
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if _, err = db.Exec("ATTACH DATABASE ? AS candidate", uri(b)); err != nil {
		return empty, err
	}
	for _, schema := range []string{"main", "candidate"} {
		var count int
		if err = db.QueryRow("SELECT count(*) FROM " + schema + ".sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*'").Scan(&count); err != nil || count != len(portableTables) {
			return empty, invalid
		}
	}
	for _, table := range portableTables {
		delta, err := compareTable(db, table)
		if err != nil {
			return empty, err
		}
		if delta != (RowDelta{}) {
			report.Changes[table] = delta
		}
		report.Tables++
	}
	report.Equal = len(report.Changes) == 0 && !report.KeyChanged && !report.NotificationsChanged
	return report, nil
}

// Match on all primary key columns, including the workspace. Counts alone
// would miss equal-sized inserts/deletes and edits to an existing identity.
func compareTable(db *sql.DB, table string) (RowDelta, error) {
	var d RowDelta
	var mismatch int
	if err := db.QueryRow(`SELECT EXISTS(
 SELECT 1 FROM pragma_table_info(?, 'main') a FULL JOIN pragma_table_info(?, 'candidate') b
 ON a.name=b.name WHERE a.name IS NULL OR b.name IS NULL OR a.pk<>b.pk OR a.type<>b.type)`, table, table).Scan(&mismatch); err != nil || mismatch != 0 {
		return d, invalid
	}
	rows, err := db.Query("SELECT name,pk FROM pragma_table_info(?, 'main') ORDER BY cid", table)
	if err != nil {
		return d, err
	}
	var keys, changes, nulls []string
	var first string
	for rows.Next() {
		var col string
		var pk int
		if err = rows.Scan(&col, &pk); err != nil {
			rows.Close()
			return d, err
		}
		c := pq.QuoteIdentifier(col)
		if pk != 0 {
			keys = append(keys, "a."+c+"=b."+c)
			nulls = append(nulls, c+" IS NULL")
			first = c
		} else {
			changes = append(changes, "a."+c+" IS NOT b."+c)
		}
	}
	if err = rows.Err(); err != nil {
		return d, err
	}
	if err = rows.Close(); err != nil {
		return d, err
	}
	if len(keys) == 0 {
		return d, invalid
	}
	t := pq.QuoteIdentifier(table)
	invalidKey := strings.Join(nulls, " OR ")
	var total, matched, bad int64
	if err = db.QueryRow("SELECT count(*),count(*) FILTER(WHERE "+invalidKey+") FROM candidate."+t).Scan(&total, &bad); err != nil || bad != 0 {
		return d, invalid
	}
	if len(changes) == 0 {
		changes = []string{"0"}
	}
	query := "SELECT count(b." + first + "),count(*) FILTER(WHERE b." + first + " IS NULL)," +
		"count(*) FILTER(WHERE b." + first + " IS NOT NULL AND (" + strings.Join(changes, " OR ") + "))," +
		"count(*) FILTER(WHERE a." + strings.Join(nulls, " OR a.") + ") FROM main." + t + " a LEFT JOIN candidate." + t + " b ON " + strings.Join(keys, " AND ")
	if err = db.QueryRow(query).Scan(&matched, &d.Removed, &d.Changed, &bad); err != nil {
		return d, err
	}
	if bad != 0 || matched > total {
		return d, invalid
	}
	d.Added = total - matched
	return d, nil
}
