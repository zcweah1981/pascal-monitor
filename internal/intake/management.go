package intake

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

type workspace struct{ ID, Title, Role string }
type member struct {
	Name, Role string
	Expires    int64
}
type device struct {
	HistoryKey                             string `json:",omitempty"`
	Dormant                                bool
	Rescan                                 string
	Requested, Completed, ResultRevision   int64
	AwaitingScan                           bool
	Resources, Monitored                   int
	Group                                  string
	Tags                                   []string
	Host, State                            string
	Heartbeat, Received, Revision, Expires int64
}
type entry struct {
	At                    int64
	Actor, Action, Target string
}
type overview struct {
	Desk                    *discoveryDesk    `json:",omitempty"`
	Merge                   *mergePreview     `json:",omitempty"`
	Hosted                  *hostedPreview    `json:",omitempty"`
	Impact                  *impact           `json:",omitempty"`
	Asset                   *assetView        `json:",omitempty"`
	Pairs                   []hostPair        `json:",omitempty"`
	Reliability             *reliability      `json:",omitempty"`
	Board                   *board            `json:",omitempty"`
	Policy                  *policy           `json:",omitempty"`
	Usage                   *usage            `json:",omitempty"`
	History                 []point           `json:",omitempty"`
	Notify                  *notificationView `json:",omitempty"`
	Detail                  *deviceDetail     `json:",omitempty"`
	User, Space, Role, Code string
	Spaces                  []workspace
	Members                 []member
	Devices                 []device
	Audit                   []entry
	Scan                    *scanView   `json:",omitempty"`
	Catalog                 *catalog    `json:",omitempty"`
	Plan                    *importPlan `json:",omitempty"`
}

func deviceState(revoked bool, heartbeat, now int64) string {
	switch {
	case revoked:
		return "revoked"
	case heartbeat == 0:
		return "paired"
	case now-heartbeat >= 90:
		return "offline"
	default:
		return "online"
	}
}

func scanRows(tx *sql.Tx, query string, scan func(*sql.Rows) error, args ...any) error {
	rows, err := tx.Query(query, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		if err = scan(rows); err != nil {
			return err
		}
	}
	return rows.Err()
}

func (o *overview) read(tx *sql.Tx, now int64) error {
	err := scanRows(tx, `SELECT name,role,0 FROM members WHERE space=?
 UNION ALL SELECT name,role,expires FROM joins WHERE space=? AND expires>? ORDER BY 3,1`, func(r *sql.Rows) error {
		var m member
		if e := r.Scan(&m.Name, &m.Role, &m.Expires); e != nil {
			return e
		}
		o.Members = append(o.Members, m)
		return nil
	}, o.Space, o.Space, now)
	if err != nil {
		return err
	}
	err = scanRows(tx, `WITH names AS (SELECT host FROM devices WHERE workspace=? UNION SELECT host FROM invitations WHERE workspace=? AND expires>?)
 SELECT n.host,d.paired IS NULL,d.credential IS NULL,coalesce(d.heartbeat,0),coalesce(s.received,0),coalesce(s.revision,0),coalesce(i.expires,0),
 coalesce(p.group_name,''),coalesce(p.tags,'[]'),coalesce(a.assets,0),coalesce(a.watches,0),
 coalesce(q.requested_ns/1000000000,0),coalesce(q.completed,0),coalesce(q.revision,0),coalesce(q.previous,0),coalesce(q.awaiting,0),coalesce(d.heartbeat,d.paired,0),coalesce(d.paired,0),coalesce(s.collected,0),
 CASE WHEN d.credential IS NULL THEN EXISTS(SELECT 1 FROM resources WHERE space=d.workspace AND host=d.host)
 OR EXISTS(SELECT 1 FROM imports WHERE space=d.workspace AND host=d.host AND confirmed IS NOT NULL)
 OR EXISTS(SELECT 1 FROM tasks WHERE space=d.workspace AND host=d.host) ELSE FALSE END
 FROM names n LEFT JOIN devices d ON d.workspace=? AND d.host=n.host
 LEFT JOIN scan_requests q ON q.space=d.workspace AND q.host=n.host
 LEFT JOIN host_profiles p ON p.space=? AND p.host=n.host
 LEFT JOIN (SELECT r.host,count(*) assets,count(*) FILTER(WHERE EXISTS(SELECT 1 FROM checks c WHERE c.space=r.space AND c.resource=r.key)) watches
 FROM active_resources r WHERE r.space=? GROUP BY r.host) a ON a.host=n.host
 LEFT JOIN invitations i ON i.workspace=? AND i.host=n.host AND i.expires>?
 LEFT JOIN scans s ON s.workspace=d.workspace AND s.host=d.host AND s.revision=(SELECT max(revision) FROM scans WHERE workspace=d.workspace AND host=d.host)
 ORDER BY n.host`, func(r *sql.Rows) error {
		var d device
		var missing, revoked, protected bool
		var tags string
		var previous, lastSeen, paired, collected int64
		if e := r.Scan(&d.Host, &missing, &revoked, &d.Heartbeat, &d.Received, &d.Revision, &d.Expires, &d.Group, &tags, &d.Resources, &d.Monitored, &d.Requested, &d.Completed, &d.ResultRevision, &previous, &d.AwaitingScan, &lastSeen, &paired, &collected, &protected); e != nil {
			return e
		}
		if d.Requested > 0 {
			switch {
			case d.Completed > 0 && d.ResultRevision == previous:
				d.Rescan = "unchanged"
			case d.Completed > 0:
				d.Rescan = "updated"
			case now-d.Requested >= rescanTTL:
				d.Rescan = "expired"
			default:
				d.Rescan = "pending"
			}
		}
		if e := json.Unmarshal([]byte(tags), &d.Tags); e != nil {
			return e
		}
		d.State = deviceState(revoked, d.Heartbeat, now)
		if missing {
			d.State = "pending"
		}
		if d.State == "revoked" && o.Role == "owner" && d.Expires == 0 && !protected {
			d.HistoryKey = fmt.Sprintf("%d/%d", paired, collected)
		}
		d.Dormant = !missing && (revoked || now-lastSeen >= 24*60*60)
		o.Devices = append(o.Devices, d)
		return nil
	}, o.Space, o.Space, now, o.Space, o.Space, o.Space, o.Space, now)
	if err != nil || o.Role == "viewer" {
		return err
	}
	return scanRows(tx, "SELECT at,actor,action,target FROM audit WHERE space=? ORDER BY id DESC LIMIT 100", func(r *sql.Rows) error {
		var a entry
		if e := r.Scan(&a.At, &a.Actor, &a.Action, &a.Target); e != nil {
			return e
		}
		o.Audit = append(o.Audit, a)
		return nil
	}, o.Space)
}

// The same transaction checks current membership and performs the scoped action.
func (db *Store) manage(op, session string, in input) (overview, error) {
	var o overview
	if session == "" {
		return o, sql.ErrNoRows
	}
	if op == "desk-confirm" {
		before, err := db.manage("desk-load", session, input{Space: in.Space})
		if err != nil {
			return o, err
		}
		if err = db.recheckDesk(&before, &in); err != nil {
			return o, err
		}
	}
	tx, err := db.consoleTx(op)
	if err != nil {
		return o, err
	}
	defer tx.Rollback()
	at := db.now()
	now := at.Unix()
	if err = tx.QueryRow("SELECT name FROM sessions WHERE id=? AND expires>?", digest(session), now).Scan(&o.User); err != nil {
		return o, err
	}
	err = scanRows(tx, `SELECT id,title,role FROM spaces JOIN members ON id=space WHERE name=? ORDER BY spaces.rowid`, func(r *sql.Rows) error {
		var w workspace
		if e := r.Scan(&w.ID, &w.Title, &w.Role); e != nil {
			return e
		}
		o.Spaces = append(o.Spaces, w)
		if w.ID == in.Space || (in.Space == "" && o.Space == "") {
			o.Space = w.ID
			o.Role = w.Role
		}
		return nil
	}, o.User)
	if err != nil {
		return o, err
	}
	if op == "overview" && len(o.Spaces) == 0 && in.Space == "" {
		return o, nil
	}
	if o.Role == "" {
		return o, invalid
	}
	if op == "overview" {
		err = o.read(tx, now)
		return o, err
	}
	if op == "desk-add" || op == "desk-refresh" || op == "hosted-list" || op == "hosted-preview" || op == "hosted-bind" || op == "hosted-revoke" || op == "hosted-renew" {
		if in.Space == "" || o.Role == "viewer" {
			return o, invalid
		}
		if op == "hosted-revoke" {
			return o, revokeHosted(tx, o, in, now)
		}
		if op == "desk-refresh" {
			if err = db.deskAccess(tx, &o, &in); err != nil {
				return o, err
			}
		}
		if op == "hosted-renew" {
			if err = db.renewalTarget(tx, &in); err != nil {
				return o, err
			}
		}
		tx.Rollback()
		err = db.connectHosted(&o, op, session, in)
		return o, err
	}
	if op == "discovery" {
		if in.Space == "" || !discovery.ValidIdentifier(in.Host) || in.Revision < 0 {
			return o, badBody
		}
		o.Scan, err = loadScan(tx, o.Space, in.Host, in.Revision)
		return o, err
	}
	if op == "workbench" && in.Space != "" {
		err = o.projectBoard(tx, in, now)
		return o, err
	}
	if op == "scope-policy" && in.Space != "" {
		if o.Role == "viewer" {
			return o, invalid
		}
		if err = db.saveScope(tx, &o, in, now); err != nil {
			return o, err
		}
		return o, tx.Commit()
	}
	if op == "resource" && in.Space != "" {
		if in.Operation == "detail" {
			err = o.readDetail(tx, in.Target, now)
		} else {
			o.Asset, err = readAsset(tx, o.Space, in.Target, now, in.Operation == "instances")
		}
		return o, err
	}
	if op == "probe-history" && in.Space != "" {
		err = o.probeHistory(tx, in, now)
		return o, err
	}
	if in.Space != "" && (op == "gap-read" || op == "gap-notify" || op == "capacity-notify") {
		if err = gapAction(tx, o, op, in, now); err != nil {
			return o, err
		}
		return o, tx.Commit()
	}
	if op == "catalog" && in.Space != "" {
		o.Catalog, err = readCatalog(tx, o.Space)
		if err == nil {
			err = o.Catalog.readEnvironments(tx, o.Space)
		}
		if err == nil {
			err = readHosted(tx, o.Space, o.Catalog, now)
			if err == nil && o.Role != "viewer" && in.Operation != "daily" {
				err = o.dnsSources(tx, now)
			}
		}
		if err == nil && o.Role == "viewer" {
			for _, r := range o.Catalog.Inactive {
				r.Lifecycle.Actor = ""
			}
		}
		if err == nil && in.Operation != "baseline" {
			if in.Operation == "daily" {
				err = db.readBrief(tx, &o, now)
			}
			if err == nil {
				err = readStatus(tx, o.Space, o.Catalog, now)
			}
			if err == nil {
				err = readJobs(tx, o.Space, o.Catalog)
			}
			if err == nil {
				err = readCapacity(tx, o.Space, o.Catalog, now)
			}
			if err == nil && in.Operation == "daily" {
				err = readSparks(tx, o.Space, o.Catalog, now)
			}
			if err == nil && in.Operation == "detail" && in.Target != "" {
				for _, n := range o.Catalog.Resources {
					if n.Key == in.Target {
						err = o.readDetail(tx, n.Key, now)
						break
					}
				}
			}
			if err == nil && in.Operation == "incident" && in.Target != "" {
				err = locateIncident(tx, o.Space, o.Catalog, in.Target)
			}
		}
		return o, err
	}
	if in.Space != "" && (op == "policy" || op == "save-policy" || op == "save-destination" || op == "remove-destination" || op == "mute" || op == "history" || op == "ack" || op == "assertion" || op == "protocol" || op == "notifications" || op == "channel" || op == "test-channel") {
		if op != "history" && o.Role == "viewer" {
			return o, invalid
		}
		if err = db.monitorAction(tx, &o, op, in, now); err != nil {
			return o, err
		}
		return o, tx.Commit()
	}
	if op == "device" || op == "task-preview" || op == "task-confirm" || op == "task-cancel" {
		if in.Space == "" || !discovery.ValidIdentifier(in.Host) || (op != "device" && o.Role == "viewer") {
			return o, invalid
		}
		if err = o.taskAction(tx, op, in, now); err != nil {
			return o, err
		}
		return o, tx.Commit()
	}
	if in.Space == "" || o.Role == "viewer" {
		return o, invalid
	}
	if strings.HasPrefix(op, "desk-") {
		if err = db.deskAction(tx, &o, op, in, now); err != nil {
			return o, err
		}
		return o, tx.Commit()
	}
	if op == "lifecycle-preview" || op == "lifecycle-confirm" {
		if err = o.lifecycleAction(tx, op, in, now); err != nil {
			return o, err
		}
		return o, tx.Commit()
	}
	if op == "environment-pair" || op == "environment-unpair" || op == "merge-preview" || op == "share" || op == "unshare" || op == "container-probes" || op == "job-cadence" || op == "job-create" || op == "project-create" || op == "web-preview" || op == "web-confirm" || op == "web-cancel" || op == "preview" || op == "confirm" || op == "cancel-preview" || op == "project-rename" || op == "project-merge" || op == "project-release-hosts" || op == "link" || op == "unlink" || op == "dismiss-dependency" {
		err = o.catalogAction(tx, op, in, now)
		if err == nil && (op == "project-merge" || (op == "web-confirm" || op == "confirm") && !o.Plan.replayed) {
			var p policy
			p, err = getPolicy(tx, o.Space)
			if err == nil {
				err = db.evaluateDomains(tx, o.Space, p, now)
			}
		}
		if err != nil {
			return o, err
		}
		return o, tx.Commit()
	}
	target := in.Name
	switch op {
	case "rescan":
		if err = o.requestScans(tx, in.Hosts, at); err != nil {
			return o, err
		}
		return o, tx.Commit()
	case "probe-invite", "probe-revoke":
		target = in.Host
		err = o.manageProbe(tx, op, in, now)
	case "pair-hosts", "profile-hosts":
		if err = o.hostBatch(tx, op, in, at); err != nil {
			return overview{}, err
		}
		return o, tx.Commit()
	case "create", "rename":
		if o.Role != "owner" {
			return o, invalid
		}
		target = strings.TrimSpace(in.Title)
		if !validTitle(target) {
			return o, badBody
		}
		if op == "create" {
			o.Space, err = newSpace(tx, target, o.User)
		} else {
			_, err = tx.Exec("UPDATE spaces SET title=? WHERE id=?", target, o.Space)
		}
	case "invite", "cancel", "role", "remove":
		if !username.MatchString(in.Name) || in.Name == o.User {
			return o, badBody
		}
		if op == "invite" || op == "role" {
			if in.Role != "admin" && in.Role != "viewer" {
				return o, badBody
			}
			if o.Role != "owner" && in.Role != "viewer" {
				return o, invalid
			}
		}
		var role string
		err = tx.QueryRow("SELECT role FROM members WHERE space=? AND name=?", o.Space, in.Name).Scan(&role)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return o, err
		}
		if role == "owner" || (role == "admin" && o.Role != "owner") {
			return o, invalid
		}
		if op == "invite" || op == "cancel" {
			if role != "" {
				return o, conflict
			}
			var pending string
			err = tx.QueryRow("SELECT role FROM joins WHERE space=? AND name=? AND expires>?", o.Space, in.Name, now).Scan(&pending)
			if err != nil && !errors.Is(err, sql.ErrNoRows) {
				return o, err
			}
			if pending == "admin" && o.Role != "owner" {
				return o, invalid
			}
			if op == "cancel" {
				if pending == "" {
					return o, conflict
				}
				_, err = tx.Exec("DELETE FROM joins WHERE space=? AND name=?", o.Space, in.Name)
			} else {
				o.Code = secret()
				_, err = tx.Exec(`INSERT INTO joins VALUES(?,?,?,?,?,?) ON CONFLICT(space,name) DO UPDATE SET
     role=excluded.role,issuer=excluded.issuer,code=excluded.code,expires=excluded.expires`, o.Space, in.Name, in.Role, o.User, digest(o.Code), now+86400)
				target += " · " + in.Role
			}
		} else {
			if role == "" {
				return o, conflict
			}
			if op == "remove" {
				_, err = tx.Exec("DELETE FROM members WHERE space=? AND name=?", o.Space, in.Name)
			} else {
				if o.Role != "owner" {
					return o, invalid
				}
				_, err = tx.Exec("UPDATE members SET role=? WHERE space=? AND name=?", in.Role, o.Space, in.Name)
				target += " · " + in.Role
			}
			if err == nil && (op == "remove" || in.Role == "viewer") {
				if _, err = tx.Exec("DELETE FROM joins WHERE space=? AND issuer=?", o.Space, in.Name); err == nil {
					_, err = tx.Exec("DELETE FROM invitations WHERE workspace=? AND issuer=?", o.Space, in.Name)
					if err == nil {
						_, err = tx.Exec("DELETE FROM probes WHERE space=? AND issuer=? AND code IS NOT NULL", o.Space, in.Name)
					}
				}
			}
		}
	case "clear-discovery", "delete-device":
		if o.Role != "owner" {
			return o, invalid
		}
		target = in.Host
		if !discovery.ValidIdentifier(target) {
			return o, badBody
		}
		err = clearDeviceHistory(tx, in, op == "delete-device", now)
	case "pair", "rotate", "revoke", "cancel-pair":
		target = in.Host
		if !discovery.ValidIdentifier(target) {
			return o, badBody
		}
		var exists, pending bool
		err = tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM devices WHERE workspace=? AND host=?),
   EXISTS(SELECT 1 FROM invitations WHERE workspace=? AND host=? AND expires>?)`, o.Space, target, o.Space, target, now).Scan(&exists, &pending)
		if err != nil {
			return o, err
		}
		switch op {
		case "revoke":
			if !exists {
				return o, conflict
			}
			err = revokeDevice(tx, o.Space, target)
		case "cancel-pair":
			if !pending {
				return o, conflict
			}
			_, err = tx.Exec("DELETE FROM invitations WHERE workspace=? AND host=?", o.Space, target)
		default:
			if (op == "pair") == (exists || pending) {
				return o, conflict
			}
			o.Code, err = issueCode(tx, o.Space, target, o.User, at)
		}
	default:
		return o, badBody
	}
	if err != nil {
		return o, err
	}
	if err = audit(tx, now, o.User, o.Space, op, target); err != nil {
		return o, err
	}
	return o, tx.Commit()
}

// Only an unused, revoked pairing can be forgotten. Keep confirmed imports,
// archived resources and maintenance records intact, including their scan references.
func clearDeviceHistory(tx *sql.Tx, in input, forget bool, now int64) error {
	s, h := in.Space, in.Host
	var paired, revision, collected int64
	err := tx.QueryRow(`SELECT d.paired,coalesce(v.revision,0),coalesce(v.collected,0)
 FROM devices d LEFT JOIN scans v ON v.workspace=d.workspace AND v.host=d.host
 WHERE d.workspace=? AND d.host=? AND d.credential IS NULL
 AND NOT EXISTS(SELECT 1 FROM invitations WHERE workspace=? AND host=? AND expires>?)
 AND NOT EXISTS(SELECT 1 FROM resources WHERE space=? AND host=?)
 AND NOT EXISTS(SELECT 1 FROM imports WHERE space=? AND host=? AND confirmed IS NOT NULL)
 AND NOT EXISTS(SELECT 1 FROM tasks WHERE space=? AND host=?)
 ORDER BY v.revision DESC LIMIT 1`, s, h, s, h, now, s, h, s, h, s, h).Scan(&paired, &revision, &collected)
	if errors.Is(err, sql.ErrNoRows) {
		return conflict
	}
	if err != nil {
		return err
	}
	if revision != in.Revision || in.Target != fmt.Sprintf("%d/%d", paired, collected) || (!forget && revision == 0) {
		return conflict
	}
	queries := []string{"DELETE FROM imports WHERE space=? AND host=? AND confirmed IS NULL", "DELETE FROM scan_requests WHERE space=? AND host=?", "DELETE FROM scans WHERE workspace=? AND host=?"}
	if forget {
		queries = append(queries, "DELETE FROM invitations WHERE workspace=? AND host=?", "DELETE FROM telemetry WHERE space=? AND host=?", "DELETE FROM agent_cost WHERE space=? AND host=?", "DELETE FROM host_profiles WHERE space=? AND host=?", "DELETE FROM devices WHERE workspace=? AND host=? AND credential IS NULL")
	}
	for _, q := range queries {
		if _, err = tx.Exec(q, s, h); err != nil {
			return err
		}
	}
	return nil
}
