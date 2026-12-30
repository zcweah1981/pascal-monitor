package intake

import (
	"database/sql"
	"encoding/json"
	"net/netip"
	"net/url"
	"slices"
	"strconv"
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

func website(raw string) (*scanView, string, error) {
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || u.Host != u.Hostname() || strings.ContainsAny(raw, "?#%") || !webprobe.ValidPath(u.Path) {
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

type webCheckSpec struct {
	webprobe.Options
	Status int `json:"status,omitempty"`
}
type publicDetails struct {
	Options    webprobe.Options `json:"options"`
	Registrar  string           `json:"registrar,omitempty"`
	Registered int64            `json:"registered,omitempty"`
}

func updatePublic(tx *sql.Tx, space, key string, change func(*publicDetails)) error {
	var raw []byte
	if err := tx.QueryRow("SELECT node FROM resources WHERE space=? AND key=?", space, key).Scan(&raw); err != nil {
		return err
	}
	var n storedNode
	if err := json.Unmarshal(raw, &n); err != nil {
		return err
	}
	if n.Public == nil {
		n.Public = &publicDetails{}
	}
	change(n.Public)
	b, err := json.Marshal(n)
	if err != nil {
		return err
	}
	_, err = tx.Exec("UPDATE resources SET node=? WHERE space=? AND key=?", b, space, key)
	return err
}

type webSelection struct {
	Target, Name, Title string
}

// Each selection refers to an existing ID or an explicitly new business.
// A batch uses one scheme and one generation so a stale row rejects the entire preview.
func (o *overview) webPlan(tx *sql.Tx, in input, now int64) error {
	batch := in.Sites
	if batch == nil {
		title := in.Title
		if in.Name != "" {
			title = ""
		} // Legacy single-target clients may send both fields.
		batch = []webSelection{{in.Target, in.Name, title}}
	} else if len(batch) == 0 || len(batch) > 32 || in.Target != "" || in.Name != "" || in.Title != "" {
		return badBody
	}
	spec := in.WebCheck
	if spec != nil {
		kind := in.Operation
		if kind == "" {
			kind = "site"
		}
		if len(batch) != 1 {
			return badBody
		}
		if spec.Method == "GET" {
			spec.Method = ""
		}
		spec.Expected = strings.ToLower(strings.TrimSuffix(strings.TrimSpace(spec.Expected), "."))
		if ip, e := netip.ParseAddr(spec.Expected); e == nil {
			spec.Expected = ip.String()
		}
		if !spec.Valid(kind) || kind != "site" && spec.Status != 0 || !(httpAssertion{Status: spec.Status}).Valid() {
			return badBody
		}
		if spec.Port == 443 {
			spec.Port = 0
		}
	}
	c, err := readCatalog(tx, o.Space)
	if err != nil {
		return err
	}
	s := &scanView{}
	scheme := ""
	known := map[string]bool{}
	independent := map[string]bool{}
	var choices []choice
	seen := map[string]bool{}
	for _, site := range batch {
		scan, protocol, e := website(site.Target)
		if e != nil || scheme != "" && scheme != protocol || site.Name != "" && site.Title != "" {
			return badBody
		}
		if in.Operation != "" {
			if (in.Operation != "domain" && in.Operation != "certificate") || protocol != "https" || len(batch) != 1 {
				return badBody
			}
			for _, n := range scan.Graph.Candidates {
				if n.Kind == "site" && strings.Contains(n.Name, "/") {
					return badBody
				}
			}
			scan.Graph.Edges = nil
		}
		scheme = protocol
		title := site.Title
		for _, p := range c.Projects {
			if site.Name != "" && p.ID == site.Name {
				title = p.Title
			}
			if site.Name == "" && p.Title == title {
				return conflict
			}
		}
		if in.Standalone && (site.Name != "" || site.Title != "" || len(batch) != 1) {
			return badBody
		}
		if title == "" && !in.Standalone {
			return conflict
		}
		for _, n := range scan.Graph.Candidates {
			if in.Operation != "" && n.Kind != in.Operation {
				continue
			}
			if spec != nil && n.Kind == "certificate" && spec.Port != 0 {
				suffix := ":" + strconv.Itoa(spec.Port)
				n.Name += suffix
				n.Key += suffix
			}
			// Multiple paths on one domain can be reviewed in separate batches.
			if seen[n.Key] {
				return badBody
			}
			seen[n.Key] = true
			v := choice{Key: n.Key, Projects: []string{title}, Mode: "monitor"}
			if in.Standalone {
				v.Projects = []string{}
				independent[n.Key] = true
			}
			for _, set := range [][]*resource{c.Resources, c.Inactive} {
				for _, r := range set {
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
			}
			choices = append(choices, v)
			s.Graph.Candidates = append(s.Graph.Candidates, n)
		}
		s.Graph.Edges = append(s.Graph.Edges, scan.Graph.Edges...)
	}
	o.Plan, err = prepare(s, known, independent, choices, now)
	if err != nil {
		return err
	}
	o.Plan.Web = s.Graph.Candidates
	o.Plan.Scheme = scheme
	if err = sharePublic(tx, o.Space, s, o.Plan); err != nil {
		return err
	}
	if spec != nil {
		o.Plan.WebCheck = spec
		// Never silently replace another project's request method or assertion.
		if in.Operation == "" {
			for j, n := range o.Plan.Web {
				if n.Kind != "site" || !o.Plan.Rows[j].Reused {
					continue
				}
				key := o.Plan.Rows[j].Shared
				if key == "" {
					key = n.Key
				}
				var raw []byte
				var old storedNode
				var rule httpAssertion
				if e := tx.QueryRow("SELECT r.node,coalesce(a.status,0),coalesce(a.expected,'') FROM resources r LEFT JOIN http_assertions a ON a.space=r.space AND a.resource=r.key WHERE r.space=? AND r.key=?", o.Space, key).Scan(&raw, &rule.Status, &rule.Contains); e != nil {
					return e
				}
				if e := json.Unmarshal(raw, &old); e != nil {
					return e
				}
				method := ""
				if old.Public != nil {
					method = old.Public.Options.Method
				}
				if method != spec.Method || rule.Status != spec.Status || rule.Contains != "" {
					return conflict
				}
			}
		}
	}
	return nil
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
	if err := o.insertProject(tx, secret()[:24], title); err != nil {
		return err
	}
	return o.changed(tx, "project-create", title, now)
}

func (o *overview) insertProject(tx *sql.Tx, id, title string) error {
	if !businessTitle(title) {
		return badBody
	}
	result, err := tx.Exec("INSERT INTO projects VALUES(?,?,?) ON CONFLICT(space,title) DO NOTHING", o.Space, id, title)
	if err != nil {
		return err
	}
	if n, err := result.RowsAffected(); err != nil || n != 1 {
		return conflict
	}
	return nil
}
