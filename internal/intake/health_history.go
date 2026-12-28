package intake

import (
	"database/sql"
	"encoding/json"
)

// Only fill gaps behind an accepted live reading. Do not touch the device
// heartbeat, notification state, current telemetry or maintenance queue.
func storeHistoricalPoint(tx *sql.Tx, space, key string, p point, now int64) error {
	var newer bool
	if err := tx.QueryRow(`SELECT seconds, EXISTS(SELECT 1 FROM samples WHERE space=? AND resource=? AND at>?)
 FROM checks WHERE space=? AND resource=?`, space, key, p.At, space, key).Scan(&p.Seconds, &newer); err != nil {
		return err
	}
	if !newer {
		return stale
	}
	margin := p.Seconds - min(3, p.Seconds/4)
	var occupied bool
	if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM samples WHERE space=? AND resource=? AND at>? AND at<?)", space, key, p.At-margin, p.At+margin).Scan(&occupied); err != nil || occupied {
		return err
	}
	var prev point
	var raw []byte
	err := tx.QueryRow("SELECT payload FROM samples WHERE space=? AND resource=? AND at<? AND at>=? ORDER BY at DESC LIMIT 1", space, key, p.At, p.At-p.Seconds*2).Scan(&raw)
	if err == nil {
		if err = json.Unmarshal(raw, &prev); err != nil {
			return err
		}
		p.deltas(prev, p.Seconds)
	} else if err != sql.ErrNoRows {
		return err
	}
	if p.Task != nil {
		p.taskHealth(point{}, p.Seconds)
	}
	p.Replayed = true
	raw, err = json.Marshal(p)
	if err != nil {
		return err
	}
	res, err := tx.Exec("INSERT INTO samples VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING", space, key, p.At, now, raw)
	if err != nil {
		return err
	}
	if n, e := res.RowsAffected(); e != nil || n == 0 {
		return e
	}
	return rollup(tx, space, key, p)
}
