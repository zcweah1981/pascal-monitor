package intake

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"io"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/operations"
)

const taskSchema = `
CREATE TABLE telemetry(space TEXT,host TEXT,identity BLOB,seen INTEGER DEFAULT 0,health BLOB,polled INTEGER DEFAULT 0,choices BLOB,
 PRIMARY KEY(space,host),FOREIGN KEY(space,host) REFERENCES devices(workspace,host));
CREATE TABLE tasks(id TEXT PRIMARY KEY,space TEXT NOT NULL,host TEXT NOT NULL,identity BLOB NOT NULL,
 actor TEXT NOT NULL,action TEXT NOT NULL,target TEXT NOT NULL,archive TEXT NOT NULL,
 created INTEGER NOT NULL,expires INTEGER NOT NULL,status TEXT NOT NULL,lease BLOB,proof TEXT DEFAULT '',result BLOB,
 FOREIGN KEY(space,host) REFERENCES devices(workspace,host));
CREATE INDEX jobs ON tasks(space,host,created DESC);
CREATE TRIGGER invalidate_tasks AFTER UPDATE OF credential ON devices WHEN OLD.credential IS NOT NEW.credential BEGIN
 DELETE FROM telemetry WHERE space=NEW.workspace AND host=NEW.host;
 UPDATE tasks SET status=CASE WHEN status='running' THEN 'uncertain' ELSE 'cancelled' END
 WHERE space=NEW.workspace AND host=NEW.host AND status IN ('queued','checking','preview','approved','running');
END;
PRAGMA user_version=4;`

type costSummary struct {
	Count              int
	Span, CPU, MeanRSS float64
	PeakRSS            int64
}
type deviceDetail struct {
	Cost                    *costSummary
	Interval                int
	Seen, Polled, Heartbeat int64
	Health                  *operations.Health
	Choices                 []operations.Choice
	History                 []history
}
type history struct {
	ID, Actor, Action, Target, Status string
	Created, Expires                  int64
	Result                            *operations.Result
}

func expireJobs(tx *sql.Tx, space, host string, now int64) error {
	_, err := tx.Exec(`UPDATE tasks SET status=CASE WHEN status='running' THEN 'uncertain' ELSE 'expired' END
 WHERE space=? AND host=? AND expires<=? AND status IN ('queued','checking','preview','approved','running')`, space, host, now)
	return err
}
func (o *overview) taskAction(tx *sql.Tx, op string, in input, now int64) error {
	d := new(deviceDetail)
	o.Detail = d
	pol, e := devicePolicy(tx, o.Space, in.Host)
	if e != nil {
		return e
	}
	d.Interval = pol.Interval
	var key, health, choices []byte
	err := tx.QueryRow(`SELECT d.credential,coalesce(d.heartbeat,0),coalesce(t.seen,0),t.health,coalesce(t.polled,0),t.choices FROM devices d LEFT JOIN telemetry t ON d.workspace=t.space AND d.host=t.host AND d.credential=t.identity WHERE d.workspace=? AND d.host=?`, o.Space, in.Host).Scan(&key, &d.Heartbeat, &d.Seen, &health, &d.Polled, &choices)
	if err == sql.ErrNoRows {
		return conflict
	}
	if err != nil {
		return err
	}
	if len(health) > 0 {
		if err = json.Unmarshal(health, &d.Health); err != nil {
			return err
		}
	}
	var m costSummary
	err = tx.QueryRow(`SELECT count(*),coalesce(sum(span),0),coalesce(sum(cpu*span)/sum(span),0),coalesce(avg(rss),0),coalesce(max(rss),0) FROM agent_cost WHERE space=? AND host=? AND at>? AND at<=?`, o.Space, in.Host, now-86400, now).Scan(&m.Count, &m.Span, &m.CPU, &m.MeanRSS, &m.PeakRSS)
	if err != nil {
		return err
	}
	if m.Count > 0 {
		d.Cost = &m
	}
	if o.Role == "viewer" {
		return nil
	}
	if len(choices) > 0 && now-d.Polled < 45 {
		if err = json.Unmarshal(choices, &d.Choices); err != nil {
			return err
		}
	}
	if err = expireJobs(tx, o.Space, in.Host, now); err != nil {
		return err
	}
	if op == "device" {
		return scanRows(tx, `SELECT id,actor,action,target,status,created,expires,result FROM tasks WHERE space=? AND host=? ORDER BY created DESC,rowid DESC LIMIT 100`, func(rows *sql.Rows) error {
			var h history
			var raw []byte
			if e := rows.Scan(&h.ID, &h.Actor, &h.Action, &h.Target, &h.Status, &h.Created, &h.Expires, &raw); e != nil {
				return e
			}
			if len(raw) > 0 {
				if e := json.Unmarshal(raw, &h.Result); e != nil {
					return e
				}
			}
			d.History = append(d.History, h)
			return nil
		}, o.Space, in.Host)
	}
	id := in.JobID
	action, target := in.Operation, in.Target
	if op != "task-cancel" && (len(key) == 0 || now-d.Heartbeat >= 90 || len(d.Choices) == 0) {
		return conflict
	}
	if op == "task-preview" {
		j := operations.Job{Action: action, Target: target, Digest: in.Digest}
		if !j.Allowed(d.Choices) {
			return invalid
		}
		id = secret()
		res, e := tx.Exec(`INSERT INTO tasks(id,space,host,identity,actor,action,target,archive,created,expires,status)
 SELECT ?,?,?,?,?,?,?,?,?,?,'queued' WHERE NOT EXISTS(SELECT 1 FROM tasks WHERE space=? AND host=? AND status IN ('queued','checking','preview','approved','running'))`, id, o.Space, in.Host, key, o.User, action, target, in.Digest, now, now+90, o.Space, in.Host)
		if e != nil {
			return e
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return conflict
		}
	} else {
		var actor, state, archive string
		err = tx.QueryRow("SELECT actor,action,target,status,archive FROM tasks WHERE id=? AND space=? AND host=? AND identity=?", id, o.Space, in.Host, key).Scan(&actor, &action, &target, &state, &archive)
		if err != nil {
			return conflict
		}
		if op == "task-confirm" {
			if actor != o.User {
				return invalid
			}
			if state != "preview" || !(operations.Job{Action: action, Target: target, Digest: archive}).Allowed(d.Choices) {
				return conflict
			}
			_, err = tx.Exec("UPDATE tasks SET status='approved',expires=? WHERE id=?", now+45, id)
		} else {
			if state != "queued" && state != "checking" && state != "preview" && state != "approved" {
				return conflict
			}
			_, err = tx.Exec("UPDATE tasks SET status='cancelled' WHERE id=?", id)
		}
		if err != nil {
			return err
		}
	}
	return audit(tx, now, o.User, o.Space, op, in.Host+" · "+action+" · "+target+" · "+id[:12])
}

func (db *Store) deviceExchange(op, token string, body io.Reader) (any, error) {
	limit := int64(64 << 10)
	if op != "tasks" {
		limit = 2 << 20
	}
	raw, err := io.ReadAll(io.LimitReader(body, limit))
	if err != nil || int64(len(raw)) >= limit {
		return nil, badBody
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	var health operations.Health
	var pull operations.Pull
	var history []operations.Health
	var request any = &pull
	if op == "health-history" {
		request = &history
	} else if op == "health" {
		request = &health
	}
	if dec.Decode(request) != nil || dec.Decode(new(any)) != io.EOF {
		return nil, badBody
	}
	tx, err := db.beginWrite(op != "tasks")
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	now := db.now().Unix()
	key := digest(token)
	var space, host string
	var beat int64
	lookup := "SELECT workspace,host,coalesce(heartbeat,0) FROM devices WHERE credential=?"
	if db.postgres && op != "tasks" {
		lookup += " FOR UPDATE"
	}
	if err = tx.QueryRow(lookup, key).Scan(&space, &host, &beat); err != nil {
		return nil, err
	}
	if op == "health" {
		if !health.Sources.Valid(health.At) || !operations.Hash(health.Version) || (health.Arch != "amd64" && health.Arch != "arm64") || health.Seconds < 0 {
			return nil, badBody
		}
		plans := map[string][]agent.Endpoint{}
		watch, e := db.ingestWithPlans(tx, space, host, now, health, false, plans)
		if e != nil {
			return nil, e
		}
		if m := health.Process; m != nil {
			if m.RSS <= 0 || m.RSS > 1<<50 || m.CPU < 0 || m.CPU > 1e6 || m.Span < 1 || m.Span > 3600 || health.At == 0 {
				return nil, badBody
			}
			if _, err = tx.Exec(`INSERT INTO agent_cost SELECT ?,?,?,?, ?,? WHERE NOT EXISTS(
 SELECT 1 FROM agent_cost WHERE space=? AND host=? AND at>?)`, space, host, health.At, m.RSS, m.CPU, m.Span, space, host, health.At-10); err != nil {
				return nil, err
			}
		}
		health.Containers = nil
		b, err := telemetryJSON(tx, space, host, key, now, health)
		if err != nil {
			return nil, err
		}
		_, err = tx.Exec(`INSERT INTO telemetry(space,host,identity,seen,health) VALUES(?,?,?,?,?) ON CONFLICT(space,host) DO UPDATE SET seen=excluded.seen,health=excluded.health`, space, host, key, now, b)
		if err != nil {
			return nil, err
		}
		pol, e := devicePolicy(tx, space, host)
		if e != nil {
			return nil, e
		}
		var resumeAt int64
		// CPU sampling alone takes a second. Include the first reading even after slow startup.
		if health.Seconds < 15 && health.At > 0 {
			if err = tx.QueryRow(`SELECT coalesce(max((SELECT max(s.at) FROM samples s WHERE s.space=c.space AND s.resource=c.resource)),0)
             FROM checks c JOIN resources r ON c.space=r.space AND r.key=c.resource
             WHERE r.space=? AND r.host=? AND c.seconds=? AND c.kind IN ('host','container','database','systemd')`, space, host, pol.Interval).Scan(&resumeAt); err != nil {
				return nil, err
			}
			resumeAt += int64(pol.Interval)
		}
		return map[string]any{"ok": true, "Watch": watch, "PortPlans": plans, "Interval": pol.Interval, "ResumeAt": resumeAt, "ProcessCost": true, "History": true, "DiskSources": true, "DiskReview": true}, tx.Commit()
	}
	if op == "health-history" {
		if len(history) == 0 || len(history) > 12 {
			return nil, badBody
		}
		pol, e := getPolicy(tx, space)
		if e != nil {
			return nil, e
		}
		var paired int64
		if e = tx.QueryRow("SELECT paired FROM devices WHERE credential=?", key).Scan(&paired); e != nil {
			return nil, e
		}
		cutoff := max(paired, now-min(2, int64(pol.RawDays))*86400)
		var last int64
		for _, sample := range history {
			if sample.At <= last || sample.At > now+20 || !operations.Hash(sample.Version) || (sample.Arch != "amd64" && sample.Arch != "arm64") {
				return nil, badBody
			}
			last = sample.At
			if sample.At < cutoff {
				continue
			}
			if _, e = db.ingest(tx, space, host, now, sample, true); e != nil {
				return nil, e
			}
		}
		return map[string]bool{"ok": true}, tx.Commit()
	}
	if err = expireJobs(tx, space, host, now); err != nil {
		return nil, err
	}
	if r := pull.Receipt; r != nil {
		if err = acceptReceipt(tx, space, host, key, now, r); err != nil {
			return nil, err
		}
		return map[string]bool{"ok": true}, tx.Commit()
	}
	if len(pull.Choices) > 128 {
		return nil, badBody
	}
	for _, c := range pull.Choices {
		if !c.Valid() {
			return nil, badBody
		}
	}
	b, _ := json.Marshal(pull.Choices)
	_, err = tx.Exec(`INSERT INTO telemetry(space,host,identity,polled,choices) VALUES(?,?,?,?,?) ON CONFLICT(space,host) DO UPDATE SET polled=excluded.polled,choices=excluded.choices`, space, host, key, now, b)
	if err != nil {
		return nil, err
	}
	var j operations.Job
	var actor, state string
	err = tx.QueryRow(`SELECT id,actor,action,target,archive,proof,status,expires FROM tasks WHERE space=? AND host=? AND identity=? AND status IN ('queued','approved')`, space, host, key).Scan(&j.ID, &actor, &j.Action, &j.Target, &j.Digest, &j.Confirm, &state, &j.Expires)
	if err == sql.ErrNoRows {
		return j, tx.Commit()
	}
	if err != nil {
		return nil, err
	}
	var allowed int
	if err = tx.QueryRow("SELECT count(*) FROM members WHERE name=? AND space=? AND role IN ('owner','admin')", actor, space).Scan(&allowed); err != nil {
		return nil, err
	}
	if allowed != 1 || now-beat >= 90 || !j.Allowed(pull.Choices) {
		if _, err = tx.Exec("UPDATE tasks SET status='cancelled' WHERE id=?", j.ID); err != nil {
			return nil, err
		}
		return operations.Job{}, tx.Commit()
	}
	j.Lease = secret()
	state = "checking"
	timeout := int64(120)
	if j.Confirm != "" {
		state = "running"
		timeout = 960
	}
	if _, err = tx.Exec("UPDATE tasks SET status=?,lease=?,expires=? WHERE id=?", state, digest(j.Lease), now+timeout, j.ID); err != nil {
		return nil, err
	}
	if err = audit(tx, now, "Agent", space, "task-"+state, host+" · "+j.Action+" · "+j.ID[:12]); err != nil {
		return nil, err
	}
	return j, tx.Commit()
}

func acceptReceipt(tx *sql.Tx, space, host string, key []byte, now int64, r *operations.Receipt) error {
	if !operations.Hash(r.ID) || !operations.Hash(r.Lease) || !r.Result.Safe() {
		return badBody
	}
	var state, action, target string
	err := tx.QueryRow("SELECT status,action,target FROM tasks WHERE id=? AND space=? AND host=? AND identity=? AND lease=?", r.ID, space, host, key, digest(r.Lease)).Scan(&state, &action, &target)
	if err != nil {
		return invalid
	}
	// A lost acknowledgement may be posted again. Never issue the operation again.
	if state != "checking" && state != "running" && state != "uncertain" {
		return nil
	}
	result := r.Result
	proof := result.Confirm
	if result.Status != "preview" && proof != "" {
		return badBody
	}
	result.Confirm = ""
	result.Action = action
	result.Target = target
	switch result.Status {
	case "preview":
		if state != "checking" || !operations.Hash(proof) {
			return badBody
		}
	case "completed", "unchanged", "uncertain":
		if state == "checking" {
			return badBody
		}
	case "failed", "rejected":
	default:
		return badBody
	}
	b, _ := json.Marshal(result)
	if _, err = tx.Exec("UPDATE tasks SET status=?,result=?,proof=?,expires=? WHERE id=?", result.Status, b, proof, now+180, r.ID); err != nil {
		return err
	}
	event := "task-" + result.Status
	if result.Status == "preview" {
		event = "task-previewed"
	}
	return audit(tx, now, "Agent", space, event, host+" · "+action+" · "+target+" · "+r.ID[:12])
}
