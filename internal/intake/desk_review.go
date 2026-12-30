package intake

import (
	"context"
	"database/sql"
	"encoding/json"
	"slices"
	"strings"
	"time"
)

// Preferences are scoped to the current member. They never become a monitoring plan.
func (o *overview) reviewCandidate(tx *sql.Tx, in input, now int64) error {
	d := o.Desk
	if in.Operation == "reset" {
		if _, ok := d.Decisions[in.Source]; !ok {
			return conflict
		}
		delete(d.Decisions, in.Source)
		return nil
	}
	if in.Draft == nil || len(in.Draft.Picks) == 0 || len(in.Draft.Picks) > 512 {
		return badBody
	}
	if d.Decisions == nil {
		d.Decisions = map[string]deskDecision{}
	}
	type candidate struct{ kind, evidence string }
	allowed := map[string]candidate{}
	hosts := map[string]int64{}
	for _, p := range in.Draft.Picks {
		if p.Host == "" {
			continue
		}
		if v, ok := hosts[p.Host]; ok {
			if v != p.Revision {
				return conflict
			}
			continue
		}
		if len(hosts) >= 32 {
			return badBody
		}
		s, e := freshScan(tx, o.Space, p.Host, p.Revision, now)
		if e != nil {
			return e
		}
		hosts[p.Host] = p.Revision
		for _, n := range s.Graph.Candidates {
			if n.Excluded == "" {
				allowed[n.Key] = candidate{n.Kind, n.Evidence}
			}
		}
	}
	c, e := readCatalog(tx, o.Space)
	if e != nil {
		return e
	}
	if e = readHosted(tx, o.Space, c, now); e != nil {
		return e
	}
	for _, s := range d.Sources {
		if s.Issue != "" || now-s.Checked >= 600 {
			continue
		}
		if s.Snapshot.Env != "dns" {
			allowed["cloud:"+s.ID] = candidate{"platform", ""}
		}
		for _, name := range s.Snapshot.Domains {
			allowed["https://"+name] = candidate{"site", ""}
		}
	}
	for _, s := range c.Hosted {
		if s.Issue == "" {
			for _, name := range s.Snapshot.Domains {
				allowed["https://"+name] = candidate{"site", ""}
			}
		}
	}
	for _, p := range in.Draft.Picks {
		n, ok := allowed[p.Key]
		if !ok || (p.Host != "" && !strings.HasPrefix(p.Key, p.Host+"/")) {
			return conflict
		}
		v := deskDecision{Mode: in.Operation, Evidence: n.evidence}
		switch in.Operation {
		case "task":
			if n.kind != "systemd" {
				return badBody
			}
		case "defer":
		case "assign":
			if len(p.Projects) == 0 || len(p.Projects) > 32 || (p.Host == "" && len(p.Projects) > 1 && !slices.ContainsFunc(d.Sources, func(s deskSource) bool { return "cloud:"+s.ID == p.Key && s.shareable() })) {
				return badBody
			}
			for _, title := range p.Projects {
				i := slices.IndexFunc(c.Projects, func(x project) bool { return x.Title == title })
				if i < 0 {
					return conflict
				}
				v.Projects = append(v.Projects, c.Projects[i].ID)
			}
		default:
			return badBody
		}
		d.Decisions[p.Key] = v
	}
	if len(d.Decisions) > 2048 {
		return conflict
	}
	return nil
}

// Refresh at most one opted-in source per pass. Fetch without holding a write lock.
func (db *Store) pollDiscovery(ctx context.Context) {
	now := db.now().Unix()
	var o overview
	var in input
	oldest := now - 299
	rows, e := db.QueryContext(ctx, `SELECT d.space,d.actor,d.body FROM discovery_desks d JOIN members m ON m.space=d.space AND m.name=d.actor WHERE m.role IN ('owner','admin')`)
	if e != nil {
		return
	}
	for rows.Next() {
		var space, user string
		var body []byte
		var d discoveryDesk
		if rows.Scan(&space, &user, &body) != nil || json.Unmarshal(body, &d) != nil || d.Expires > now {
			continue
		}
		for _, s := range d.Sources {
			if !s.Follow || s.Checked >= oldest {
				continue
			}
			oldest = s.Checked
			o.Space, o.User = space, user
			in.Source, in.Version = s.ID, d.Version
		}
	}
	rows.Close()
	if in.Source == "" {
		return
	}
	tx, e := db.Begin()
	if e != nil {
		return
	}
	e = db.deskAccess(tx, &o, &in)
	tx.Rollback()
	if e != nil {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 14*time.Second)
	defer cancel()
	v := db.fetchHosted(ctx, o.Space, "desk-refresh", in)
	if ctx.Err() == context.Canceled {
		return
	}
	tx, e = db.Begin()
	if e != nil {
		return
	}
	defer tx.Rollback()
	var role string
	if tx.QueryRow("SELECT role FROM members WHERE space=? AND name=?", o.Space, o.User).Scan(&role) != nil || (role != "admin" && role != "owner") {
		return
	}
	if e = o.readDesk(tx); e != nil || o.Desk.Version != in.Version {
		return
	}
	d := o.Desk
	for i, s := range d.Sources {
		if !s.Follow || s.ID != in.Source {
			continue
		}
		if v.Issue == "" && (v.Snapshot.ID != s.Snapshot.ID || v.Snapshot.Project != s.Snapshot.Project || v.Snapshot.Env != s.Snapshot.Env) {
			v.Issue = "missing"
		}
		if v.Issue == "" {
			v.Snapshot.Connection, v.Snapshot.Alias = s.Snapshot.Connection, s.Snapshot.Alias
			v.Snapshot.TokenExpires = s.Snapshot.TokenExpires
			d.Sources[i].Snapshot = *v.Snapshot
			d.Sources[i].Digest = v.Digest
		}
		d.Sources[i].Checked = now
		d.Sources[i].Issue = v.Issue
		if v.Issue == "denied" || v.Issue == "missing" {
			d.Sources[i].Follow = false
		}
		if s.Issue != v.Issue || s.Digest != d.Sources[i].Digest {
			d.Version++
			d.PreviewID = ""
			d.Expires = 0
			if audit(tx, now, o.User, o.Space, "desk-sync", "discovery") != nil {
				return
			}
		}
		b, e := json.Marshal(d)
		if e != nil {
			return
		}
		res, e := tx.Exec("UPDATE discovery_desks SET body=?,revision=? WHERE space=? AND actor=? AND revision=?", b, d.Version, o.Space, o.User, in.Version)
		if e != nil {
			return
		}
		if count, _ := res.RowsAffected(); count == 1 {
			_ = tx.Commit()
		}
		return
	}
}
