package intake

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
)

// A single state per monitored host, including shared infrastructure.
type capacityState struct {
	At, Sent        int64
	Candidate, Peak int
	Reasons         int
}

const (
	spaceLow = 1 << iota
	forecast
	cpuLoad
	memoryLoad
)

func (s *capacityState) observe(n *resource, now int64, cooldown int) (string, string) {
	c, v := n.Capacity, n.Latest
	if c == nil || v == nil || v.Disk == nil || v.State == "unknown" {
		s.Candidate = 0
		return "", ""
	}
	if v.At <= s.At {
		return "", ""
	}
	if v.At-s.At > max(150, v.Seconds*2+60) {
		s.Candidate = 0
	}
	s.At = v.At
	level, mask := 0, 0
	var reasons []string
	d := c.Disk
	if *v.Disk >= float64(d.Limit-5) {
		level = 1
		if *v.Disk >= float64(d.Limit) {
			level = 2
		}
		mask |= spaceLow
		reasons = append(reasons, fmt.Sprintf("根分区 %.1f%%（阈值 %d%%）", *v.Disk, d.Limit))
	}
	if d.Reason == "" && d.Hours <= 168 {
		level = max(level, 2)
		if d.Hours <= 24 {
			level = 3
		}
		mask |= forecast
		reasons = append(reasons, fmt.Sprintf("按近期增速预计约 %d 小时后耗尽", d.Hours))
	} else if d.Change != nil && *d.Change >= 2 {
		level = max(level, 1)
		mask |= forecast
		reasons = append(reasons, fmt.Sprintf("根分区约一天增加 %.1f 个百分点", *d.Change))
	}
	for _, m := range []struct {
		w    *pressureWindow
		name string
		flag int
	}{{c.CPU, "CPU", cpuLoad}, {c.Memory, "内存", memoryLoad}} {
		if w := m.w; w != nil && (w.High || w.Change != nil && *w.Change >= 15 && w.Mean >= 60) {
			level = max(level, 1)
			if w.BothHigh {
				level = max(level, 2)
			}
			mask |= m.flag
			reasons = append(reasons, fmt.Sprintf("%s 近 15 分钟均值 %.1f%%", m.name, w.Mean))
		}
	}
	if s.Peak == 0 && s.Reasons&mask == 0 {
		s.Candidate = 0
		s.Reasons = 0
	}
	s.Reasons |= mask
	if level == 0 {
		if s.Peak == 0 {
			*s = capacityState{Sent: s.Sent}
			return "", ""
		}
		if s.Reasons&forecast != 0 && (d.Reason == "short" || d.Reason == "unstable") ||
			s.Reasons&cpuLoad != 0 && (c.CPU == nil || c.CPU.Change == nil) ||
			s.Reasons&memoryLoad != 0 && (c.Memory == nil || c.Memory.Change == nil) ||
			s.Reasons&spaceLow != 0 && *v.Disk >= float64(d.Limit-6) {
			s.Candidate = 0
			return "", ""
		}
		if s.Candidate != -1 {
			s.Candidate = -1
			return "", ""
		}
		*s = capacityState{Sent: now}
		return "容量恢复", "连续两次核对，已不再满足容量预警条件。"
	}
	previous := s.Candidate
	s.Candidate = level
	level = min(previous, level)
	if level <= s.Peak || s.Peak == 0 && level == 1 && s.Sent > 0 && now-s.Sent < int64(cooldown)*60 {
		return "", ""
	}
	title := "容量预警"
	if s.Peak > 0 {
		title = "容量风险加重"
	}
	s.Peak, s.Sent = level, now
	if mask&(spaceLow|forecast) != 0 && c.Sources != nil {
		r := c.Sources.Current.Review
		if r != nil && r.IdleDay != nil && *r.IdleDay >= 1<<30 {
			reasons = append(reasons, fmt.Sprintf("可优先核对闲置至少 24 小时的非共享构建缓存约 %.1f GiB", float64(*r.IdleDay)/(1<<30)))
		}
	}
	return title, strings.Join(reasons, "，") + "。请核对主机用量来源与趋势。"
}

func (s *gapState) capacityNotices(tx *sql.Tx, space string, c *catalog, now int64) error {
	var subscribed bool
	if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM subscriptions WHERE space=?)", space).Scan(&subscribed); err != nil {
		return err
	}
	if !subscribed {
		s.Capacity = nil
		return nil
	}
	hosts := &catalog{}
	for _, n := range c.Resources {
		if n.Kind == "host" && len(n.Checks) > 0 {
			hosts.Resources = append(hosts.Resources, n)
		}
	}
	if err := readCapacity(tx, space, hosts, now); err != nil {
		return err
	}
	levels, err := loadLevels(tx, space)
	if err != nil {
		return err
	}
	next := map[string]capacityState{}
	for _, n := range hosts.Resources {
		v := s.Capacity[n.Key]
		w := levels.resources[n.Key]
		p := levels.resolve(n.Key, n.Projects)
		if p.maintenance(now) || int64(w["WindowStart"]) <= now && now < int64(w["WindowEnd"]) {
			v.Candidate = 0
		} else {
			title, msg := v.observe(n, now, max(30, p.Cooldown))
			if title != "" {
				if err = environmentNotice(tx, space, n.Key, title, msg, now, "capacity:"+n.Key); err != nil {
					return err
				}
			}
		}
		if v != (capacityState{}) {
			next[n.Key] = v
		}
	}
	s.Capacity = next
	return nil
}

func setCapacityNotify(tx *sql.Tx, space string, on bool) error {
	if _, err := tx.Exec("INSERT INTO gap_states(space) VALUES(?) ON CONFLICT(space) DO UPDATE SET enabled=gap_states.enabled", space); err != nil {
		return err
	}
	var raw []byte
	if err := tx.QueryRow("SELECT body FROM gap_states WHERE space=?", space).Scan(&raw); err != nil {
		return err
	}
	var s gapState
	if len(raw) > 0 && json.Unmarshal(raw, &s) != nil {
		return invalid
	}
	s.CapacityEnabled = on
	if !on {
		s.Capacity = nil
		if _, err := tx.Exec("UPDATE deliveries SET status='cancelled' WHERE space=? AND cluster LIKE 'capacity:%' AND status='pending'", space); err != nil {
			return err
		}
	}
	body, _ := json.Marshal(s)
	_, err := tx.Exec("UPDATE gap_states SET body=? WHERE space=?", body, space)
	return err
}
