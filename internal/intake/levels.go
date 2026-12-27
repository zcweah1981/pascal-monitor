package intake

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strconv"
	"time"
)

type overrides map[string]int

func (p *policy) fields() map[string]*int {
	return map[string]*int{"Cooldown": &p.Cooldown, "Margin": &p.Margin, "Interval": &p.Interval, "Website": &p.Website, "DNS": &p.DNS, "CPU": &p.CPU, "Memory": &p.Memory, "Disk": &p.Disk, "TLS": &p.TLS, "Domain": &p.Domain, "Latency": &p.Latency, "Failures": &p.Failures, "Pressure": &p.Pressure, "Recoveries": &p.Recoveries}
}

func (p *policy) apply(changes overrides) bool {
	fields := p.fields()
	for k, v := range changes {
		if k == "WindowStart" || k == "WindowEnd" {
			continue
		}
		if k == "ManualExpiry" {
			date, e := time.Parse("20060102", strconv.Itoa(v))
			if e != nil || date.Year() < 2000 || date.Year() > 2199 {
				return false
			}
			p.manualExpiry = date.Unix()
			continue
		}
		if fields[k] == nil {
			return false
		}
		*fields[k] = v
	}
	return p.valid()
}

// A shared check uses the most protective effective value across its projects.
// An explicit resource setting wins even when it is less restrictive.
func combine(base policy, projects []overrides, resource overrides) policy {
	result := base
	fields := result.fields()
	for i, changes := range projects {
		p := base
		p.apply(changes)
		for k, ptr := range p.fields() {
			old, v := *fields[k], *ptr
			higher := k == "Margin" || k == "TLS" || k == "Domain" || k == "Recoveries"
			switch {
			case i == 0 || k == "Latency" && old == 0:
				*fields[k] = v
			case higher:
				*fields[k] = max(v, old)
			case k != "Latency" || v != 0:
				*fields[k] = min(v, old)
			}
		}
	}
	result.apply(resource)
	return result
}

type levels struct {
	base                policy
	projects, resources map[string]overrides
}

func loadLevels(tx *sql.Tx, space string) (levels, error) {
	p, e := getPolicy(tx, space)
	l := levels{p, map[string]overrides{}, map[string]overrides{}}
	if e != nil {
		return l, e
	}
	e = scanRows(tx, `SELECT s.scope,coalesce(p.title,s.target),s.config FROM scoped_policies s LEFT JOIN projects p ON s.scope='project' AND p.space=s.space AND p.id=s.target WHERE s.space=?`, func(row *sql.Rows) error {
		var kind, key string
		var b []byte
		if e := row.Scan(&kind, &key, &b); e != nil {
			return e
		}
		var v overrides
		if e := json.Unmarshal(b, &v); e != nil {
			return e
		}
		if kind == "project" {
			l.projects[key] = v
		} else {
			l.resources[key] = v
		}
		return nil
	}, space)
	return l, e
}
func (l levels) resolve(key string, names []string) policy {
	var projects []overrides
	for _, n := range names {
		projects = append(projects, l.projects[n])
	}
	return combine(l.base, projects, l.resources[key])
}

func resolveResource(tx *sql.Tx, space, key string, p policy) (policy, error) {
	var projects []overrides
	var res overrides
	e := scanRows(tx, `SELECT 'project',s.config FROM project_resources r LEFT JOIN scoped_policies s ON s.space=r.space AND s.scope='project' AND s.target=r.project WHERE r.space=? AND r.resource=?
 UNION ALL SELECT scope,config FROM scoped_policies WHERE space=? AND scope='resource' AND target=?`, func(row *sql.Rows) error {
		var kind string
		var b []byte
		if e := row.Scan(&kind, &b); e != nil {
			return e
		}
		var v overrides
		if b != nil {
			if e := json.Unmarshal(b, &v); e != nil {
				return e
			}
		}
		if kind == "project" {
			projects = append(projects, v)
		} else {
			res = v
		}
		return nil
	}, space, key, space, key)
	return combine(p, projects, res), e
}
func effective(tx *sql.Tx, space, key string) (policy, error) {
	p, e := getPolicy(tx, space)
	if e != nil {
		return p, e
	}
	return resolveResource(tx, space, key, p)
}
func devicePolicy(tx *sql.Tx, space, host string) (policy, error) {
	p, e := getPolicy(tx, space)
	if e != nil {
		return p, e
	}
	// Use a common tick so a 120 s and a 300 s check can both be sampled on time.
	var tick int
	e = scanRows(tx, `SELECT DISTINCT c.seconds FROM checks c JOIN resources r ON r.space=c.space AND r.key=c.resource WHERE c.space=? AND r.host=? AND c.kind IN ('host','container','database','systemd')`, func(row *sql.Rows) error {
		var sec int
		if err := row.Scan(&sec); err != nil {
			return err
		}
		for sec != 0 {
			tick, sec = sec, tick%sec
		}
		return nil
	}, space, host)
	if tick != 0 {
		p.Interval = tick
	}
	return p, e
}

func refreshChecks(tx *sql.Tx, space string) error {
	return refreshPolicyChecks(tx, space, nil, 0)
}

func refreshPolicyChecks(tx *sql.Tx, space string, previous *levels, now int64) error {
	l, e := loadLevels(tx, space)
	if e != nil {
		return e
	}
	type row struct {
		key, kind string
		seconds   int
		names     []string
	}
	items := map[string]*row{}
	e = scanRows(tx, `SELECT c.resource,c.kind,c.seconds,coalesce(p.title,'') FROM checks c LEFT JOIN project_resources r ON r.space=c.space AND r.resource=c.resource LEFT JOIN projects p ON p.space=r.space AND p.id=r.project WHERE c.space=?`, func(r *sql.Rows) error {
		var key, kind, name string
		var seconds int
		if err := r.Scan(&key, &kind, &seconds, &name); err != nil {
			return err
		}
		if items[key] == nil {
			items[key] = &row{key: key, kind: kind, seconds: seconds}
		}
		if name != "" {
			items[key].names = append(items[key].names, name)
		}
		return nil
	}, space)
	if e != nil {
		return e
	}
	for _, r := range items {
		if r.kind == "job" || r.kind == "platform" {
			continue
		}
		current := l.resolve(r.key, r.names)
		if previous != nil && r.kind == "tls" {
			before := previous.resolve(r.key, r.names)
			if before.TLS != current.TLS || before.TLSMilestones != current.TLSMilestones {
				// Recheck only affected certificates. Ignore in-flight results for the old policy.
				if _, e = tx.Exec("UPDATE checks SET since=? WHERE space=? AND resource=? AND kind='tls'", now+1, space, r.key); e != nil {
					return e
				}
			}
		}
		sec := current.seconds(r.kind)
		if sec != r.seconds {
			if _, e = tx.Exec("UPDATE checks SET seconds=? WHERE space=? AND resource=? AND kind=?", sec, space, r.key, r.kind); e != nil {
				return e
			}
		}
	}
	return nil
}

func (db *Store) saveScope(tx *sql.Tx, o *overview, in input, now int64) error {
	p, e := getPolicy(tx, o.Space)
	if e != nil {
		return e
	}
	candidate := p
	if in.Overrides == nil || !candidate.apply(in.Overrides) {
		return badBody
	}
	var generation int64
	var member bool
	if e = tx.QueryRow(`SELECT generation,EXISTS(SELECT 1 FROM project_resources r JOIN active_resources a ON a.space=r.space AND a.key=r.resource WHERE r.space=? AND r.project=? AND r.resource=?) FROM spaces WHERE id=? AND EXISTS(SELECT 1 FROM projects WHERE space=? AND id=?)`, o.Space, in.Name, in.Target, o.Space, o.Space, in.Name).Scan(&generation, &member); e == sql.ErrNoRows {
		return conflict
	}
	if e != nil {
		return e
	}
	target := in.Name
	switch in.Operation {
	case "project":
		if in.Target != "" {
			return badBody
		}
	case "resource":
		if !member {
			return conflict
		}
		target = in.Target
	default:
		return badBody
	}
	if generation != in.Generation {
		return conflict
	}
	start, hasStart := in.Overrides["WindowStart"]
	end, hasEnd := in.Overrides["WindowEnd"]
	if hasStart || hasEnd {
		if in.Operation != "resource" || start <= 0 || end <= start || end-start > 31*86400 {
			return badBody
		}
	}
	if _, ok := in.Overrides["ManualExpiry"]; ok {
		if in.Operation != "resource" {
			return badBody
		}
		var dns bool
		if e := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM checks WHERE space=? AND resource=? AND kind='dns')", o.Space, in.Target).Scan(&dns); e != nil {
			return e
		}
		if !dns {
			return badBody
		}
	}
	previous, e := loadLevels(tx, o.Space)
	if e != nil {
		return e
	}
	raw, _ := json.Marshal(in.Overrides)
	if len(in.Overrides) == 0 {
		_, e = tx.Exec("DELETE FROM scoped_policies WHERE space=? AND scope=? AND target=?", o.Space, in.Operation, target)
	} else {
		_, e = tx.Exec("INSERT INTO scoped_policies VALUES(?,?,?,?) ON CONFLICT(space,scope,target) DO UPDATE SET config=excluded.config", o.Space, in.Operation, target, raw)
	}
	if e != nil {
		return e
	}
	if e = refreshPolicyChecks(tx, o.Space, &previous, now); e != nil {
		return e
	}
	if e = db.evaluateDomains(tx, o.Space, p, now); e != nil {
		return e
	}
	return o.changed(tx, "scope-policy", fmt.Sprintf("%s %s %s", in.Operation, target, raw), now)
}
