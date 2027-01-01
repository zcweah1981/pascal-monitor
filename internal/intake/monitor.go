package intake

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/zcweah1981/pascal-monitor/internal/webprobe"
	"slices"
	"strings"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/discovery"
	"github.com/zcweah1981/pascal-monitor/internal/operations"
)

const monitorSchema = `
ALTER TABLE checks ADD COLUMN since INTEGER NOT NULL DEFAULT 0;
DELETE FROM imports WHERE confirmed IS NULL;
DELETE FROM checks WHERE kind='expiry';
CREATE TABLE protocols(space TEXT, resource TEXT, scheme TEXT NOT NULL, PRIMARY KEY(space,resource),FOREIGN KEY(space,resource) REFERENCES resources(space,key));
CREATE TABLE samples(space TEXT NOT NULL, resource TEXT NOT NULL, at INTEGER NOT NULL, received INTEGER NOT NULL, payload BLOB NOT NULL, PRIMARY KEY(space,resource,at),FOREIGN KEY(space,resource) REFERENCES resources(space,key)) WITHOUT ROWID;
CREATE INDEX sample_age ON samples(received);
CREATE TABLE incidents(id TEXT PRIMARY KEY,space TEXT NOT NULL,resource TEXT NOT NULL,rule TEXT NOT NULL,message TEXT NOT NULL,opened INTEGER NOT NULL,ended INTEGER NOT NULL DEFAULT 0,phase TEXT NOT NULL DEFAULT 'open',actor TEXT NOT NULL DEFAULT '',FOREIGN KEY(space,resource) REFERENCES resources(space,key));
CREATE UNIQUE INDEX active_incident ON incidents(space,resource,rule) WHERE ended=0;
CREATE INDEX event_time ON incidents(space,opened DESC);
CREATE TABLE subscriptions(space TEXT NOT NULL REFERENCES spaces(id),channel TEXT NOT NULL,PRIMARY KEY(space,channel));
CREATE TABLE deliveries(id INTEGER PRIMARY KEY,space TEXT NOT NULL REFERENCES spaces(id),channel TEXT NOT NULL,body TEXT NOT NULL,created INTEGER NOT NULL,due INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'pending');
CREATE INDEX due_delivery ON deliveries(status,due);
CREATE TRIGGER monitor_revoke AFTER UPDATE OF credential ON devices WHEN OLD.credential IS NOT NEW.credential BEGIN
 UPDATE incidents SET phase='disabled',ended=unixepoch() WHERE space=NEW.workspace AND ended=0 AND resource IN (SELECT key FROM resources WHERE space=NEW.workspace AND host=NEW.host AND json_extract(node,'$.kind') IN ('host','container','database'));
 UPDATE checks SET since=unixepoch()+1 WHERE space=NEW.workspace AND kind IN ('host','container','database') AND resource IN (SELECT key FROM resources WHERE space=NEW.workspace AND host=NEW.host);
END;
PRAGMA user_version=5;`

type point struct {
	Received                         int64                 `json:",omitempty"`
	RecordMismatch                   bool                  `json:",omitempty"`
	MemoryTotal                      uint64                `json:",omitempty"`
	Answers                          []string              `json:",omitempty"`
	Extra                            int                   `json:",omitempty"`
	Certificate                      *webprobe.Certificate `json:",omitempty"`
	ChangedAt                        int64                 `json:",omitempty"`
	Calls                            map[string]int        `json:",omitempty"`
	GatewayKey                       string                `json:",omitempty"`
	ResponseVia                      string                `json:",omitempty"`
	Options                          []agent.Endpoint      `json:",omitempty"`
	Results                          []agent.ProbeResult   `json:",omitempty"`
	Task                             *discovery.TaskRun    `json:",omitempty"`
	TaskFailures                     int                   `json:",omitempty"`
	TaskLast                         int64                 `json:",omitempty"`
	Replayed                         bool                  `json:",omitempty"`
	TaskEnded                        int64                 `json:",omitempty"`
	DockerState                      string                `json:",omitempty"`
	Job                              *jobEvidence          `json:",omitempty"`
	RXRate, TXRate                   *float64              `json:",omitempty"`
	RestartDelta                     *uint64               `json:",omitempty"`
	Signals                          *signals              `json:",omitempty"`
	Seconds                          int64                 `json:",omitempty"`
	At                               int64
	State, Text                      string
	CPU, Memory, Disk                *float64
	RX, TX, Bytes, Restarts, Counter *uint64
	Instance                         string `json:",omitempty"`
	ServiceOnly                      bool   `json:",omitempty"`
	MS, Days                         *int
	TLSExpires                       int64 `json:",omitempty"`
	Code                             int   `json:",omitempty"`
}

type incident struct {
	ID, Key, Rule, Message, Phase, Actor string
	Opened, Ended, Muted                 int64
	Cluster                              string
}

func percent(c *agent.Capacity) *float64 {
	if c == nil || c.TotalBytes == 0 || c.AvailableBytes > c.TotalBytes {
		return nil
	}
	v := 100 * float64(c.TotalBytes-c.AvailableBytes) / float64(c.TotalBytes)
	return &v
}

// Bound the primary-key scan at the activation time even before the first
// new sample arrives. Check receipt as well to exclude a fast old clock.
func lastPoint(tx *sql.Tx, space, key string, since int64) (point, error) {
	var b []byte
	var p point
	err := tx.QueryRow("SELECT payload FROM samples WHERE space=? AND resource=? AND at>=? AND received>=? ORDER BY at DESC LIMIT 1", space, key, since, since).Scan(&b)
	if err == sql.ErrNoRows {
		return p, nil
	}
	if err != nil {
		return p, err
	}
	err = json.Unmarshal(b, &p)
	return p, err
}

func (db *Store) ingest(tx *sql.Tx, space, host string, now int64, h operations.Health, history bool) ([]string, error) {
	return db.ingestWithPlans(tx, space, host, now, h, history, map[string][]agent.Endpoint{})
}
func (db *Store) ingestWithPlans(tx *sql.Tx, space, host string, now int64, h operations.Health, history bool, plans map[string][]agent.Endpoint) ([]string, error) {
	if h.At == 0 {
		h.At = now
	}
	if h.At > now+20 || (!history && h.At < now-90) || len(h.Containers) > 1024 {
		return nil, badBody
	}
	if v := h.Metrics.CPUPercent; v != nil && (*v < 0 || *v > 100) {
		return nil, badBody
	}
	since := now
	if history {
		since = h.At
	}
	rules := map[string]string{}
	tasks := map[string]bool{}
	var watch []string
	err := scanRows(tx, `SELECT c.resource,c.kind,r.node FROM checks c JOIN resources r ON c.space=r.space AND c.resource=r.key WHERE c.space=? AND r.host=? AND c.kind IN ('container','database','host','systemd') AND c.since<=?`, func(rows *sql.Rows) error {
		var key, kind string
		var node []byte
		if e := rows.Scan(&key, &kind, &node); e != nil {
			return e
		}
		if kind == "container" || kind == "database" {
			var n storedNode
			if e := json.Unmarshal(node, &n); e != nil {
				return e
			}
			if len(n.Ports) > 0 {
				plans[key] = n.Ports
			}
		}
		if kind == "systemd" {
			var n struct{ Evidence string }
			if json.Unmarshal(node, &n) != nil {
				return badBody
			}
			tasks[key] = n.Evidence == "systemd-task"
		}
		rules[key] = kind
		if kind != "host" {
			watch = append(watch, key)
		}
		return nil
	}, space, host, since)
	if err != nil {
		return nil, err
	}
	for key, kind := range rules {
		p := point{At: h.At, State: "ok"}
		if kind == "host" {
			p.CPU = h.Metrics.CPUPercent
			p.Memory = percent(h.Metrics.Memory)
			if h.Metrics.Memory != nil {
				p.MemoryTotal = h.Metrics.Memory.TotalBytes
			}
			p.Disk = percent(h.Metrics.Root)
			p.RX = h.RX
			p.TX = h.TX
			if p.CPU == nil || p.Memory == nil || p.Disk == nil {
				p.State = "unknown"
				p.Text = "主机采样不完整"
			} else {
				p.Text = fmt.Sprintf("CPU %.1f%%", *p.CPU)
			}
		} else {
			v, ok := h.Containers[key]
			if !ok {
				continue
			}
			if !v.Valid() {
				return nil, badBody
			}
			if v.Run != nil && (kind != "systemd" || !v.Run.Valid(h.At)) {
				return nil, badBody
			}
			if tasks[key] && v.Run == nil && (v.State == "inactive" || v.State == "active" || v.State == "failed") {
				v.State = "unknown"
			}
			unitState := v.State == "task" || v.State == "active" || v.State == "failed" || v.State == "inactive"
			if unitState && kind != "systemd" || kind == "systemd" && !unitState && v.State != "unknown" {
				return nil, badBody
			}
			p.Instance = v.Instance
			p.Restarts = v.Restarts
			if kind != "systemd" {
				p.DockerState = v.State
			}
			switch v.State {
			case "task":
				p.Task = v.Run
				p.TaskEnded = v.Run.Ended
				switch v.Run.State {
				case "success":
					p.Text = "单次任务 · 上次成功"
				case "failed":
					p.State, p.Text = "bad", "单次任务 · 上次失败"
				case "running":
					p.State, p.Text = "unknown", "单次任务 · 执行中"
				default:
					p.State, p.Text = "unknown", "单次任务 · 暂无执行结果"
				}
			case "active":
				p.Text = "systemd · 已激活"
			case "inactive":
				p.Text = "systemd · 未激活"
				p.State = "bad"
			case "failed":
				p.Text = "systemd · 失败"
				p.State = "bad"
			case "running", "healthy", "unhealthy", "starting":
				p.Text = "容器运行中 · 仅存活检测"
				switch v.State {
				case "healthy":
					p.Text = "容器健康检查通过"
				case "unhealthy":
					p.State, p.Text = "bad", "容器健康检查失败"
				case "starting":
					p.State, p.Text = "unknown", "容器启动中，等待健康检查"
				}
				p.applyProbes(v, plans[key])
				p.Counter = v.CPU
				p.Bytes = v.Memory
				if v.Memory != nil && v.Limit != nil && *v.Limit > 0 {
					n := 100 * float64(*v.Memory) / float64(*v.Limit)
					p.Memory = &n
				}
			case "missing":
				p.State = "bad"
				p.Text = "未发现容器"
			case "unknown":
				p.State = "unknown"
				p.Text = "读取受限"
			default:
				p.State = "bad"
				p.Text = "容器停止"
			}
		}
		if history {
			err = storeHistoricalPoint(tx, space, key, p, now)
		} else {
			err = db.record(tx, space, key, p, now)
		}
		if err != nil {
			return nil, err
		}
	}
	if err := db.routeProbes(tx, space, host, h, now, history, plans); err != nil {
		return nil, err
	}
	return watch, nil
}

// Compare executions, not scrapes. A late older success must not close a
// newer failure. No inferred frequency for a boot or manual job.
func (p *point) taskHealth(prev point, seconds int64) {
	p.TaskLast, p.TaskFailures = max(prev.TaskLast, prev.TaskEnded), prev.TaskFailures
	if prev.TaskLast == 0 && prev.TaskEnded > 0 && prev.State == "bad" {
		p.TaskFailures = 1 // v6 samples did not include a failure count.
	}
	r := p.Task
	if r == nil {
		return
	}
	grace := max(120, 2*seconds)
	if r.State == "running" {
		if r.Timeout > 0 && r.Started > 0 && p.At > r.Started+r.Timeout {
			p.State, p.Text = "bad", "单次任务 · 已超过服务执行时限"
		}
		return
	}
	if r.Trigger > 0 && r.Trigger > r.Ended+5 && p.At > r.Trigger+grace {
		p.State, p.Text = "bad", "单次任务 · 已触发但未见本次完成"
		p.TaskLast = max(p.TaskLast, r.Trigger-1)
		return
	}
	if r.Next > 0 && p.At > r.Next+grace && r.Next > max(r.Trigger, r.Ended) {
		p.State, p.Text = "bad", "单次任务 · 已到计划时间，未见触发"
		p.TaskLast = max(p.TaskLast, r.Next-1)
		return
	}
	if r.Ended == 0 {
		return
	}
	if r.Ended < p.TaskLast || (r.Ended == p.TaskLast && (r.State == "success") != (p.TaskFailures == 0)) {
		p.State, p.Text = "unknown", "单次任务 · 结果过旧或冲突，等待新执行"
		return
	}
	if r.Ended > p.TaskLast {
		p.TaskLast = r.Ended
		if r.State == "failed" {
			p.TaskFailures++
		} else {
			p.TaskFailures = 0
		}
	}
	if p.TaskFailures > 1 {
		p.Text = fmt.Sprintf("单次任务 · 连续观察到 %d 次失败", p.TaskFailures)
	}
}

func applyCheckThresholds(tx *sql.Tx, space, key, kind string, p *point, pol policy) error {
	// When the certificate has its own monitored node, keep HTTP availability independent.
	if kind == "http" && p.Days != nil {
		var separate bool
		if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM dependencies d JOIN checks c ON c.space=d.space AND c.resource=d.source
   WHERE d.space=? AND d.target=? AND d.evidence='tls-site' AND c.kind='tls')`, space, key).Scan(&separate); err != nil {
			return err
		}
		if separate {
			pol.TLS = 0
		}
	}
	applyThresholds(p, pol)
	return nil
}

func applyThresholds(p *point, pol policy) {
	if p.State == "ok" && p.RestartDelta != nil && *p.RestartDelta > 0 {
		p.State = "warn"
		p.Text = fmt.Sprintf("本次间隔内容器重启 %d 次", *p.RestartDelta)
	}
	if p.Days != nil && *p.Days < pol.TLS {
		text := fmt.Sprintf("证书剩余 %d 天", *p.Days)
		if p.State == "bad" {
			text = p.Text + " · " + text
		}
		p.State = "bad"
		p.Text = text
	}
	if p.State == "ok" && p.MS != nil && pol.Latency > 0 && *p.MS >= pol.Latency {
		p.State = "warn"
		p.Text = fmt.Sprintf("响应时间 ≥ %d ms", pol.Latency)
	}
	if p.State == "ok" {
		for _, v := range []struct {
			value *float64
			name  string
			limit int
		}{{p.CPU, "CPU", pol.CPU}, {p.Memory, "内存", pol.Memory}, {p.Disk, "根分区", pol.Disk}} {
			if v.value != nil && *v.value >= float64(v.limit) {
				p.State = "warn"
				p.Text = fmt.Sprintf("%s 使用率 ≥ %d%%", v.name, v.limit)
				break
			}
		}
	}
}

func pressureMetric(msg string) string {
	for _, name := range []string{"CPU", "内存", "根分区"} {
		if strings.HasPrefix(msg, name+" 使用率 ≥ ") {
			return name
		}
	}
	return ""
}

// Hold only an already open pressure incident. A first reading below the
// trigger stays healthy. Keep the raw value for trend and replay.
func pressureHold(tx *sql.Tx, space, key string, p *point, pol policy) (bool, error) {
	if pol.Margin == 0 || p.State != "ok" {
		return false, nil
	}
	var msg string
	err := tx.QueryRow("SELECT message FROM incidents WHERE space=? AND resource=? AND rule='check' AND ended=0", space, key).Scan(&msg)
	if err == sql.ErrNoRows {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	for _, v := range []struct {
		name  string
		value *float64
		limit int
	}{{"CPU", p.CPU, pol.CPU}, {"内存", p.Memory, pol.Memory}, {"根分区", p.Disk, pol.Disk}} {
		if pressureMetric(msg) != v.name {
			continue
		}
		line := max(0, v.limit-pol.Margin)
		if v.value == nil {
			p.State, p.Text = "unknown", v.name+" 读数缺失"
			return true, nil
		}
		if *v.value > float64(line) {
			p.State = "warn"
			p.Text = fmt.Sprintf("%s 等待回落至 %d%% 或以下", v.name, line)
			return true, nil
		}
	}
	return false, nil
}

func (db *Store) record(tx *sql.Tx, space, key string, p point, now int64) error {
	var since, seconds int64
	var kind string
	if e := tx.QueryRow("SELECT since,seconds,kind FROM checks WHERE space=? AND resource=?", space, key).Scan(&since, &seconds, &kind); e != nil {
		return e
	}
	if p.At < since {
		return nil
	}
	prev, err := lastPoint(tx, space, key, since)
	if err != nil {
		return err
	}
	if p.At <= prev.At || p.At-prev.At < seconds-min(3, seconds/4) {
		return nil
	}
	if kind == "systemd" {
		p.taskHealth(prev, seconds)
	}
	if kind == "dns" && len(p.Answers) > 0 && len(prev.Answers) > 0 {
		p.ChangedAt = prev.ChangedAt
		if !slices.Equal(prev.Answers, p.Answers) || prev.Extra != p.Extra {
			p.ChangedAt = p.At
		}
	}
	if kind == "tls" && p.Certificate != nil && prev.Certificate != nil {
		p.ChangedAt = prev.ChangedAt
		if p.Certificate.Fingerprint != prev.Certificate.Fingerprint {
			p.ChangedAt = p.At
		}
	}
	p.deltas(prev, seconds)
	pol, e := effective(tx, space, key)
	if e != nil {
		return e
	}
	if e = applyCheckThresholds(tx, space, key, kind, &p, pol); e != nil {
		return e
	}
	var holding bool
	if kind == "host" || kind == "container" {
		holding, e = pressureHold(tx, space, key, &p, pol)
		if e != nil {
			return e
		}
	}
	p.Seconds = seconds
	raw, e := json.Marshal(p)
	if e != nil {
		return e
	}
	res, e := tx.Exec("INSERT INTO samples VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING", space, key, p.At, now, raw)
	if e != nil {
		return e
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil
	}
	if e = rollup(tx, space, key, p); e != nil {
		return e
	}
	if kind == "tls" && p.TLSExpires > 0 && pol.TLSMilestones {
		// A verified NotAfter is direct evidence, independent of transient request failures.
		expiring := p.TLSExpires-now < int64(pol.TLS)*86400
		if err := db.incident(tx, space, key, "tls-expiry", expiring, p.Text, now); err != nil {
			return err
		}
		if expiring {
			return db.incident(tx, space, key, "check", false, "TLS 握手正常", now)
		}

	}
	if holding || p.State == "unknown" {
		return nil
	}
	// A completed run is a discrete result. A second scrape is not a second execution.
	if kind == "systemd" && p.Task != nil && (p.TaskEnded > 0 || p.State == "bad") {
		return db.incident(tx, space, key, "check", p.State == "bad", p.Text, now)
	}
	need := pol.Failures
	if kind == "dns" && p.RecordMismatch {
		need = max(need, 2)
	}
	if p.State == "ok" {
		need = pol.Recoveries
	} else if p.State == "warn" || p.Text == "未发现容器" {
		need = pol.Pressure
	}
	if ok, e := consecutive(tx, space, key, since, seconds, p, need); e != nil || !ok {
		return e
	}
	return db.incident(tx, space, key, "check", p.State != "ok", p.Text, now)
}

func readLatest(tx *sql.Tx, space string, c *catalog, now int64) error {
	index := map[string]*resource{}
	for _, n := range c.Resources {
		index[n.Key] = n
	}
	err := scanRows(tx, `SELECT c.resource,c.kind,c.seconds,c.since,d.credential IS NOT NULL,coalesce(d.heartbeat,d.paired,0),s.payload,coalesce(p.scheme,'https'),coalesce(a.status,0),coalesce(a.expected,'')
 FROM checks c JOIN resources r ON r.key=c.resource AND r.space=c.space LEFT JOIN devices d ON d.workspace=r.space AND d.host=r.host
 LEFT JOIN http_assertions a ON a.space=c.space AND a.resource=c.resource
 LEFT JOIN protocols p ON p.space=c.space AND p.resource=c.resource
 LEFT JOIN samples s ON s.space=c.space AND s.resource=c.resource AND s.at=(SELECT at FROM samples WHERE space=c.space AND resource=c.resource AND at>=c.since AND received>=c.since ORDER BY at DESC LIMIT 1)
 WHERE c.space=?`, func(row *sql.Rows) error {
		var key, kind, scheme string
		var seconds, beat, since int64
		var active bool
		var b []byte
		var rule httpAssertion
		if e := row.Scan(&key, &kind, &seconds, &since, &active, &beat, &b, &scheme, &rule.Status, &rule.Contains); e != nil {
			return e
		}
		n := index[key]
		if kind == "http" {
			n.Protocol = scheme
			if rule != (httpAssertion{}) {
				n.Assertion = &rule
			}
		}
		var v point
		if len(b) > 0 {
			if e := json.Unmarshal(b, &v); e != nil {
				return e
			}
		}
		if kind == "host" || kind == "systemd" || kind == "container" || kind == "database" {
			if !active {
				v = point{State: "unknown", Text: "已撤销"}
			} else if beat == 0 || now-beat >= 90 {
				v = point{State: "unknown", Text: "设备离线"}
			}
		}
		if v.State == "ok" && (kind == "container" || kind == "database") && !samePorts(n.Ports, v.Results) {
			v.State, v.Text = "unknown", "检查已调整，等待下次采样"
			v.Results = nil
		}
		if v.At > 0 && now-v.At > max(90, seconds*2) {
			v = point{State: "unknown", Text: "采样过期"}
		} else if v.At > 0 && v.State == "ok" && (kind == "http" || kind == "platform") && now-v.At > seconds+min(30, max(15, seconds/10)) {
			// Only the current view changes. Never synthesize a sample or resolve an incident.
			v = point{At: v.At, State: "unknown", Text: "检查延迟 · 上次正常，等待最新结果"}
		}
		// Initial polls are due immediately. Bound the grace period even for daily checks.
		n.FirstPending = v.State == "" && since > 0 && now-since <= min(seconds, 300)+min(30, max(15, seconds/10))
		if v.State != "" {
			n.Latest = &v
			if kind == "dns" {
				dns := v
				n.DNS = &dns
			}
		}
		return nil
	}, space)
	if err != nil {
		return err
	}
	if err = readRegistrations(tx, space, index, now); err != nil {
		return err
	}
	if err = readObservers(tx, space, c, index, now); err != nil {
		return err
	}
	return nil
}
func readStatus(tx *sql.Tx, space string, c *catalog, now int64) error {
	if err := readLatest(tx, space, c, now); err != nil {
		return err
	}
	// Daily ranking needs every active member before grouping by impact.
	limit := 1000
	if c.Brief != nil {
		limit = max(limit, c.Brief.Active)
	}
	return scanRows(tx, `SELECT id,resource,rule,message,opened,ended,phase,actor,muted,cluster FROM incidents WHERE space=? AND resource IN (SELECT key FROM active_resources WHERE space=incidents.space) AND (ended=0 OR opened>=? OR ended>=?) ORDER BY ended=0 DESC,opened DESC,id LIMIT ?`, func(row *sql.Rows) error {
		var i incident
		if err := row.Scan(&i.ID, &i.Key, &i.Rule, &i.Message, &i.Opened, &i.Ended, &i.Phase, &i.Actor, &i.Muted, &i.Cluster); err != nil {
			return err
		}
		c.Events = append(c.Events, i)
		return nil
	}, space, now-7*86400, now-7*86400, limit)
}

func locateIncident(tx *sql.Tx, space string, c *catalog, id string) error {
	for _, e := range c.Events {
		if e.ID == id {
			return nil
		}
	}
	var i incident
	err := tx.QueryRow(`SELECT id,resource,rule,message,opened,ended,phase,actor,muted,cluster FROM incidents
 WHERE space=? AND id=? AND resource IN (SELECT key FROM active_resources WHERE space=?)`, space, id, space).Scan(&i.ID, &i.Key, &i.Rule, &i.Message, &i.Opened, &i.Ended, &i.Phase, &i.Actor, &i.Muted, &i.Cluster)
	if err == sql.ErrNoRows {
		return nil
	}
	if err == nil {
		c.Events = append(c.Events, i)
	}
	return err
}

func (db *Store) monitorAction(tx *sql.Tx, o *overview, op string, in input, now int64) error {
	switch op {
	case "policy", "save-policy":
		return db.policyAction(tx, o, op, in, now)
	case "history":
		return sampleHistory(tx, o, in, now)
	case "mute":
		if in.Revision < 0 || in.Revision > 43200 {
			return badBody
		}
		until := now + in.Revision*60
		if in.Revision == 0 {
			until = 0
		}
		res, e := tx.Exec("UPDATE incidents SET muted=? WHERE space=? AND cluster=(SELECT cluster FROM incidents WHERE space=? AND id=? AND ended=0)", until, o.Space, o.Space, in.Target)
		if e != nil {
			return e
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return conflict
		}
		action := "静默"
		if until == 0 {
			action = "取消静默"
		}
		if _, e = tx.Exec("INSERT INTO incident_actions(incident,at,action) SELECT id,?,? FROM incidents WHERE space=? AND ended=0 AND cluster=(SELECT cluster FROM incidents WHERE space=? AND id=?)", now, action, o.Space, o.Space, in.Target); e != nil {
			return e
		}
		return audit(tx, now, o.User, o.Space, op, fmt.Sprintf("%s %d", in.Target, until))
	case "ack":
		res, e := tx.Exec("UPDATE incidents SET phase='ack',actor=? WHERE space=? AND id=? AND phase='open' AND ended=0", o.User, o.Space, in.Target)
		if e != nil {
			return e
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return conflict
		}
		if _, e = tx.Exec("INSERT INTO incident_actions(incident,at,action) VALUES(?,?,'确认')", in.Target, now); e != nil {
			return e
		}
	case "assertion":
		return saveAssertion(tx, o, in, now)
	case "protocol":
		if _, err := tx.Exec("UPDATE spaces SET generation=generation+1 WHERE id=?", o.Space); err != nil {
			return err
		}
		if strings.HasPrefix(in.Target, "@web/") {
			return conflict
		}
		if in.Name != "https" && in.Name != "http" {
			return badBody
		}
		r, e := tx.Exec("UPDATE checks SET since=? WHERE space=? AND resource=? AND kind='http'", now+1, o.Space, in.Target)
		if e != nil {
			return e
		}
		if n, _ := r.RowsAffected(); n != 1 {
			return conflict
		}
		if _, e = tx.Exec("INSERT INTO protocols VALUES(?,?,?) ON CONFLICT(space,resource) DO UPDATE SET scheme=excluded.scheme", o.Space, in.Target, in.Name); e != nil {
			return e
		}
	default:
		return db.notificationAction(tx, o, op, in, now)
	}
	return audit(tx, now, o.User, o.Space, op, in.Target)
}

func (db *Store) checkOffline(now int64) error {
	return db.checkOfflineContext(context.Background(), now)
}
func (db *Store) checkOfflineContext(ctx context.Context, now int64) error {
	// Reconnects or another SQLite writer can invalidate the TEMP counters.
	if !db.postgres && now-db.lastPrune >= 300 {
		if err := db.prepareHistory(ctx); err != nil {
			return err
		}
	}
	tx, e := db.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	type deviceCheck struct {
		space, key string
		offline    bool
	}
	var hosts []deviceCheck
	e = scanRows(tx, `SELECT d.workspace,coalesce(min(CASE WHEN c.kind='host' THEN r.key END),min(r.key)),coalesce(d.heartbeat,d.paired) FROM devices d JOIN resources r ON r.space=d.workspace AND r.host=d.host JOIN checks c ON c.space=r.space AND c.resource=r.key WHERE d.credential IS NOT NULL AND c.kind IN ('host','database','container','systemd') GROUP BY d.workspace,d.host`, func(row *sql.Rows) error {
		var space, host string
		var beat int64
		if e := row.Scan(&space, &host, &beat); e != nil {
			return e
		}
		hosts = append(hosts, deviceCheck{space, host, now-beat >= 90})
		return nil
	})
	if e != nil {
		return e
	}
	for _, h := range hosts {
		msg := "Agent 已恢复"
		if h.offline {
			msg = "Agent 心跳中断"
		}
		if e = db.incident(tx, h.space, h.key, "offline", h.offline, msg, now); e != nil {
			return e
		}
	}
	if e = reminders(tx, now); e != nil {
		return e
	}
	pruning := now-db.lastPrune >= 300
	var deferred []string
	if pruning {
		if db.postgres {
			deferred, e = expireMetadata(tx, now)
		} else {
			e = db.prune(tx, now)
		}
		if e != nil {
			return e
		}
	}
	if e = tx.Commit(); e != nil || !pruning {
		return e
	}
	for _, space := range deferred {
		e = errors.Join(e, db.trimPostgresHistory(space, now))
	}
	if e == nil {
		db.lastPrune = now
	}
	return e
}
