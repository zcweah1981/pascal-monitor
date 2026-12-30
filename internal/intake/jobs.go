package intake

import (
	"database/sql"
	"encoding/json"
	"io"
	"reflect"

	"github.com/zcweah1981/pascal-monitor/internal/business"
	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

const jobSchema = `CREATE TABLE job_monitors(
 space TEXT NOT NULL,resource TEXT NOT NULL,credential BYTEA NOT NULL UNIQUE,
 due BIGINT NOT NULL,payload BYTEA NOT NULL,PRIMARY KEY(space,resource),
 FOREIGN KEY(space,resource) REFERENCES resources(space,key));
 CREATE INDEX job_deadlines ON job_monitors(due) WHERE due>0;`

type evidenceFlags struct{ Model, Tool, Channel string }
type jobReceipt struct {
	Buffer *business.Buffer       `json:",omitempty"`
	Points []business.Observation `json:",omitempty"`
	Sample *business.Sample       `json:",omitempty"`
	Event  string
	Run    int64
	evidenceFlags
}
type jobEvidence struct {
	Received         int64            `json:",omitempty"`
	Sample           *business.Sample `json:",omitempty"`
	Run, LastSuccess int64
	evidenceFlags
}
type jobState struct {
	Transfer                                                         *probeTransfer   `json:",omitempty"`
	Buffer                                                           *business.Buffer `json:",omitempty"`
	Backfilled                                                       int64            `json:",omitempty"`
	LastBackfill                                                     int64            `json:",omitempty"`
	Skipped                                                          int64            `json:",omitempty"`
	Expected                                                         int64            `json:",omitempty"`
	Sample                                                           *business.Sample `json:",omitempty"`
	Source, Phase, Fault                                             string
	Created, Interval, Timeout, Run, Beat, Due, Updated, LastSuccess int64
	evidenceFlags
}

func (o *overview) createJob(tx *sql.Tx, in input, now int64) error {
	switch in.Operation {
	case "worker", "hermes", "openclaw", "n8n":
	default:
		if !business.Source(in.Operation) {
			return badBody
		}
	}
	if in.Expected != 0 && (in.Operation != "pg_worker" || !validCadence(in.Expected) || in.Expected < in.Revision) {
		return badBody
	}
	if !validProject(in.Title) || in.Revision < 10 || in.Revision > 2592000 || in.Cursor < 1 || in.Cursor > 604800 || !business.Source(in.Operation) && in.Cursor < 5 {
		return badBody
	}
	if in.Operation == "health_udp" && (in.Target == "" || in.Cursor != 1) {
		return badBody
	}
	if in.Standalone {
		if in.Name != "" || in.NewProject != "" || in.Target != "" {
			return badBody
		}
	} else if in.NewProject != "" {
		if in.Target != "" || in.Name != "" {
			return badBody
		}
		in.Name = secret()[:24]
		if err := o.insertProject(tx, in.Name, in.NewProject); err != nil {
			return err
		}
		if err := audit(tx, now, o.User, o.Space, "project-create", in.NewProject); err != nil {
			return err
		}
	} else if in.Target != "" {
		if in.Name != "" || (in.Operation != "health_http" && in.Operation != "health_tcp" && in.Operation != "health_udp") || in.Revision < 30 {
			return badBody
		}
		var raw []byte
		err := tx.QueryRow(`SELECT r.node FROM active_resources r JOIN checks c ON c.space=r.space AND c.resource=r.key
 WHERE r.space=? AND r.key=? AND r.host<>'' AND c.kind IN ('container','database')`, o.Space, in.Target).Scan(&raw)
		if err == sql.ErrNoRows {
			return invalid
		}
		if err != nil {
			return err
		}
		var node storedNode
		if json.Unmarshal(raw, &node) != nil || node.Kind != "container" && node.Kind != "database" {
			return invalid
		}
		for _, e := range node.Ports {
			if "health_"+e.Kind == in.Operation {
				return conflict
			}
		}
		var used int
		err = tx.QueryRow(`SELECT count(*) FROM dependencies d JOIN active_resources r ON r.space=d.space AND r.key=d.target
 WHERE d.space=? AND d.source=? AND d.evidence=?`, o.Space, in.Target, in.Operation).Scan(&used)
		if err != nil {
			return err
		}
		if used > 0 {
			return conflict
		}
	} else {
		var title string
		if err := tx.QueryRow("SELECT title FROM projects WHERE space=? AND id=?", o.Space, in.Name).Scan(&title); err == sql.ErrNoRows {
			return invalid
		} else if err != nil {
			return err
		}
	}
	key := "@web/job/" + secret()[:24]
	node, _ := json.Marshal(discovery.Candidate{Key: key, Kind: "job", Name: in.Title, Evidence: "receipt", Confidence: "confirmed", Recommended: true})
	if _, err := tx.Exec("INSERT INTO resources VALUES(?,?,'',NULL,?)", o.Space, key, node); err != nil {
		return err
	}
	if in.Target != "" {
		if _, err := tx.Exec("INSERT INTO project_resources SELECT space,project,? FROM project_resources WHERE space=? AND resource=?", key, o.Space, in.Target); err != nil {
			return err
		}
		if _, err := tx.Exec("INSERT INTO dependencies VALUES(?,?,?,?)", o.Space, in.Target, key, in.Operation); err != nil {
			return err
		}
	} else if !in.Standalone {
		if _, err := tx.Exec("INSERT INTO project_resources VALUES(?,?,?)", o.Space, in.Name, key); err != nil {
			return err
		}
	}
	if _, err := tx.Exec("INSERT INTO checks(space,resource,kind,seconds,since) VALUES(?,?,'job',?,?)", o.Space, key, in.Revision, now); err != nil {
		return err
	}
	j := jobState{Expected: in.Expected, Source: in.Operation, Created: now, Updated: now, Interval: in.Revision, Timeout: in.Cursor, Due: now + in.Revision, Phase: "waiting"}
	data, _ := json.Marshal(j)
	o.Code = secret()
	if _, err := tx.Exec("INSERT INTO job_monitors VALUES(?,?,?,?,?)", o.Space, key, digest(o.Code), j.Due, data); err != nil {
		return err
	}
	return o.changed(tx, "job-create", key, now)
}

func validCadence(seconds int64) bool {
	return seconds == 0 || seconds >= 900 && seconds <= 90*86400
}

func (o *overview) changeCadence(tx *sql.Tx, in input, now int64) error {
	if !validCadence(in.Expected) {
		return badBody
	}
	var payload []byte
	err := tx.QueryRow("UPDATE job_monitors SET due=due WHERE space=? AND resource=? RETURNING payload", o.Space, in.Target).Scan(&payload)
	if err == sql.ErrNoRows {
		return invalid
	}
	if err != nil {
		return err
	}
	var j jobState
	if err = json.Unmarshal(payload, &j); err != nil {
		return err
	}
	if j.Source != "pg_worker" || in.Expected != 0 && in.Expected < j.Interval {
		return badBody
	}
	j.Expected = in.Expected
	if err = saveJob(tx, o.Space, in.Target, j); err != nil {
		return err
	}
	return o.changed(tx, "job-cadence", in.Target, now)
}

// Evaluate only on a fresh receipt. A policy change cannot rewrite history.
func (j jobState) observation() (string, string) {
	s := j.Sample
	state, text := s.Result(j.Source, j.Timeout)
	if j.Source != "pg_worker" || s.Failure != "" || state == "bad" || state == "" {
		return state, text
	}
	if j.Expected == 0 {
		if state == "unknown" && *s.Failed == 0 {
			return state, "按需任务 · 近 15 分钟无完成记录"
		}
		return state, text
	}
	if *s.LastOK == 0 {
		if j.Run-j.Created >= j.Expected {
			return "bad", "已超过首次成功期限"
		}
		return "unknown", "等待首次成功"
	}
	if j.Run-*s.LastOK >= j.Expected {
		return "bad", "已超过预期成功间隔"
	}
	if *s.LastBad >= *s.LastOK && state != "ok" {
		return "unknown", "等待失败后的成功记录"
	}
	if state == "unknown" {
		return "ok", "间隔内已有成功记录 · 等待下一轮"
	}
	return state, text
}

func (j jobState) point() point {
	p := point{At: j.Updated, Seconds: j.Interval, State: "unknown", Text: "等待首次开始"}
	p.Job = &jobEvidence{Sample: j.Sample, Run: j.Run, LastSuccess: j.LastSuccess, evidenceFlags: j.evidenceFlags}
	if business.Source(j.Source) {
		if j.Sample != nil {
			p.State, p.Text = j.Phase, j.Fault
			if j.Sample.MS != nil {
				ms := int(*j.Sample.MS)
				p.MS = &ms
			}
			if j.Sample.Used != nil {
				n := uint64(*j.Sample.Used)
				p.Bytes = &n
			}
		} else if j.Phase == "missed" {
			p.State, p.Text = "bad", "超过采样期限"
		} else {
			p.Text = "等待首次采样"
		}
		return p
	}
	if j.Phase == "running" {
		p.Text = "执行中"
	}
	if j.Phase == "success" {
		p.State = "ok"
		p.Text = "任务成功"
	}
	if j.Fault != "" {
		p.State = "bad"
		p.Text = j.Fault
	}
	return p
}

func readJobs(tx *sql.Tx, space string, c *catalog) error {
	idx := map[string]*resource{}
	for _, r := range c.Resources {
		if r.Kind == "job" {
			idx[r.Key] = r
		}
	}
	if len(idx) == 0 {
		return nil
	}
	return scanRows(tx, "SELECT resource,payload FROM job_monitors WHERE space=?", func(row *sql.Rows) error {
		var key string
		var raw []byte
		if err := row.Scan(&key, &raw); err != nil {
			return err
		}
		if r := idx[key]; r != nil {
			var j jobState
			if err := json.Unmarshal(raw, &j); err != nil {
				return err
			}
			p := j.point()
			r.Latest = &p
			r.Job = &j
		}
		return nil
	}, space)
}

func (db *Store) receipt(token string, body io.Reader) (any, error) {
	var r jobReceipt
	d := json.NewDecoder(body)
	d.DisallowUnknownFields()
	if d.Decode(&r) != nil || d.Decode(new(any)) != io.EOF {
		return nil, badBody
	}
	if (r.Event == "backfill") != (len(r.Points) > 0) || (r.Event == "sample") != (r.Sample != nil) {
		return nil, badBody
	}
	if b := r.Buffer; b != nil && (r.Event != "sample" || b.Pending < 0 || b.Pending > 10080 || b.Dropped < 0 || b.Dropped > 1<<53-1) {
		return nil, badBody
	}
	switch r.Event {
	case "sample":
		if r.Run <= 0 {
			return nil, badBody
		}
	case "backfill", "heartbeat":
		if r.Run != 0 {
			return nil, badBody
		}
	case "start", "success", "failure":
		if r.Run <= 0 {
			return nil, badBody
		}
	default:
		return nil, badBody
	}
	for _, v := range []string{r.Model, r.Tool, r.Channel} {
		if v != "" && ((r.Event != "success" && r.Event != "failure") || (v != "ok" && v != "failed")) {
			return nil, badBody
		}
	}
	tx, err := db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var space, key string
	var raw []byte
	// Acquire the same row lock as expiry before evaluating the deadline.
	err = tx.QueryRow("UPDATE job_monitors SET due=due WHERE credential=? RETURNING space,resource,payload", digest(token)).Scan(&space, &key, &raw)
	if err != nil {
		return nil, err
	}
	now := db.now().Unix()
	var j jobState
	if err = json.Unmarshal(raw, &j); err != nil {
		return nil, err
	}
	if t := j.Transfer; t != nil && t.Active {
		// A rollback requires fresh evidence from the old observer, never a
		// second writer of history, deadlines or incidents.
		if r.Sample != nil && r.Run > t.Standby && r.Run >= t.Started && r.Run <= now+5 && now-r.Run < min(j.Interval, 60) {
			if state, _ := r.Sample.Result(j.Source, j.Timeout); state == "ok" {
				t.Standby = r.Run
				if err = saveJob(tx, space, key, j); err != nil {
					return nil, err
				}
				return map[string]bool{"ok": true}, tx.Commit()
			}
		}
		return map[string]bool{"ok": true}, nil
	}
	if r.Event == "backfill" {
		if err = backfill(tx, space, key, &j, now, r.Points); err != nil {
			return nil, err
		}
		return map[string]bool{"ok": true}, tx.Commit()
	}
	if business.Source(j.Source) != (r.Sample != nil) {
		return nil, badBody
	}
	if r.Sample != nil {
		state, _ := r.Sample.Result(j.Source, j.Timeout)
		if state == "" || r.Sample.LastOK != nil && (*r.Sample.LastOK > now+5 || *r.Sample.LastBad > now+5) {
			return nil, badBody
		}
		if r.Run == j.Run && reflect.DeepEqual(r.Sample, j.Sample) {
			return map[string]bool{"ok": true}, nil
		}
		if r.Run <= j.Run || r.Run > now+5 || now-r.Run >= min(j.Interval, 60) || j.Run != 0 && now <= j.Updated {
			return nil, stale
		}
	}
	if err = db.expireJob(tx, space, key, &j, now); err != nil {
		return nil, err
	}
	ok := map[string]bool{"ok": true}
	if r.Sample != nil {
		j.Run, j.Beat, j.Due, j.Sample = r.Run, now, now+j.Interval, r.Sample
		j.Buffer = r.Buffer
		j.Phase, j.Fault = j.observation()
		if j.Buffer != nil && j.Buffer.Unavailable && j.Phase != "bad" {
			j.Phase, j.Fault = "warn", "观察器本地缓冲不可用"
		}
		if j.Phase == "ok" {
			j.LastSuccess = now
		}
		if err = db.jobChange(tx, space, key, &j, now); err != nil {
			return nil, err
		}
	} else if r.Event == "heartbeat" {
		j.Beat = now
	} else {
		if r.Run == j.Run && (r.Event == "start" || r.Event == j.Phase && r.evidenceFlags == j.evidenceFlags) {
			return ok, tx.Commit()
		}
		if r.Event == "start" {
			// Allow small clock differences without extending the server deadline.
			if r.Run <= j.Run || r.Run < j.Updated-5 || r.Run > now+5 || now-r.Run >= j.Timeout || j.Phase == "running" {
				return nil, stale
			}
			j.Run = r.Run
			j.Phase = "running"
			j.Due = min(now, r.Run) + j.Timeout
			j.evidenceFlags = evidenceFlags{}
		} else {
			if r.Run != j.Run || j.Phase != "running" {
				if err = tx.Commit(); err != nil {
					return nil, err
				}
				return nil, stale
			}
			j.Phase = r.Event
			j.Due = now + j.Interval
			j.evidenceFlags = r.evidenceFlags
			j.Fault = ""
			if r.Event == "failure" {
				j.Fault = "任务失败"
			} else {
				j.LastSuccess = now
			}
		}
		if err = db.jobChange(tx, space, key, &j, now); err != nil {
			return nil, err
		}
	}
	if err = saveJob(tx, space, key, j); err != nil {
		return nil, err
	}
	return ok, tx.Commit()
}

func saveJob(tx *sql.Tx, space, key string, j jobState) error {
	data, _ := json.Marshal(j)
	_, err := tx.Exec("UPDATE job_monitors SET due=?,payload=? WHERE space=? AND resource=?", j.Due, data, space, key)
	return err
}

func (db *Store) jobChange(tx *sql.Tx, space, key string, j *jobState, now int64) error {
	j.Updated = now
	p := j.point()
	raw, _ := json.Marshal(p)
	if _, err := tx.Exec(`INSERT INTO samples VALUES(?,?,?,?,?) ON CONFLICT(space,resource,at) DO UPDATE SET payload=excluded.payload`, space, key, now, now, raw); err != nil {
		return err
	}
	if p.State == "unknown" {
		if j.Sample != nil {
			return rollup(tx, space, key, p)
		}
		return nil
	}
	if j.Phase != "running" {
		if err := rollup(tx, space, key, p); err != nil {
			return err
		}
	}
	if j.Sample != nil {
		pol, e := effective(tx, space, key)
		if e != nil {
			return e
		}
		need := pol.Failures
		switch p.State {
		case "warn":
			need = pol.Pressure
		case "ok":
			need = pol.Recoveries
		}
		if ok, e := consecutive(tx, space, key, j.Created, j.Interval, p, need); e != nil || !ok {
			return e
		}
	}
	return db.incident(tx, space, key, "check", p.State == "bad" || p.State == "warn", p.Text, now)
}

func (db *Store) expireJob(tx *sql.Tx, space, key string, j *jobState, now int64) error {
	if j.Due == 0 || now < j.Due {
		return nil
	}
	if j.Phase == "running" {
		j.Phase = "timeout"
		j.Fault = "执行超时"
	} else {
		j.Phase = "missed"
		j.Fault = "未按时开始"
	}
	j.Due = 0
	j.Sample = nil
	if err := db.jobChange(tx, space, key, j, now); err != nil {
		return err
	}
	return saveJob(tx, space, key, *j)
}

func (db *Store) expireJobs() error {
	now := db.now().Unix()
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	type item struct {
		space, key string
		raw        []byte
	}
	var items []item
	err = scanRows(tx, `UPDATE job_monitors SET due=due WHERE due>0 AND due<=? RETURNING space,resource,payload`, func(row *sql.Rows) error {
		var i item
		if e := row.Scan(&i.space, &i.key, &i.raw); e != nil {
			return e
		}
		items = append(items, i)
		return nil
	}, now)
	if err != nil {
		return err
	}
	for _, i := range items {
		var j jobState
		if err = json.Unmarshal(i.raw, &j); err != nil {
			return err
		}
		if err = db.expireJob(tx, i.space, i.key, &j, now); err != nil {
			return err
		}
	}
	return tx.Commit()
}
