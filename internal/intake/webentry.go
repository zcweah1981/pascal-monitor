package intake

import (
	"database/sql"
	"encoding/json"
	"net/url"
	"regexp"
	"slices"
	"strings"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
	"github.com/zcweah1981/pascal-monitor/internal/webprobe"
)

// NULL revision denotes an independent public target. A device resource
// must still reference a real scan. Keep the column order for portable copies.
const webSchema = `
ALTER TABLE resources RENAME TO old_resources;
CREATE TABLE resources(
 space TEXT NOT NULL REFERENCES spaces(id),key TEXT NOT NULL,host TEXT NOT NULL,revision INTEGER,node BLOB NOT NULL,
 CHECK((host='' AND revision IS NULL AND key LIKE '@web/%') OR (host<>'' AND revision IS NOT NULL AND key NOT LIKE '@web/%')),
 PRIMARY KEY(space,key),FOREIGN KEY(space,host,revision) REFERENCES scans(workspace,host,revision));
INSERT INTO resources SELECT * FROM old_resources;
DROP TABLE old_resources;
CREATE INDEX resource_host ON resources(space,host);
ALTER TABLE imports RENAME TO old_imports;
CREATE TABLE imports(
 space TEXT NOT NULL REFERENCES spaces(id),id TEXT NOT NULL,actor TEXT NOT NULL,host TEXT NOT NULL,revision INTEGER,
 generation INTEGER NOT NULL,expires INTEGER NOT NULL,confirmed INTEGER,plan BLOB NOT NULL,applied INTEGER,
 CHECK((host='')=(revision IS NULL)),
 PRIMARY KEY(space,id),FOREIGN KEY(space,host,revision) REFERENCES scans(workspace,host,revision));
INSERT INTO imports SELECT * FROM old_imports;
DROP TABLE old_imports;
CREATE UNIQUE INDEX import_generation ON imports(space,applied) WHERE applied IS NOT NULL;
PRAGMA user_version=12;`

const webPostgres = `
ALTER TABLE resources ALTER COLUMN revision DROP NOT NULL,
 ADD CHECK((host='' AND revision IS NULL AND key LIKE '@web/%') OR (host<>'' AND revision IS NOT NULL AND key NOT LIKE '@web/%'));
ALTER TABLE imports ALTER COLUMN revision DROP NOT NULL, ADD CHECK((host='')=(revision IS NULL));
UPDATE pascal_meta SET version=12 WHERE singleton;`

var publicPath = regexp.MustCompile("^[A-Za-z0-9_./~-]{0,256}$")

func website(raw string) (*scanView, string, error) {
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || u.Host != u.Hostname() || strings.ContainsAny(raw, "?#%") || !publicPath.MatchString(u.Path) || strings.Contains(u.Path, "//") || slices.Contains(strings.Split(u.Path, "/"), "..") || slices.Contains(strings.Split(u.Path, "/"), ".") {
		return nil, "", badBody
	}
	domain := strings.ToLower(u.Hostname())
	q := webprobe.Target{Kind: "http", Scheme: u.Scheme, Domain: domain}
	if !q.Valid() {
		return nil, "", badBody
	}
	s := &scanView{}
	add := func(kind, name, key string) string {
		k := "@web/" + kind + "/" + key
		s.Graph.Candidates = append(s.Graph.Candidates, discovery.Candidate{Key: k, Kind: kind, Name: name, Evidence: "public-url", Confidence: "high", Recommended: true})
		return k
	}
	dns := add("domain", domain, domain)
	name := domain
	if u.Path != "/" {
		name += u.Path
	}
	site := add("site", name, u.Scheme+"/"+name)
	s.Graph.Edges = []discovery.Edge{{From: dns, To: site, Evidence: "route-domain"}}
	if u.Scheme == "https" {
		cert := add("certificate", domain, domain)
		s.Graph.Edges = append(s.Graph.Edges, discovery.Edge{From: dns, To: cert, Evidence: "tls-domain"}, discovery.Edge{From: cert, To: site, Evidence: "tls-site"})
	}
	return s, u.Scheme, nil
}

// Use the same preview, scope policies and commit transaction as VPS imports.
func (o *overview) webPlan(tx *sql.Tx, in input, now int64) error {
	s, scheme, err := website(in.Target)
	if err != nil {
		return err
	}
	c, err := readCatalog(tx, o.Space)
	if err != nil {
		return err
	}
	title := ""
	for _, p := range c.Projects {
		if p.ID == in.Name {
			title = p.Title
		}
	}
	if title == "" {
		return conflict
	}
	known := map[string]bool{}
	var choices []choice
	for _, n := range s.Graph.Candidates {
		v := choice{Key: n.Key, Projects: []string{title}, Mode: "monitor"}
		for _, r := range append(slices.Clone(c.Resources), c.Inactive...) {
			if r.Key != n.Key {
				continue
			}
			known[n.Key] = true
			v.Projects = append(v.Projects, r.Projects...)
			if r.Lifecycle != nil {
				if r.Lifecycle.Status == "removed" && o.Role != "owner" {
					return invalid
				}
				v.Reactivate = true
			}
		}
		choices = append(choices, v)
	}
	o.Plan, err = prepare(s, known, choices, now)
	if err != nil {
		return err
	}
	o.Plan.Web = s.Graph.Candidates
	o.Plan.Scheme = scheme
	return sharePublic(tx, o.Space, s, o.Plan)
}

// Alias only public checks with identical protocol and target. A manual
// endpoint has no right to rewrite the evidence of an existing device.
func sharePublic(tx *sql.Tx, space string, scan *scanView, p *importPlan) error {
	candidates := map[string]discovery.Candidate{}
	for _, n := range scan.Graph.Candidates {
		switch n.Kind {
		case "domain", "site", "certificate":
			candidates[n.Key] = n
		}
	}
	if len(candidates) == 0 {
		return nil
	}
	type identity struct{ kind, name, scheme string }
	type match struct {
		key, host string
		projects  []string
	}
	index := map[identity][]*match{}
	byKey := map[string]*match{}
	err := scanRows(tx, `SELECT r.key,r.host,r.node,coalesce(t.scheme,'https'),p.title FROM active_resources r
 JOIN checks c ON c.space=r.space AND c.resource=r.key
 JOIN project_resources m ON m.space=r.space AND m.resource=r.key
 JOIN projects p ON p.space=m.space AND p.id=m.project
 LEFT JOIN protocols t ON t.space=r.space AND t.resource=r.key
 WHERE r.space=? AND c.kind IN ('http','dns','tls') ORDER BY r.key,p.title`, func(row *sql.Rows) error {
		var key, host, scheme, title string
		var raw []byte
		if e := row.Scan(&key, &host, &raw, &scheme, &title); e != nil {
			return e
		}
		if byKey[key] == nil {
			var n discovery.Candidate
			if e := json.Unmarshal(raw, &n); e != nil {
				return e
			}
			id := identity{n.Kind, n.Name, scheme}
			byKey[key] = &match{key: key, host: host}
			index[id] = append(index[id], byKey[key])
		}
		byKey[key].projects = append(byKey[key].projects, title)
		return nil
	}, space)
	if err != nil {
		return err
	}
	for i := range p.Rows {
		r := &p.Rows[i]
		n, ok := candidates[r.Key]
		if !ok || r.Reused || r.Mode != "monitor" {
			continue
		}
		scheme := "https"
		if n.Kind == "site" && p.Scheme != "" {
			scheme = p.Scheme
		}
		for _, m := range index[identity{n.Kind, n.Name, scheme}] {
			if (scan.Graph.Host == "") == (m.host == "") {
				continue
			}
			r.Shared = m.key
			r.Reused = true
			r.Projects = append(r.Projects, m.projects...)
			slices.Sort(r.Projects)
			r.Projects = slices.Compact(r.Projects)
			break
		}
	}
	return nil
}

func (o *overview) createProject(tx *sql.Tx, title string, now int64) error {
	if !validProject(title) {
		return badBody
	}
	result, err := tx.Exec("INSERT INTO projects VALUES(?,?,?) ON CONFLICT(space,title) DO NOTHING", o.Space, secret()[:24], title)
	if err != nil {
		return err
	}
	if n, err := result.RowsAffected(); err != nil || n != 1 {
		return conflict
	}
	return o.changed(tx, "project-create", title, now)
}
