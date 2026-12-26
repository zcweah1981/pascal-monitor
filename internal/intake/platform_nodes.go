package intake

import (
	"database/sql"
	"encoding/json"
	"strings"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
	"github.com/zcweah1981/pascal-monitor/internal/hosting"
)

const platformPrefix = "@web/platform/"

// The binding ID already distinguishes provider, account, project and environment.
// Keep the snapshot, aliases and credentials outside the topology payload.
func addPlatform(tx *sql.Tx, space, project, id, provider string, s hosting.Snapshot, now int64) error {
	env := ""
	switch provider {
	case "vercel", "pages", "workers":
		env = s.Env
	case "railway":
		env = strings.ToLower(strings.TrimSpace(s.Label))
	}
	key := platformPrefix + id
	node := resource{Checks: []check{}, Provider: provider, Environment: env, Candidate: discovery.Candidate{Key: key, Kind: "platform", Name: s.Name + " · " + s.Label, Evidence: "platform", Confidence: "confirmed", Recommended: true}}
	b, _ := json.Marshal(node)
	if _, e := tx.Exec("INSERT INTO resources VALUES(?,?,'',NULL,?)", space, key, b); e != nil {
		return e
	}
	if _, e := tx.Exec("INSERT INTO project_resources VALUES(?,?,?)", space, project, key); e != nil {
		return e
	}
	_, e := tx.Exec("INSERT INTO checks(space,resource,kind,seconds,since) VALUES(?,?,'platform',300,?)", space, key, now)
	return e
}

func migratePlatforms(tx *sql.Tx) error {
	type row struct {
		space, project, id, provider string
		s                            hosting.Snapshot
	}
	var rows []row
	e := scanRows(tx, "SELECT space,project,id,provider,snapshot FROM hosted_apps", func(r *sql.Rows) error {
		var a row
		var b []byte
		if err := r.Scan(&a.space, &a.project, &a.id, &a.provider, &b); err != nil {
			return err
		}
		if err := json.Unmarshal(b, &a.s); err != nil {
			return err
		}
		rows = append(rows, a)
		return nil
	})
	if e != nil {
		return e
	}
	now := time.Now().Unix()
	spaces := map[string]bool{}
	for _, a := range rows {
		if e = addPlatform(tx, a.space, a.project, a.id, a.provider, a.s, now); e != nil {
			return e
		}
		spaces[a.space] = true
	}
	for space := range spaces {
		if _, e = tx.Exec("UPDATE spaces SET generation=generation+1 WHERE id=?", space); e != nil {
			return e
		}
		if e = captureVersions(tx, space, "hosted-bind", now); e != nil {
			return e
		}
	}
	return nil
}

func platformPoint(s hosting.Snapshot, issue string, now int64) point {
	p := point{At: now, State: "unknown", Text: "尚无明确结果"}
	if issue != "" {
		p.Text = "平台读取失败"
		if issue == "denied" {
			p.Text = "授权失效"
		}
		return p
	}
	p.Instance = s.Deployment
	switch strings.ToUpper(s.State) {
	case "READY", "SUCCESS", "ACTIVE":
		p.State = "ok"
		p.Text = "部署就绪"
	case "HEALTHY", "ACTIVE_HEALTHY", "OK":
		p.State = "ok"
		p.Text = "检查通过"
	case "DEGRADED", "UNHEALTHY":
		p.State = "bad"
		p.Text = "服务检查异常"
	case "ERROR", "FAILED", "FAILURE":
		p.State = "bad"
		p.Text = "部署失败"
	case "BUILDING", "DEPLOYING":
		p.Text = "部署中"
	case "DNS":
		p.Text = "已读取解析配置"
	case "RESTRICTED":
		p.Text = "访问受限"
	case "AUTH_ONLY":
		p.Text = "Auth 正常 · 未配置 REST 表"
	}
	return p
}

func (db *Store) savePlatform(space, id, issue string, b []byte, now int64) error {
	tx, e := db.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	r, e := tx.Exec("UPDATE hosted_apps SET attempted=?,issue=?,snapshot=?,checked=CASE WHEN ?='' THEN ? ELSE checked END WHERE space=? AND id=? AND attempted<?", now, issue, b, issue, now, space, id, now)
	if e != nil {
		return e
	}
	if n, _ := r.RowsAffected(); n == 0 {
		return nil
	}
	var snap hosting.Snapshot
	if e = json.Unmarshal(b, &snap); e != nil {
		return e
	}
	if issue == "denied" {
		if e = db.incident(tx, space, platformPrefix+id, "authorization", true, "平台授权失效，已暂停同步", now); e != nil {
			return e
		}
	}
	if e = db.record(tx, space, platformPrefix+id, platformPoint(snap, issue, now), now); e != nil {
		return e
	}
	return tx.Commit()
}
