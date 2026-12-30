package intake

import (
	"context"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"slices"
	"strings"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/hosting"
)

const deskSchema = `CREATE TABLE IF NOT EXISTS discovery_desks (
 space TEXT NOT NULL, actor TEXT NOT NULL, revision BIGINT NOT NULL, body BYTEA NOT NULL, secrets BYTEA NOT NULL,
 PRIMARY KEY(space,actor), FOREIGN KEY(space,actor) REFERENCES members(space,name) ON DELETE CASCADE);`

type deskSource struct {
	ID, Provider, Digest, Issue string
	Snapshot                    hosting.Snapshot
	Checked                     int64
	Follow                      bool
}

func (s deskSource) shareable() bool {
	return s.Provider == "supabase" || s.Provider == "supabase_public" || s.Provider == "database"
}

type deskPick struct {
	Key, Host string
	Revision  int64
	Projects  []string
}
type deskLink struct{ Project, From, To string }
type deskDraft struct {
	Picks   []deskPick
	Parents map[string]string
	Links   []deskLink
}
type deskDecision struct {
	Mode, Evidence string
	Projects       []string
}
type discoveryDesk struct {
	Decisions                    map[string]deskDecision
	Seen                         []string
	Reviewed                     int64
	Version, Generation, Expires int64
	PreviewID                    string
	Sources                      []deskSource
	Draft                        deskDraft
	secrets                      map[string][]byte
}

// A DNS draft is private to its author. A matching hostname is source
// evidence only, never proof of the registrar or an authoritative nameserver.
func (o *overview) dnsSources(tx *sql.Tx, now int64) error {
	var raw []byte
	err := tx.QueryRow("SELECT body FROM discovery_desks WHERE space=? AND actor=?", o.Space, o.User).Scan(&raw)
	if err == sql.ErrNoRows {
		return nil
	}
	if err != nil {
		return err
	}
	var d struct{ Sources []deskSource }
	if err = json.Unmarshal(raw, &d); err != nil {
		return err
	}
	for _, s := range d.Sources {
		if s.Issue != "" || now-s.Checked >= 600 || (s.Provider != "dns" && s.Provider != "digitalocean") {
			continue
		}
		for _, n := range o.Catalog.Resources {
			if n.Kind == "domain" && slices.Contains(s.Snapshot.Domains, n.Name) && !slices.Contains(n.DNSHosts, s.Provider) {
				n.DNSHosts = append(n.DNSHosts, s.Provider)
			}
		}
	}
	return nil
}

func (o *overview) readDesk(tx *sql.Tx) error {
	d := &discoveryDesk{secrets: map[string][]byte{}}
	o.Desk = d
	var b, s []byte
	e := tx.QueryRow("SELECT revision,body,secrets FROM discovery_desks WHERE space=? AND actor=?", o.Space, o.User).Scan(&d.Version, &b, &s)
	if e == sql.ErrNoRows {
		return nil
	}
	if e != nil {
		return e
	}
	if e = json.Unmarshal(b, d); e != nil {
		return e
	}
	return json.Unmarshal(s, &d.secrets)
}

func (o *overview) deskAAD(id string) string { return "desk/" + o.User + "/" + id }
func (db *Store) deskAccess(tx *sql.Tx, o *overview, in *input) error {
	if err := o.readDesk(tx); err != nil {
		return err
	}
	if o.Desk.Version != in.Version {
		return conflict
	}
	for _, s := range o.Desk.Sources {
		if s.ID == in.Source {
			a, e := db.openAccess(o.Space, o.deskAAD(s.ID), o.Desk.secrets[s.ID])
			if e != nil {
				return e
			}
			in.Access = &a
			in.Target = s.Snapshot.ID
			in.Operation = s.Snapshot.Env
			return nil
		}
	}
	return conflict
}

// Validate only the authorizations being promoted to ongoing monitoring.
// Network calls finish before the write transaction and share one time budget.
func (db *Store) recheckDesk(o *overview, in *input) error {
	d := o.Desk
	now := db.now().Unix()
	if in.Version != d.Version || in.PreviewID == "" || in.PreviewID != d.PreviewID || d.Expires <= now {
		return conflict
	}
	ctx, cancel := context.WithTimeout(context.Background(), 14*time.Second)
	defer cancel()
	in.verified = map[string]*hostedPreview{}
	for _, p := range d.Draft.Picks {
		id, ok := strings.CutPrefix(p.Key, "cloud:")
		if !ok {
			continue
		}
		idx := slices.IndexFunc(d.Sources, func(s deskSource) bool { return s.ID == id })
		if idx < 0 {
			return conflict
		}
		s := d.Sources[idx]
		access, err := db.openAccess(o.Space, o.deskAAD(id), d.secrets[id])
		if err != nil {
			return err
		}
		v := db.fetchHosted(ctx, o.Space, "hosted-preview", input{Access: &access, Target: s.Snapshot.ID, Operation: s.Snapshot.Env})
		if v.Issue != "" || v.Digest != s.Digest {
			return conflict
		}
		in.verified[id] = v
	}
	return nil
}

func (db *Store) deskAction(tx *sql.Tx, o *overview, op string, in input, now int64) error {
	if err := o.readDesk(tx); err != nil {
		return err
	}
	d := o.Desk
	if op == "desk-load" {
		return nil
	}
	if d.Version != in.Version {
		return conflict
	}
	var gen int64
	if e := tx.QueryRow("SELECT generation FROM spaces WHERE id=?", o.Space).Scan(&gen); e != nil {
		return e
	}
	switch op {
	case "desk-review":
		if e := o.reviewCandidate(tx, in, now); e != nil {
			return e
		}
	case "desk-seen":
		if len(in.Resources) > 2048 || gen != in.Generation {
			return conflict
		}
		for _, v := range in.Resources {
			if _, e := hex.DecodeString(v); len(v) != 64 || e != nil {
				return badBody
			}
		}
		d.Seen = in.Resources
		d.Reviewed = now
	case "desk-follow":
		i := slices.IndexFunc(d.Sources, func(s deskSource) bool { return s.ID == in.Source })
		if i < 0 || (in.Operation != "start" && in.Operation != "stop") {
			return badBody
		}
		d.Sources[i].Follow = in.Operation == "start"
	case "desk-add", "desk-refresh":
		v := o.Hosted
		if v.Issue != "" {
			if op != "desk-refresh" {
				return conflict
			}
			i := slices.IndexFunc(d.Sources, func(s deskSource) bool { return s.ID == in.Source })
			if i < 0 {
				return conflict
			}
			d.Sources[i].Issue = v.Issue
			break
		}
		if op == "desk-add" && v.Digest != in.Digest {
			return conflict
		}
		a := in.Access
		id := hex.EncodeToString(digest(strings.Join([]string{a.Provider, a.Scope, v.Snapshot.Project, in.Target, in.Operation}, "\x00")))
		if op == "desk-refresh" && id != in.Source {
			return conflict
		}
		box, e := db.box()
		if e != nil {
			return e
		}
		if op == "desk-add" {
			if in.Group != "" && (!validTitle(in.Group) || (a.Token != "" && strings.Contains(in.Group, a.Token))) {
				return badBody
			}
			v.Snapshot.Alias = in.Group
			v.Snapshot.Connection = secret()[:24]
			// Only the same saved grant in this user's desk can combine scopes.
			for _, prior := range d.Sources {
				if prior.Provider != a.Provider || prior.Snapshot.Connection == "" || prior.Snapshot.Alias != in.Group {
					continue
				}
				previous, err := db.openAccess(o.Space, o.deskAAD(prior.ID), d.secrets[prior.ID])
				if err == nil && previous == *a {
					v.Snapshot.Connection = prior.Snapshot.Connection
					break
				}
			}
		}
		b, _ := json.Marshal(a)
		d.secrets[id] = box.Seal(nil, nil, b, hostedAAD(o.Space, o.deskAAD(id)))
		s := deskSource{id, a.Provider, v.Digest, "", *v.Snapshot, now, false}
		i := slices.IndexFunc(d.Sources, func(s deskSource) bool { return s.ID == id })
		if i < 0 {
			if len(d.Sources) >= 50 {
				return conflict
			}
			d.Sources = append(d.Sources, s)
		} else {
			s.Follow = d.Sources[i].Follow
			if op == "desk-refresh" {
				s.Snapshot.Connection, s.Snapshot.Alias = d.Sources[i].Snapshot.Connection, d.Sources[i].Snapshot.Alias
				s.Snapshot.TokenExpires = d.Sources[i].Snapshot.TokenExpires
			}
			d.Sources[i] = s
		}
	case "desk-forget":
		if d.secrets[in.Source] == nil {
			return conflict
		}
		delete(d.secrets, in.Source)
		delete(d.Decisions, "cloud:"+in.Source)
		d.Sources = slices.DeleteFunc(d.Sources, func(s deskSource) bool { return s.ID == in.Source })
	case "desk-save", "desk-preview":
		if in.Draft == nil || len(in.Draft.Picks) > 512 || len(in.Draft.Parents) > 64 || len(in.Draft.Links) > 128 {
			return badBody
		}
		if in.Generation != gen {
			return conflict
		}
		d.Draft = *in.Draft
		d.Generation = gen
		if op == "desk-preview" {
			// Exercise the same membership, lifecycle and edge rules without making any check visible.
			if _, e := tx.Exec("SAVEPOINT desk_trial"); e != nil {
				return e
			}
			if e := db.applyDesk(tx, o, now, true); e != nil {
				return e
			}
			if _, e := tx.Exec("ROLLBACK TO SAVEPOINT desk_trial"); e != nil {
				return e
			}
			if _, e := tx.Exec("RELEASE SAVEPOINT desk_trial"); e != nil {
				return e
			}
			// Persist only explicit edits targeting existing projects. Recheck
			// source evidence and IDs outside the rolled-back trial.
			if len(in.Resources) > 0 {
				keys := map[string]bool{}
				for _, key := range in.Resources {
					keys[key] = true
				}
				var edited deskDraft
				for _, p := range d.Draft.Picks {
					if keys[p.Key] {
						edited.Picks = append(edited.Picks, p)
					}
				}
				if len(edited.Picks) != len(in.Resources) {
					return conflict
				}
				if e := o.reviewCandidate(tx, input{Operation: "assign", Draft: &edited}, now); e != nil {
					return e
				}
			}
			d.PreviewID = secret()
			d.Expires = now + 600
		}
	case "desk-confirm":
		if in.PreviewID == "" || in.PreviewID != d.PreviewID || d.Expires <= now || gen != d.Generation {
			return conflict
		}
		for i, s := range d.Sources {
			if v := in.verified[s.ID]; v != nil {
				if v.Digest != s.Digest {
					return conflict
				}
				v.Snapshot.Connection, v.Snapshot.Alias = s.Snapshot.Connection, s.Snapshot.Alias
				v.Snapshot.TokenExpires = s.Snapshot.TokenExpires
				d.Sources[i].Snapshot = *v.Snapshot
			}
		}
		if e := db.applyDesk(tx, o, now, false); e != nil {
			return e
		}
		pol, e := getPolicy(tx, o.Space)
		if e != nil {
			return e
		}
		if e = db.evaluateDomains(tx, o.Space, pol, now); e != nil {
			return e
		}
		for _, p := range d.Draft.Picks {
			if id, ok := strings.CutPrefix(p.Key, "cloud:"); ok {
				delete(d.secrets, id)
				d.Sources = slices.DeleteFunc(d.Sources, func(s deskSource) bool { return s.ID == id })
			}
		}
		d.Draft = deskDraft{}
	default:
		return badBody
	}
	if op != "desk-preview" {
		d.Expires = 0
		d.PreviewID = ""
	}
	d.Version++
	b, e := json.Marshal(d)
	if e != nil {
		return e
	}
	s, _ := json.Marshal(d.secrets)
	res, e := tx.Exec(`INSERT INTO discovery_desks VALUES(?,?,?,?,?)
 ON CONFLICT(space,actor) DO UPDATE SET revision=excluded.revision,body=excluded.body,secrets=excluded.secrets
 WHERE discovery_desks.revision=?`, o.Space, o.User, d.Version, b, s, in.Version)
	if e != nil {
		return e
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return conflict
	}
	if op == "desk-save" {
		return nil
	}
	return audit(tx, now, o.User, o.Space, op, "discovery")
}

// A batch only adds candidates. Existing memberships, suspended checks and archived resources
// are managed separately, never overwritten by an old discovery snapshot.
func (db *Store) applyDesk(tx *sql.Tx, o *overview, now int64, preview bool) error {
	d := o.Desk
	c, e := readCatalog(tx, o.Space)
	if e != nil {
		return e
	}
	if e = readHosted(tx, o.Space, c, now); e != nil {
		return e
	}
	if len(d.Draft.Picks) == 0 {
		return badBody
	}
	held := map[string]bool{}
	for _, n := range append(slices.Clone(c.Resources), c.Inactive...) {
		held[n.Key] = true
	}
	for _, k := range c.Ignored {
		held[k] = true
	}
	selected := map[string]deskPick{}
	hosts := map[string][]deskPick{}
	var order []string
	var web []webSelection
	var cloud []deskPick
	projects := map[string]string{}
	touched := map[string]bool{}
	for _, p := range c.Projects {
		projects[p.Title] = p.ID
	}
	for _, p := range d.Draft.Picks {
		if p.Key == "" || selected[p.Key].Key != "" || held[p.Key] || len(p.Projects) == 0 || len(p.Projects) > 64 {
			return conflict
		}
		for _, title := range p.Projects {
			if !businessTitle(title) {
				return badBody
			}
			touched[title] = true
		}
		selected[p.Key] = p
		switch {
		case p.Host != "":
			if hosts[p.Host] == nil {
				order = append(order, p.Host)
			}
			hosts[p.Host] = append(hosts[p.Host], p)
		case strings.HasPrefix(p.Key, "cloud:"):
			cloud = append(cloud, p)
		case strings.HasPrefix(p.Key, "https://"):
			if len(p.Projects) != 1 {
				return badBody
			}
			domain := strings.TrimPrefix(p.Key, "https://")
			found := false
			for _, s := range d.Sources {
				if s.Issue == "" && now-s.Checked < 600 && slices.Contains(s.Snapshot.Domains, domain) {
					found = true
				}
			}
			for _, s := range c.Hosted {
				if s.Issue == "" && slices.Contains(s.Snapshot.Domains, domain) {
					found = true
				}
			}
			if !found {
				return conflict
			}
			site := webSelection{Target: p.Key, Title: p.Projects[0]}
			if id := projects[site.Title]; id != "" {
				site.Name = id
				site.Title = ""
			}
			web = append(web, site)
		default:
			return badBody
		}
	}
	if len(order) > 32 || len(web) > 32 {
		return badBody
	}
	aliases := map[string]string{}
	gen := c.Generation
	commit := func(prefix string, in input) error {
		in.Generation = gen
		if err := o.catalogAction(tx, prefix+"preview", in, now); err != nil {
			return err
		}
		for _, r := range o.Plan.Rows {
			if r.Mode != "monitor" {
				continue
			}
			if r.Reactivate || r.Reused && r.Shared == "" && prefix != "" && held[r.Key] {
				return conflict
			}
			to := r.Key
			if r.Shared != "" {
				to = r.Shared
			}
			aliases[r.Key] = to
			if url, ok := strings.CutPrefix(r.Key, "@web/site/https/"); ok {
				aliases["https://"+url] = to
			}
		}
		in.PreviewID = o.Plan.ID
		if err := o.catalogAction(tx, prefix+"confirm", in, now); err != nil {
			return err
		}
		o.Plan = nil
		gen++
		return nil
	}
	if len(web) > 0 {
		if e = commit("web-", input{Sites: web}); e != nil {
			return e
		}
	}
	for _, host := range order {
		picks := hosts[host]
		in := input{Host: host, Revision: picks[0].Revision}
		s, err := freshScan(tx, o.Space, host, in.Revision, now)
		if err != nil {
			return err
		}
		found := 0
		for _, n := range s.Graph.Candidates {
			v := choice{Key: n.Key, Mode: "defer"}
			if p, ok := selected[n.Key]; ok && p.Host == host {
				if n.Excluded != "" || p.Revision != s.Revision {
					return conflict
				}
				v.Mode = "monitor"
				v.Projects = slices.Clone(p.Projects)
				found++
			}
			in.Choices = append(in.Choices, v)
		}
		if found != len(picks) {
			return conflict
		}
		if e = commit("", in); e != nil {
			return e
		}
	}
	lookup := func(title string) (string, error) {
		var id string
		err := tx.QueryRow("SELECT id FROM projects WHERE space=? AND title=?", o.Space, title).Scan(&id)
		if err == sql.ErrNoRows {
			return "", conflict
		}
		return id, err
	}
	for _, p := range cloud {
		id := strings.TrimPrefix(p.Key, "cloud:")
		i := slices.IndexFunc(d.Sources, func(s deskSource) bool { return s.ID == id })
		if i < 0 {
			return conflict
		}
		s := d.Sources[i]
		if len(p.Projects) > 1 && !s.shareable() {
			return badBody
		}
		if s.Issue != "" || now-s.Checked >= 600 || s.Snapshot.Env == "dns" {
			return conflict
		}
		a, err := db.openAccess(o.Space, o.deskAAD(id), d.secrets[id])
		if err != nil {
			return err
		}
		in := input{Title: p.Projects[0], Target: s.Snapshot.ID, Operation: s.Snapshot.Env, Access: &a, Digest: s.Digest}
		in.Name, err = lookup(in.Title)
		if err != nil && err != conflict {
			return err
		}
		v := &hostedPreview{Snapshot: &s.Snapshot, Digest: s.Digest}
		if e = db.bindHosted(tx, o, "hosted-bind", in, v, now); e != nil {
			return e
		}
		aliases[p.Key] = platformPrefix + v.bound
	}
	// Resolve secondary memberships after all primary bindings exist, regardless of pick order.
	for _, p := range cloud {
		for _, title := range p.Projects[1:] {
			id, err := lookup(title)
			if err != nil {
				return err
			}
			in := input{Name: id, Target: aliases[p.Key]}
			if err := editMembership(tx, o.Space, "share", in); err != nil {
				return err
			}
			if err := validateStage(tx, o.Space, id, id, ""); err != nil {
				return err
			}
			if err := o.changed(tx, "share", id+" "+in.Target, now); err != nil {
				return err
			}
		}
	}
	for test, prod := range d.Draft.Parents {
		if !touched[test] {
			return badBody
		}
		a, err := lookup(prod)
		if err != nil {
			return err
		}
		b, err := lookup(test)
		if err != nil {
			return err
		}
		if e = o.environment(tx, "environment-pair", input{Name: a, Target: b}, now); e != nil {
			return e
		}
	}
	for _, link := range d.Draft.Links {
		if !touched[link.Project] || aliases[link.From] == "" && aliases[link.To] == "" {
			return badBody
		}
		id, err := lookup(link.Project)
		if err != nil {
			return err
		}
		resolve := func(k string) string {
			if v := aliases[k]; v != "" {
				return v
			}
			return k
		}
		in := input{Name: id, Source: resolve(link.From), Target: resolve(link.To), Operation: "production"}
		for _, k := range []string{in.Source, in.Target} {
			var env string
			if e = tx.QueryRow(`SELECT coalesce(json_extract(CAST(node AS TEXT),'$.environment'),'') FROM active_resources WHERE space=? AND key=?`, o.Space, k).Scan(&env); e != nil {
				if e == sql.ErrNoRows {
					return conflict
				}
				return e
			}
			if env != "" {
				in.Operation = env
			}
		}
		if in.Operation == "production" {
			var test bool
			if e = tx.QueryRow("SELECT EXISTS(SELECT 1 FROM project_environments WHERE space=? AND testing=?)", o.Space, id).Scan(&test); e != nil {
				return e
			}
			if test {
				in.Operation = "preview"
			}
		}
		if e = validateStage(tx, o.Space, id, id, in.Operation); e != nil {
			return e
		}
		if e = editDependency(tx, o.Space, "link", in); e != nil {
			return e
		}
		if e = o.changed(tx, "link", in.Source+" → "+in.Target, now); e != nil {
			return e
		}
	}
	o.Catalog, e = readCatalog(tx, o.Space)
	if e != nil {
		return e
	}
	if e = o.Catalog.readEnvironments(tx, o.Space); e != nil {
		return e
	}
	if preview {
		// Hosted IDs are generated anew during confirmation. Only the candidate keys are stable.
		o.Catalog.PreviewKeys = make(map[string]string, len(selected))
		for key := range selected {
			if target := aliases[key]; target != "" {
				o.Catalog.PreviewKeys[key] = target
			}
		}
	}
	return readHosted(tx, o.Space, o.Catalog, now)
}
