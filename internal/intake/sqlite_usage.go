package intake

import (
	"context"
	"database/sql"
)

// A full index count every five minutes can block the single SQLite writer
// longer than an Agent heartbeat. Keep counts in the same transaction as
// the rows. TEMP objects belong to this connection and never enter a backup.
// Space and period are immutable. Rollup updates replace only the payload.
const sqliteCounts = `
CREATE TEMP TABLE IF NOT EXISTS history_counts(
 space TEXT PRIMARY KEY, version INTEGER NOT NULL, raw INTEGER NOT NULL, probes INTEGER NOT NULL,
 minutes INTEGER NOT NULL, hours INTEGER NOT NULL, days INTEGER NOT NULL,
 rawAt INTEGER, probesAt INTEGER, minutesAt INTEGER, hoursAt INTEGER, daysAt INTEGER) WITHOUT ROWID;
CREATE TEMP TRIGGER IF NOT EXISTS history_count_raw_in AFTER INSERT ON main.samples BEGIN
 UPDATE history_counts SET raw=raw+1 WHERE space=NEW.space AND NEW.received<=rawAt;
END;
CREATE TEMP TRIGGER IF NOT EXISTS history_count_raw_out AFTER DELETE ON main.samples BEGIN
 UPDATE history_counts SET raw=raw-1 WHERE space=OLD.space AND OLD.received<=rawAt;
END;
CREATE TEMP TRIGGER IF NOT EXISTS history_count_probe_in AFTER INSERT ON main.probe_samples BEGIN
 UPDATE history_counts SET probes=probes+1 WHERE space=NEW.space AND NEW.at<=probesAt;
END;
CREATE TEMP TRIGGER IF NOT EXISTS history_count_probe_out AFTER DELETE ON main.probe_samples BEGIN
 UPDATE history_counts SET probes=probes-1 WHERE space=OLD.space AND OLD.at<=probesAt;
END;
CREATE TEMP TRIGGER IF NOT EXISTS history_count_bucket_in AFTER INSERT ON main.aggregates BEGIN
 UPDATE history_counts SET minutes=minutes+(NEW.period=60 AND coalesce(NEW.at<=minutesAt,0)), hours=hours+(NEW.period=3600 AND coalesce(NEW.at<=hoursAt,0)),
 days=days+(NEW.period=86400 AND coalesce(NEW.at<=daysAt,0)) WHERE space=NEW.space;
END;
CREATE TEMP TRIGGER IF NOT EXISTS history_count_bucket_out AFTER DELETE ON main.aggregates BEGIN
 UPDATE history_counts SET minutes=minutes-(OLD.period=60 AND coalesce(OLD.at<=minutesAt,0)), hours=hours-(OLD.period=3600 AND coalesce(OLD.at<=hoursAt,0)),
 days=days-(OLD.period=86400 AND coalesce(OLD.at<=daysAt,0)) WHERE space=OLD.space;
END;`

// Each cursor includes the whole timestamp, even if a batch ends on a tie.
// NULL means no rows counted yet. Once a tier is complete its triggers
// track all changes, including late arrivals and retention deletes.
const counted = int64(1<<63 - 1)

func sqliteUsageBatch(tx *sql.Tx, space string) (*usage, error) {
	if _, err := tx.Exec(sqliteCounts); err != nil {
		return nil, err
	}
	// External commits bypass the TEMP triggers. Restart on a new data_version.
	var version int64
	if err := tx.QueryRow("PRAGMA main.data_version").Scan(&version); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(`INSERT INTO temp.history_counts(space,version,raw,probes,minutes,hours,days) VALUES(?,?,0,0,0,0,0)
 ON CONFLICT(space) DO UPDATE SET version=excluded.version,raw=0,probes=0,minutes=0,hours=0,days=0,
 rawAt=NULL,probesAt=NULL,minutesAt=NULL,hoursAt=NULL,daysAt=NULL WHERE version<>excluded.version`, space, version); err != nil {
		return nil, err
	}
	var u usage
	var positions [5]sql.NullInt64
	err := tx.QueryRow("SELECT raw,probes,minutes,hours,days,rawAt,probesAt,minutesAt,hoursAt,daysAt FROM temp.history_counts WHERE space=?", space).
		Scan(&u.Raw, &u.Probes, &u.Minutes, &u.Hours, &u.Days, &positions[0], &positions[1], &positions[2], &positions[3], &positions[4])
	if err != nil {
		return nil, err
	}
	for i, tier := range []struct {
		field, source, stamp string
		total                *int64
	}{
		{"raw", "samples WHERE space=?", "received", &u.Raw},
		{"probes", "probe_samples WHERE space=?", "at", &u.Probes},
		{"minutes", "aggregates WHERE space=? AND period=60", "at", &u.Minutes},
		{"hours", "aggregates WHERE space=? AND period=3600", "at", &u.Hours},
		{"days", "aggregates WHERE space=? AND period=86400", "at", &u.Days},
	} {
		pos := positions[i]
		if pos.Int64 == counted {
			continue
		}
		from := " FROM " + tier.source
		args := []any{space}
		if pos.Valid {
			from += " AND " + tier.stamp + ">?"
			args = append(args, pos.Int64)
		}
		var end int64
		err := tx.QueryRow("SELECT "+tier.stamp+from+" ORDER BY "+tier.stamp+" LIMIT 1 OFFSET 2047", args...).Scan(&end)
		if err == sql.ErrNoRows {
			end = counted
		} else if err != nil {
			return nil, err
		}
		var n int64
		if err := tx.QueryRow("SELECT count(*)"+from+" AND "+tier.stamp+"<=?", append(args, end)...).Scan(&n); err != nil {
			return nil, err
		}
		*tier.total += n
		if _, err := tx.Exec("UPDATE temp.history_counts SET "+tier.field+"=?, "+tier.field+"At=? WHERE space=?", *tier.total, end, space); err != nil {
			return nil, err
		}
		if end != counted {
			return nil, nil
		}
	}
	return &u, nil
}

func (db *Store) prepareHistory(ctx context.Context) error {
	var spaces []string
	rows, err := db.QueryContext(ctx, "SELECT id FROM spaces")
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return err
		}
		spaces = append(spaces, id)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, space := range spaces {
		for {
			tx, err := db.BeginTx(ctx, nil)
			if err != nil {
				return err
			}
			u, err := sqliteUsageBatch(tx, space)
			if err != nil {
				tx.Rollback()
				return err
			}
			if err = tx.Commit(); err != nil {
				return err
			}
			if u != nil {
				break
			}
		}
	}
	return nil
}

func sqliteUsage(tx *sql.Tx, space string) (*usage, error) {
	for {
		u, err := sqliteUsageBatch(tx, space)
		if u != nil || err != nil {
			return u, err
		}
	}
}
