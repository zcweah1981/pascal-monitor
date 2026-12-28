package intake

import (
	"database/sql"
	"encoding/json"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

type assetView struct {
	Quality            *siteQuality `json:",omitempty"`
	Instances          []instancePeriod
	MoreInstances      bool `json:",omitempty"`
	Revision, Received int64
	Service            *discovery.Service `json:",omitempty"`
	Policy             overrides
	Events             []incident
}

// Return the same default trend for deep links and in-page selections.
func (o *overview) readDetail(tx *sql.Tx, key string, now int64) error {
	var err error
	o.Asset, err = readAsset(tx, o.Space, key, now, false)
	if err != nil {
		return err
	}
	return sampleHistory(tx, o, input{Target: key, Revision: 1}, now)
}

type instancePeriod struct {
	Instance           string
	First, Last, Count int64
}

// Build observed runs from retained raw points, never from discovery guesses.
// A -> B -> A is three periods. An unknown reading is not an instance.
func (d *assetView) readInstances(tx *sql.Tx, space, key string) error {
	d.Instances = []instancePeriod{}
	rows, err := tx.Query(`SELECT at,json_extract(CAST(payload AS TEXT),'$.Instance') FROM samples
 WHERE space=? AND resource=? ORDER BY at DESC`, space, key)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var at int64
		var id sql.NullString
		if err = rows.Scan(&at, &id); err != nil {
			return err
		}
		if id.String == "" {
			continue
		}
		n := len(d.Instances)
		if n > 0 && d.Instances[n-1].Instance == id.String {
			d.Instances[n-1].First = at
			d.Instances[n-1].Count++
			continue
		}
		if n == 100 {
			d.MoreInstances = true
			break
		}
		d.Instances = append(d.Instances, instancePeriod{id.String, at, at, 1})
	}
	return rows.Err()
}

// Only expose evidence for this confirmed revision, never the host's entire
// inventory or a newer discovery proposal that has not been accepted.
func readAsset(tx *sql.Tx, space, key string, now int64, history bool) (*assetView, error) {
	var d assetView
	var instance string
	var raw []byte
	e := tx.QueryRow(`SELECT coalesce(r.revision,0),coalesce(s.received,0),coalesce(json_extract(CAST(r.node AS TEXT),'$.instance'),''),
 CASE WHEN json_extract(CAST(r.node AS TEXT),'$.instance') IS NOT NULL THEN s.snapshot END
 FROM resources r LEFT JOIN scans s ON r.space=s.workspace AND r.host=s.host AND r.revision=s.revision
 WHERE r.space=? AND r.key=?`, space, key).Scan(&d.Revision, &d.Received, &instance, &raw)
	if e == sql.ErrNoRows {
		return nil, conflict
	}
	if e != nil {
		return nil, e
	}
	if instance != "" {
		var snap discovery.Snapshot
		if e = json.Unmarshal(raw, &snap); e != nil {
			return nil, e
		}
		for _, service := range snap.Services {
			if service.Instance == instance {
				d.Service = &service
				break
			}
		}
		if history {
			if e = d.readInstances(tx, space, key); e != nil {
				return nil, e
			}
		}
	}
	p, e := effective(tx, space, key)
	if e != nil {
		return nil, e
	}
	d.Policy = visibleFields(p)
	var since int64
	e = tx.QueryRow("SELECT since FROM checks WHERE space=? AND resource=? AND kind='http'", space, key).Scan(&since)
	if e == nil {
		q := &siteQuality{Since: max(now-86400, since), Until: now}
		if err := q.read(tx, space, key); err != nil {
			return nil, err
		}
		d.Quality = q
	} else if e != sql.ErrNoRows {
		return nil, e
	}
	e = scanRows(tx, `SELECT id,resource,rule,message,opened,ended,phase,actor,muted,cluster FROM incidents
 WHERE space=? AND resource=? AND (ended=0 OR ended>=?) ORDER BY ended=0 DESC,opened DESC LIMIT 100`, func(row *sql.Rows) error {
		var i incident
		if e := row.Scan(&i.ID, &i.Key, &i.Rule, &i.Message, &i.Opened, &i.Ended, &i.Phase, &i.Actor, &i.Muted, &i.Cluster); e != nil {
			return e
		}
		d.Events = append(d.Events, i)
		return nil
	}, space, key, now-30*86400)
	return &d, e
}

type siteQuality struct {
	Since, Until, First, Last, LastFailure int64
	OK, Warn, Failed, Unknown, Timed       int
	PeakMS                                 *int
	LastFailureText                        string
}

func (q *siteQuality) read(tx *sql.Tx, space, key string) error {
	return scanRows(tx, "SELECT at,payload FROM samples WHERE space=? AND resource=? AND at>=? AND at<=? AND received>=? ORDER BY at", func(row *sql.Rows) error {
		var raw []byte
		if err := row.Scan(&q.Last, &raw); err != nil {
			return err
		}
		if q.First == 0 {
			q.First = q.Last
		}
		var v point
		if err := json.Unmarshal(raw, &v); err != nil {
			return err
		}
		switch v.State {
		case "ok":
			q.OK++
		case "warn":
			q.Warn++
		case "bad":
			q.Failed++
			q.LastFailure = q.Last
			q.LastFailureText = v.Text
		default:
			q.Unknown++
		}
		if v.MS != nil {
			q.Timed++
			if q.PeakMS == nil || *v.MS > *q.PeakMS {
				q.PeakMS = v.MS
			}
		}
		return nil
	}, space, key, q.Since, q.Until, q.Since)
}
