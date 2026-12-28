package intake

import (
	"cmp"
	"database/sql"
	"encoding/json"
	"slices"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

const rescanSchema = `
ALTER TABLE imports ADD COLUMN applied INTEGER;
CREATE UNIQUE INDEX import_generation ON imports(space,applied) WHERE applied IS NOT NULL;
CREATE INDEX resource_host ON resources(space,host);
CREATE INDEX membership_resource ON project_resources(space,resource);
CREATE TABLE scan_requests(
 space TEXT NOT NULL,host TEXT NOT NULL,requested_ns INTEGER NOT NULL DEFAULT 0,previous INTEGER NOT NULL DEFAULT 0,
 completed INTEGER NOT NULL DEFAULT 0,revision INTEGER NOT NULL DEFAULT 0,awaiting INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(space,host),FOREIGN KEY(space,host) REFERENCES devices(workspace,host));
-- A v9 draft did not retain the credential generation that produced it.
UPDATE imports SET expires=0 WHERE confirmed IS NULL;
INSERT INTO scan_requests(space,host,awaiting)
 SELECT d.workspace,d.host,1 FROM devices d JOIN scans s ON s.workspace=d.workspace AND s.host=d.host
 WHERE d.credential IS NOT NULL GROUP BY d.workspace,d.host,d.paired HAVING max(s.received)<=d.paired;
CREATE TRIGGER reset_scan_request AFTER UPDATE OF credential ON devices WHEN OLD.credential IS NOT NEW.credential BEGIN
 DELETE FROM imports WHERE space=NEW.workspace AND host=NEW.host AND confirmed IS NULL;
 INSERT INTO scan_requests(space,host,awaiting) VALUES(NEW.workspace,NEW.host,1)
 ON CONFLICT(space,host) DO UPDATE SET requested_ns=0,previous=0,completed=0,revision=0,awaiting=1;
END;
PRAGMA user_version=10;`

const rescanTTL = 120

// Coalesce repeated requests. No paths, commands or extra permissions can
// be sent to the device. A batch is all-or-nothing, including its audit.
func (o *overview) requestScans(tx *sql.Tx, hosts []string, at time.Time) error {
	now := at.Unix()
	if len(hosts) == 0 || len(hosts) > 20 {
		return badBody
	}
	seen := map[string]bool{}
	for _, host := range hosts {
		if !discovery.ValidIdentifier(host) || seen[host] {
			return badBody
		}
		seen[host] = true
		var online bool
		if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM devices WHERE workspace=? AND host=?
 AND credential IS NOT NULL AND heartbeat>?)`, o.Space, host, now-90).Scan(&online); err != nil {
			return err
		}
		if !online {
			return conflict
		}
		res, err := tx.Exec(`INSERT INTO scan_requests(space,host,requested_ns,previous)
 VALUES(?,?,?,(SELECT coalesce(max(revision),0) FROM scans WHERE workspace=? AND host=?))
 ON CONFLICT(space,host) DO UPDATE SET requested_ns=excluded.requested_ns,previous=excluded.previous,completed=0,revision=0
 WHERE scan_requests.completed>0 OR scan_requests.requested_ns/1000000000<=?`, o.Space, host, at.UnixNano(), o.Space, host, now-rescanTTL)
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return err
		}
		if n > 0 {
			if err = audit(tx, now, o.User, o.Space, "rescan", host); err != nil {
				return err
			}
		}
	}
	return nil
}

func (db *Store) heartbeat(token string) (map[string]bool, error) {
	now := db.now().Unix()
	var rescan bool
	err := db.QueryRow(`UPDATE devices SET heartbeat=? WHERE credential=? RETURNING EXISTS(
 SELECT 1 FROM scan_requests r WHERE r.space=devices.workspace AND r.host=devices.host AND r.completed=0 AND r.requested_ns/1000000000>?)`,
		now, digest(token), now-rescanTTL).Scan(&rescan)
	if err != nil {
		return nil, err
	}
	ack := map[string]bool{"ok": true}
	if rescan {
		ack["rescan"] = true
	}
	return ack, nil
}

// Compare sets rather than the enumeration order of Docker and proxy sources.
// Clone the nested slices: callers may still be using the original snapshot.
func scanPayload(s discovery.Snapshot) ([]byte, error) {
	s.CollectedAt = time.Time{}
	// Volatile execution results live in the refreshed preview, not discovery identity.
	s.Runs = nil
	s.Units = slices.Clone(s.Units)
	slices.Sort(s.Units)
	s.OneShot = slices.Clone(s.OneShot)
	slices.Sort(s.OneShot)
	s.Services = append([]discovery.Service{}, s.Services...)
	for i := range s.Services {
		networks := slices.Clone(s.Services[i].Networks)
		slices.Sort(networks)
		s.Services[i].Networks = slices.Compact(networks)
	}
	slices.SortFunc(s.Services, func(a, b discovery.Service) int { return cmp.Compare(a.Name, b.Name) })
	s.Routes = append([]discovery.Route{}, s.Routes...)
	for i := range s.Routes {
		bindings := slices.Clone(s.Routes[i].Bindings)
		slices.SortFunc(bindings, func(a, b discovery.Binding) int {
			if a.Conditional != b.Conditional {
				if a.Conditional {
					return 1
				}
				return -1
			}
			return cmp.Or(cmp.Compare(a.Upstream, b.Upstream), cmp.Compare(a.Unresolved, b.Unresolved), cmp.Compare(a.Redirect, b.Redirect), cmp.Compare(a.Unit, b.Unit))
		})
		s.Routes[i].Bindings = bindings
	}
	slices.SortFunc(s.Routes, func(a, b discovery.Route) int { return cmp.Compare(a.Domain, b.Domain) })
	return json.Marshal(s)
}
