package intake

import "database/sql"

// A full index count every five minutes can block the single SQLite writer
// longer than an Agent heartbeat. Keep counts in the same transaction as
// the rows. TEMP objects belong to this connection and never enter a backup.
// Space and period are immutable. Rollup updates replace only the payload.
const sqliteCounts = `
CREATE TEMP TABLE IF NOT EXISTS history_counts(
 space TEXT PRIMARY KEY, version INTEGER NOT NULL, raw INTEGER NOT NULL, probes INTEGER NOT NULL,
 minutes INTEGER NOT NULL, hours INTEGER NOT NULL, days INTEGER NOT NULL) WITHOUT ROWID;
CREATE TEMP TRIGGER IF NOT EXISTS history_count_raw_in AFTER INSERT ON main.samples BEGIN
 UPDATE history_counts SET raw=raw+1 WHERE space=NEW.space;
END;
CREATE TEMP TRIGGER IF NOT EXISTS history_count_raw_out AFTER DELETE ON main.samples BEGIN
 UPDATE history_counts SET raw=raw-1 WHERE space=OLD.space;
END;
CREATE TEMP TRIGGER IF NOT EXISTS history_count_probe_in AFTER INSERT ON main.probe_samples BEGIN
 UPDATE history_counts SET probes=probes+1 WHERE space=NEW.space;
END;
CREATE TEMP TRIGGER IF NOT EXISTS history_count_probe_out AFTER DELETE ON main.probe_samples BEGIN
 UPDATE history_counts SET probes=probes-1 WHERE space=OLD.space;
END;
CREATE TEMP TRIGGER IF NOT EXISTS history_count_bucket_in AFTER INSERT ON main.aggregates BEGIN
 UPDATE history_counts SET minutes=minutes+(NEW.period=60), hours=hours+(NEW.period=3600),
 days=days+(NEW.period=86400) WHERE space=NEW.space;
END;
CREATE TEMP TRIGGER IF NOT EXISTS history_count_bucket_out AFTER DELETE ON main.aggregates BEGIN
 UPDATE history_counts SET minutes=minutes-(OLD.period=60), hours=hours-(OLD.period=3600),
 days=days-(OLD.period=86400) WHERE space=OLD.space;
END;`

func sqliteUsage(tx *sql.Tx, space string) (*usage, error) {
	if _, err := tx.Exec(sqliteCounts); err != nil {
		return nil, err
	}
	// BEGIN IMMEDIATE excludes other writers. A different connection's
	// commits change data_version without firing this connection's triggers.
	var version int64
	if err := tx.QueryRow("PRAGMA main.data_version").Scan(&version); err != nil {
		return nil, err
	}
	u := new(usage)
	err := tx.QueryRow("SELECT raw,probes,minutes,hours,days FROM temp.history_counts WHERE space=? AND version=?", space, version).
		Scan(&u.Raw, &u.Probes, &u.Minutes, &u.Hours, &u.Days)
	if err != sql.ErrNoRows {
		return u, err
	}
	u, err = countSamples(tx, space)
	if err != nil {
		return nil, err
	}
	_, err = tx.Exec("INSERT OR REPLACE INTO temp.history_counts VALUES(?,?,?,?,?,?,?)", space, version, u.Raw, u.Probes, u.Minutes, u.Hours, u.Days)
	return u, err
}
