package intake

import (
	"database/sql"
	"encoding/json"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

type assetView struct {
	Revision, Received int64
	Service            *discovery.Service `json:",omitempty"`
	Policy             overrides
	Events             []incident
}

// Only expose evidence for this confirmed revision, never the host's entire
// inventory or a newer discovery proposal that has not been accepted.
func readAsset(tx *sql.Tx, space, key string, now int64) (*assetView, error) {
	var d assetView
	var instance string
	var raw []byte
	e := tx.QueryRow(`SELECT r.revision,s.received,coalesce(json_extract(CAST(r.node AS TEXT),'$.instance'),''),
 CASE WHEN json_extract(CAST(r.node AS TEXT),'$.instance') IS NOT NULL THEN s.snapshot END
 FROM resources r JOIN scans s ON r.space=s.workspace AND r.host=s.host AND r.revision=s.revision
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
	}
	p, e := effective(tx, space, key)
	if e != nil {
		return nil, e
	}
	d.Policy = visibleFields(p)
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
