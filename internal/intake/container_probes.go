package intake

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"slices"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

// Configuration belongs to the confirmed logical resource, never the scan.
type storedNode struct {
	Public *publicDetails `json:"public,omitempty"`
	discovery.Candidate
	Ports []agent.Endpoint `json:"ports,omitempty"`
}

func (o *overview) configurePorts(tx *sql.Tx, in input, now int64) error {
	if len(in.Ports) > 3 || in.Ports == nil {
		return badBody
	}
	var raw []byte
	var since, seconds, beat int64
	err := tx.QueryRow(`SELECT r.node,c.since,c.seconds,coalesce(d.heartbeat,0) FROM active_resources r
 JOIN checks c ON c.space=r.space AND c.resource=r.key
 LEFT JOIN devices d ON d.workspace=r.space AND d.host=r.host AND d.credential IS NOT NULL
 WHERE r.space=? AND r.key=? AND c.kind IN ('container','database')`, o.Space, in.Target).Scan(&raw, &since, &seconds, &beat)
	if err == sql.ErrNoRows {
		return invalid
	}
	if err != nil {
		return err
	}
	var n storedNode
	if json.Unmarshal(raw, &n) != nil || n.Kind != "container" && n.Kind != "database" {
		return invalid
	}
	latest, err := lastPoint(tx, o.Space, in.Target, since)
	if err != nil {
		return err
	}
	seen := map[string]bool{}
	for _, e := range in.Ports {
		if !e.Valid() || seen[e.Kind] {
			return badBody
		}
		seen[e.Kind] = true
		if beat == 0 || now-beat >= 90 || now-latest.At > max(90, 2*seconds) || in.Digest != latest.Instance || !slices.Contains(latest.Options, e) {
			return conflict
		}
		var exists bool
		if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM dependencies d JOIN active_resources r ON r.space=d.space AND r.key=d.target WHERE d.space=? AND d.source=? AND d.evidence=?)`, o.Space, in.Target, "health_"+e.Kind).Scan(&exists); err != nil {
			return err
		}
		if exists {
			return conflict
		}
	}
	n.Ports = in.Ports
	data, err := json.Marshal(n)
	if err != nil {
		return err
	}
	if _, err = tx.Exec("UPDATE resources SET node=? WHERE space=? AND key=?", data, o.Space, in.Target); err != nil {
		return err
	}
	return o.changed(tx, "container-probes", in.Target, now)
}

func samePorts(plan []agent.Endpoint, results []agent.ProbeResult) bool {
	if len(results) != len(plan) {
		return false
	}
	for i, e := range plan {
		if results[i].Endpoint != e {
			return false
		}
	}
	return true
}

func (p *point) applyProbes(v agent.Reading, plan []agent.Endpoint) {
	p.Options = v.Options
	if len(plan) == 0 {
		return
	}
	pending := false
	for _, e := range plan {
		result := agent.ProbeResult{Endpoint: e, State: "unknown"}
		for _, a := range v.Results {
			if a.Endpoint == e {
				result = a
				break
			}
		}
		p.Results = append(p.Results, result)
		if result.State == "unknown" {
			pending = true
			continue
		}
		if result.State == "bad" && p.State != "bad" {
			p.State = "bad"
			switch e.Kind {
			case "tcp":
				p.Text = fmt.Sprintf("TCP %d 无法连接", e.Port)
			case "udp":
				p.Text = fmt.Sprintf("UDP %d 未绑定", e.Port)
			case "http":
				p.Text = fmt.Sprintf("HTTP %s 未响应", e.Path)
				if result.Code != 0 {
					p.Text = fmt.Sprintf("HTTP %s 返回 %d", e.Path, result.Code)
				}
			}
		}
	}
	if p.State == "ok" {
		if pending {
			p.State, p.Text = "unknown", "容器运行中 · 探针待核对"
		} else {
			p.Text = fmt.Sprintf("容器运行中 · %d 项探针通过", len(plan))
		}
	}
}
