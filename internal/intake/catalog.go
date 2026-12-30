package intake

import (
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"unicode"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

const catalogSchema = `
ALTER TABLE spaces ADD COLUMN generation INTEGER NOT NULL DEFAULT 0;
CREATE TABLE projects(
 space TEXT NOT NULL REFERENCES spaces(id),id TEXT NOT NULL,title TEXT NOT NULL,
 PRIMARY KEY(space,id),UNIQUE(space,title));
CREATE TABLE resources(
 space TEXT NOT NULL REFERENCES spaces(id),key TEXT NOT NULL,host TEXT NOT NULL,revision INTEGER NOT NULL,node BLOB NOT NULL,
 PRIMARY KEY(space,key),FOREIGN KEY(space,host,revision) REFERENCES scans(workspace,host,revision));
CREATE TABLE project_resources(
 space TEXT NOT NULL,project TEXT NOT NULL,resource TEXT NOT NULL,
 PRIMARY KEY(space,project,resource),FOREIGN KEY(space,project) REFERENCES projects(space,id),
 FOREIGN KEY(space,resource) REFERENCES resources(space,key));
CREATE TABLE dependencies(
 space TEXT NOT NULL,source TEXT NOT NULL,target TEXT NOT NULL,evidence TEXT NOT NULL,
 PRIMARY KEY(space,source,target,evidence),FOREIGN KEY(space,source) REFERENCES resources(space,key),
 FOREIGN KEY(space,target) REFERENCES resources(space,key));
CREATE TABLE checks(
 space TEXT NOT NULL,resource TEXT NOT NULL,kind TEXT NOT NULL,seconds INTEGER NOT NULL CHECK(seconds>0),
 PRIMARY KEY(space,resource,kind),FOREIGN KEY(space,resource) REFERENCES resources(space,key));
CREATE TABLE ignored(
 space TEXT NOT NULL REFERENCES spaces(id),key TEXT NOT NULL,PRIMARY KEY(space,key));
CREATE TABLE imports(
 space TEXT NOT NULL REFERENCES spaces(id),id TEXT NOT NULL,actor TEXT NOT NULL,host TEXT NOT NULL,revision INTEGER NOT NULL,
 generation INTEGER NOT NULL,expires INTEGER NOT NULL,confirmed INTEGER,plan BLOB NOT NULL,
 PRIMARY KEY(space,id),FOREIGN KEY(space,host,revision) REFERENCES scans(workspace,host,revision));
PRAGMA user_version=3;`

type project struct {
	Parent string `json:"parent,omitempty"`
	Stage  string `json:"stage,omitempty"`
	ID     string `json:"id"`
	Title  string `json:"title"`
}
type check struct {
	Kind    string `json:"kind"`
	Seconds int    `json:"seconds"`
}
type resource struct {
	DNSHosts     []string         `json:"dnsHosts,omitempty"`
	Public       *publicDetails   `json:"public,omitempty"`
	Capacity     *hostCapacity    `json:"capacity,omitempty"`
	Growth       *workloadGrowth  `json:"growth,omitempty"`
	Ports        []agent.Endpoint `json:"ports,omitempty"`
	Provider     string           `json:"provider,omitempty"`
	Environment  string           `json:"environment,omitempty"`
	Job          *jobState        `json:"job,omitempty"`
	Lifecycle    *lifecycle       `json:"lifecycle,omitempty"`
	Vantages     []vantage        `json:"vantages,omitempty"`
	DNS          *point           `json:"dns,omitempty"`
	Registration *registration    `json:"registration,omitempty"`
	FirstPending bool             `json:"firstPending,omitempty"`
	Latest       *point           `json:"latest,omitempty"`
	Assertion    *httpAssertion   `json:"assertion,omitempty"`
	Protocol     string           `json:"protocol,omitempty"`
	discovery.Candidate
	Host     string  `json:"host"`
	Revision int64   `json:"revision"`
	Checks   []check `json:"checks"`
}
type catalog struct {
	PreviewKeys map[string]string `json:"previewKeys,omitempty"`
	Dismissed   [][2]string       `json:"dismissed,omitempty"`
	Brief       *dailyBrief       `json:"brief,omitempty"`
	Hosted      []hostedApp       `json:"hosted,omitempty"`
	Inactive    []*resource       `json:"inactive,omitempty"`
	Probes      []observer        `json:"probes,omitempty"`
	Events      []incident        `json:"events"`
	Generation  int64             `json:"generation"`
	Projects    []project         `json:"projects"`
	Resources   []*resource       `json:"resources"`
	Edges       []discovery.Edge  `json:"edges"`
	Ignored     []string          `json:"ignored"`
}

func readCatalog(tx *sql.Tx, space string) (*catalog, error) {
	c := &catalog{Projects: []project{}, Resources: []*resource{}, Edges: []discovery.Edge{}, Ignored: []string{}}
	if err := tx.QueryRow("SELECT generation FROM spaces WHERE id=?", space).Scan(&c.Generation); err != nil {
		return nil, err
	}
	index := map[string]*resource{}
	err := scanRows(tx, "SELECT id,title FROM projects WHERE space=? ORDER BY title", func(r *sql.Rows) error {
		var p project
		if e := r.Scan(&p.ID, &p.Title); e != nil {
			return e
		}
		c.Projects = append(c.Projects, p)
		return nil
	}, space)
	if err != nil {
		return nil, err
	}
	err = scanRows(tx, `SELECT r.host,coalesce(r.revision,0),r.node,coalesce(l.status,''),coalesce(l.at,0),coalesce(l.actor,''),coalesce(l.monitored,0)
 FROM resources r LEFT JOIN resource_lifecycle l ON l.space=r.space AND l.resource=r.key WHERE r.space=? ORDER BY r.key`, func(r *sql.Rows) error {
		var data []byte
		n := &resource{Checks: []check{}}
		var life lifecycle
		if e := r.Scan(&n.Host, &n.Revision, &data, &life.Status, &life.At, &life.Actor, &life.Monitored); e != nil {
			return e
		}
		if e := json.Unmarshal(data, n); e != nil {
			return e
		}
		n.Projects = []string{}
		index[n.Key] = n
		if life.Status != "" {
			n.Lifecycle = &life
			c.Inactive = append(c.Inactive, n)
		} else {
			c.Resources = append(c.Resources, n)
		}
		return nil
	}, space)
	if err != nil {
		return nil, err
	}
	err = scanRows(tx, `SELECT r.resource,p.title FROM project_resources r JOIN projects p ON p.space=r.space AND p.id=r.project
 WHERE r.space=? ORDER BY p.title`, func(r *sql.Rows) error {
		var key, title string
		if e := r.Scan(&key, &title); e != nil {
			return e
		}
		index[key].Projects = append(index[key].Projects, title)
		return nil
	}, space)
	if err != nil {
		return nil, err
	}
	err = scanRows(tx, "SELECT resource,kind,seconds FROM checks WHERE space=? ORDER BY resource,kind", func(r *sql.Rows) error {
		var key string
		var plan check
		if e := r.Scan(&key, &plan.Kind, &plan.Seconds); e != nil {
			return e
		}
		index[key].Checks = append(index[key].Checks, plan)
		return nil
	}, space)
	if err != nil {
		return nil, err
	}
	err = scanRows(tx, "SELECT source,target,evidence FROM dependencies WHERE space=? ORDER BY source,target,evidence", func(r *sql.Rows) error {
		var e discovery.Edge
		if err := r.Scan(&e.From, &e.To, &e.Evidence); err != nil {
			return err
		}
		c.Edges = append(c.Edges, e)
		return nil
	}, space)
	if err != nil {
		return nil, err
	}
	err = scanRows(tx, "SELECT key FROM ignored WHERE space=? ORDER BY key", func(r *sql.Rows) error {
		var key string
		if e := r.Scan(&key); e != nil {
			return e
		}
		c.Ignored = append(c.Ignored, key)
		return nil
	}, space)
	return c, err
}

type choice struct {
	Reactivate bool     `json:"reactivate,omitempty"`
	Key        string   `json:"key"`
	Projects   []string `json:"projects"`
	Mode       string   `json:"mode"`
}
type importRow struct {
	Shared string `json:"shared,omitempty"`
	choice
	Reused bool    `json:"reused"`
	Checks []check `json:"checks"`
}
type importPlan struct {
	WebCheck  *webCheckSpec         `json:"webCheck,omitempty"`
	Web       []discovery.Candidate `json:"web,omitempty"`
	Scheme    string                `json:"scheme,omitempty"`
	replayed  bool
	ID        string           `json:"id"`
	Expires   int64            `json:"expires"`
	Confirmed bool             `json:"confirmed"`
	Rows      []importRow      `json:"rows"`
	Edges     []discovery.Edge `json:"edges"`
}

// A host can be initialized alongside other hosts. A gap in the sequence
// represents a different catalog edit (policy, rename, link, etc.). Never
// rebase over such a change, or over another decision for this same host.
func importCurrent(tx *sql.Tx, space, host string, base, current int64) error {
	if base == current {
		return nil
	}
	if base < 0 || base > current {
		return conflict
	}
	var count int64
	if err := tx.QueryRow(`SELECT count(*) FROM imports
 WHERE space=? AND applied>? AND applied<=? AND host<>'' AND host<>?`, space, base, current, host).Scan(&count); err != nil {
		return err
	}
	if count != current-base {
		return conflict
	}
	return nil
}

func rules(kind string) []check {
	switch kind {
	case "site":
		return []check{{"http", 300}}
	case "domain":
		return []check{{"dns", 1800}}
	case "certificate":
		return []check{{"tls", 86400}}
	default:
		return []check{{kind, 30}}
	}
}
func businessTitle(title string) bool {
	return validProject(title) && !strings.EqualFold(title, "supabase") && title != "主机监控"
}

func validProject(title string) bool {
	return validTitle(title) && strings.TrimSpace(title) == title && title != "?" && title != "*" && strings.IndexFunc(title, unicode.IsControl) < 0
}

func prepare(scan *scanView, known, independent map[string]bool, choices []choice, now int64) (*importPlan, error) {
	if len(choices) != len(scan.Graph.Candidates) {
		return nil, badBody
	}
	selected := make(map[string]bool)
	plan := &importPlan{ID: secret(), Expires: now + 600, Edges: []discovery.Edge{}}
	seen := map[string]bool{}
	remember := false
	nodes := map[string]discovery.Candidate{}
	for _, n := range scan.Graph.Candidates {
		nodes[n.Key] = n
	}
	for _, v := range choices {
		if nodes[v.Key].Kind == "" || seen[v.Key] {
			return nil, badBody
		}
		seen[v.Key] = true
		row := importRow{choice: v, Reused: known[v.Key], Checks: []check{}}
		switch v.Mode {
		case "defer", "ignore":
			row.Projects = nil
			if v.Mode == "ignore" && !row.Reused {
				remember = true
			}
		case "infrastructure":
			// Standalone inventory can never pause an existing check or remove a membership.
			if row.Reused || nodes[v.Key].Excluded != "" || scan.Graph.Host == "" || nodes[v.Key].Kind == "host" || len(v.Projects) != 0 || v.Reactivate {
				return nil, badBody
			}
			row.Mode = "record"
			row.Projects = []string{}
			selected[v.Key] = true
		case "monitor", "record":
			if len(v.Projects) == 0 && nodes[v.Key].Kind != "host" {
				n := nodes[v.Key]
				if !independent[v.Key] || n.Excluded != "" || v.Reactivate ||
					(n.Kind != "container" && n.Kind != "domain" && n.Kind != "site" && n.Kind != "certificate" && n.Kind != "database") {
					return nil, badBody
				}
			}
			if len(v.Projects) > 1024 {
				return nil, badBody
			}
			slices.Sort(v.Projects)
			row.Projects = slices.Compact(v.Projects)
			for _, title := range row.Projects {
				if !businessTitle(title) {
					return nil, badBody
				}
			}
			if v.Mode == "monitor" {
				if nodes[v.Key].Evidence == "systemd-oneshot" {
					return nil, badBody
				}
				row.Checks = rules(nodes[v.Key].Kind)
			}
			selected[v.Key] = true
		default:
			return nil, badBody
		}
		plan.Rows = append(plan.Rows, row)
	}
	if len(selected) == 0 && (len(known) == 0 || !remember) {
		return nil, badBody
	}
	for _, edge := range scan.Graph.Edges {
		if selected[edge.From] && selected[edge.To] {
			plan.Edges = append(plan.Edges, edge)
		}
	}
	return plan, nil
}

func freshScan(tx *sql.Tx, space, host string, revision, now int64) (*scanView, error) {
	var active bool
	if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM devices d LEFT JOIN scan_requests s ON s.space=d.workspace AND s.host=d.host
 WHERE d.workspace=? AND d.host=? AND d.credential IS NOT NULL AND coalesce(s.awaiting,0)=0
 AND (s.requested_ns IS NULL OR s.requested_ns/1000000000<=? OR s.completed>0))`, space, host, now-rescanTTL).Scan(&active); err != nil {
		return nil, err
	}
	if !active {
		return nil, conflict
	}
	s, err := loadScan(tx, space, host, 0)
	if err != nil {
		return nil, err
	}
	if s.Revision != revision || now-s.Received > 900 || now-s.Graph.CollectedAt.Unix() > 900 {
		return nil, conflict
	}
	return s, nil
}

// The preview is a server-owned plan. Clients can only confirm its opaque ID.
func (o *overview) catalogAction(tx *sql.Tx, op string, in input, now int64) error {
	var generation int64
	if err := tx.QueryRow("SELECT generation FROM spaces WHERE id=?", o.Space).Scan(&generation); err != nil {
		return err
	}
	if op == "container-probes" {
		if generation != in.Generation {
			return conflict
		}
		if in.Operation != "" {
			return o.transferProbe(tx, in, now)
		}
		return o.configurePorts(tx, in, now)
	}
	if op == "job-cadence" {
		if in.Generation != generation {
			return conflict
		}
		return o.changeCadence(tx, in, now)
	}
	if op == "job-create" {
		if in.Generation != generation {
			return conflict
		}
		return o.createJob(tx, in, now)
	}
	if op == "share" || op == "unshare" {
		if generation != in.Generation {
			return conflict
		}
		if err := editMembership(tx, o.Space, op, in); err != nil {
			return err
		}
		if op == "share" {
			if err := validateStage(tx, o.Space, in.Name, in.Name, ""); err != nil {
				return err
			}
		}
		if err := refreshChecks(tx, o.Space); err != nil {
			return err
		}
		return o.changed(tx, op, in.Name+" "+in.Target, now)
	}
	if op == "link" || op == "unlink" || op == "dismiss-dependency" {
		if generation != in.Generation {
			return conflict
		}
		if op == "link" {
			if err := validateStage(tx, o.Space, in.Name, in.Name, in.Operation); err != nil {
				return err
			}
		}
		if err := editDependency(tx, o.Space, op, in); err != nil {
			return err
		}
		return o.changed(tx, op, in.Source+" → "+in.Target, now)
	}
	if op == "environment-pair" || op == "environment-unpair" {
		if in.Generation != generation {
			return conflict
		}
		return o.environment(tx, op, in, now)
	}
	if op == "merge-preview" || op == "project-merge" {
		if in.Generation != generation {
			return conflict
		}
		plan, err := previewMerge(tx, o.Space, o.User, in)
		if err != nil {
			return err
		}
		if op == "merge-preview" {
			o.Merge = plan
			return nil
		}
		if in.Digest != plan.Digest {
			return conflict
		}
	}
	if op == "project-release-hosts" {
		if o.Role != "owner" || in.Generation != generation {
			return conflict
		}
		if err := releaseHosts(tx, o.Space, in.Name, in.Title, now); err != nil {
			return err
		}
		return o.changed(tx, op, in.Title, now)
	}
	if op == "project-rename" || op == "project-merge" {
		if generation != in.Generation {
			return conflict
		}
		if err := editProject(tx, o.Space, op, in.Name, in.Title); err != nil {
			return err
		}
		if op == "project-merge" {
			if err := archiveProject(tx, o.Space, in.Name, in.Title, now); err != nil {
				return err
			}
			if err := refreshChecks(tx, o.Space); err != nil {
				return err
			}
		}
		return o.changed(tx, op, in.Title, now)
	}
	if op == "project-create" {
		if generation != in.Generation {
			return conflict
		}
		return o.createProject(tx, in.Title, now)
	}
	web := strings.HasPrefix(op, "web-")
	if web {
		if in.Host != "" || in.Revision != 0 {
			return badBody
		}
	} else if !discovery.ValidIdentifier(in.Host) || in.Revision <= 0 {
		return badBody
	}
	if op == "preview" || op == "web-preview" {
		if web {
			if generation != in.Generation {
				return conflict
			}
			if err := o.webPlan(tx, in, now); err != nil {
				return err
			}
		} else {
			if err := importCurrent(tx, o.Space, in.Host, in.Generation, generation); err != nil {
				return err
			}
			scan, err := freshScan(tx, o.Space, in.Host, in.Revision, now)
			if err != nil {
				return err
			}
			known := make(map[string]bool)
			independent := make(map[string]bool)
			err = scanRows(tx, `SELECT r.key,NOT EXISTS(SELECT 1 FROM project_resources m WHERE m.space=r.space AND m.resource=r.key)
AND NOT EXISTS(SELECT 1 FROM resource_lifecycle l WHERE l.space=r.space AND l.resource=r.key)
FROM resources r WHERE r.space=? AND r.host=?`, func(r *sql.Rows) error {
				var key string
				var free bool
				if err := r.Scan(&key, &free); err != nil {
					return err
				}
				known[key] = true
				independent[key] = free
				return nil
			}, o.Space, in.Host)
			if err != nil {
				return err
			}
			o.Plan, err = prepare(scan, known, independent, in.Choices, now)
			if err != nil {
				return err
			}
			if err = sharePublic(tx, o.Space, scan, o.Plan); err != nil {
				return err
			}
			if err = o.checkReactivation(tx, scan, now); err != nil {
				return err
			}
		}
		levels, err := loadLevels(tx, o.Space)
		if err != nil {
			return err
		}
		for _, row := range o.Plan.Rows {
			key := row.Key
			if row.Shared != "" {
				key = row.Shared
			}
			pol := levels.resolve(key, row.Projects)
			for i, r := range row.Checks {
				row.Checks[i].Seconds = pol.seconds(r.Kind)
			}
		}
		body, err := json.Marshal(o.Plan)
		if err != nil {
			return err
		}
		if _, err = tx.Exec("DELETE FROM imports WHERE space=? AND confirmed IS NULL AND expires<=?", o.Space, now); err != nil {
			return err
		}
		_, err = tx.Exec(`INSERT INTO imports(space,id,actor,host,revision,generation,expires,plan) VALUES(?,?,?,?,NULLIF(?,0),?,?,?)`, o.Space, o.Plan.ID, o.User, in.Host, in.Revision, generation, o.Plan.Expires, body)
		return err
	}
	var body []byte
	var base int64
	var done bool
	err := tx.QueryRow(`SELECT generation,confirmed IS NOT NULL,plan FROM imports
 WHERE space=? AND id=? AND actor=? AND host=? AND coalesce(revision,0)=? AND (confirmed IS NOT NULL OR expires>?)`, o.Space, in.PreviewID, o.User, in.Host, in.Revision, now).Scan(&base, &done, &body)
	if errors.Is(err, sql.ErrNoRows) {
		return conflict
	}
	if err != nil {
		return err
	}
	if op == "web-cancel" || op == "cancel-preview" {
		if done {
			return conflict
		}
		_, err = tx.Exec("DELETE FROM imports WHERE space=? AND id=?", o.Space, in.PreviewID)
		return err
	}
	if err = json.Unmarshal(body, &o.Plan); err != nil {
		return err
	}
	if done {
		o.Plan.Confirmed, o.Plan.replayed = true, true
		return nil
	}
	if now >= o.Plan.Expires {
		return conflict
	}
	var scan *scanView
	if web {
		if generation != base || len(o.Plan.Web) == 0 {
			return conflict
		}
		scan = &scanView{}
		scan.Graph.Candidates = o.Plan.Web
		for _, r := range o.Plan.Rows {
			if r.Reactivate && o.Role != "owner" {
				var status string
				if err = tx.QueryRow("SELECT status FROM resource_lifecycle WHERE space=? AND resource=?", o.Space, r.Key).Scan(&status); err != nil {
					return err
				}
				if status == "removed" {
					return invalid
				}
			}
		}
	} else {
		if generation != base && slices.ContainsFunc(o.Plan.Rows, func(r importRow) bool { return r.Shared != "" }) {
			return conflict
		}
		if err = importCurrent(tx, o.Space, in.Host, base, generation); err != nil {
			return err
		}
		scan, err = freshScan(tx, o.Space, in.Host, in.Revision, now)
		if err != nil {
			return err
		}
		if err = o.checkReactivation(tx, scan, now); err != nil {
			return err
		}
	}
	if err = applyPlan(tx, o.Space, scan, o.Plan, now); err != nil {
		return err
	}
	if web {
		for i, n := range o.Plan.Web {
			if spec := o.Plan.WebCheck; spec != nil {
				key := n.Key
				if shared := o.Plan.Rows[i].Shared; shared != "" {
					key = shared
				}
				if n.Kind == "site" && spec.Status != 0 && !o.Plan.Rows[i].Reused {
					if _, err = tx.Exec("INSERT INTO http_assertions VALUES(?,?,?,?)", o.Space, key, spec.Status, ""); err != nil {
						return err
					}
				}
				if n.Kind == "domain" && spec.Record != "" || n.Kind == "certificate" && spec.Port != 0 || n.Kind == "site" && spec.Method != "" {
					if err = updatePublic(tx, o.Space, key, func(meta *publicDetails) { meta.Options = spec.Options }); err != nil {
						return err
					}
					if o.Plan.Rows[i].Reused && n.Kind == "domain" {
						if _, err = tx.Exec("UPDATE checks SET since=? WHERE space=? AND resource=?", now+1, o.Space, key); err != nil {
							return err
						}
					}
				}
			}
			if n.Kind == "site" {
				in.Host = o.Plan.Scheme + "://" + n.Name
				if o.Plan.Rows[i].Shared != "" {
					continue
				}
				if _, err = tx.Exec("INSERT INTO protocols VALUES(?,?,?) ON CONFLICT(space,resource) DO UPDATE SET scheme=excluded.scheme", o.Space, n.Key, o.Plan.Scheme); err != nil {
					return err
				}
			}
		}
	}
	if _, err = tx.Exec("UPDATE imports SET confirmed=?,applied=? WHERE space=? AND id=?", now, generation+1, o.Space, o.Plan.ID); err != nil {
		return err
	}
	for _, row := range o.Plan.Rows {
		if row.Reactivate {
			if err = audit(tx, now, o.User, o.Space, "resource-reactivate", row.Key); err != nil {
				return err
			}
		}
	}
	o.Plan.Confirmed = true
	return o.changed(tx, op, in.Host, now)
}

func (o *overview) changed(tx *sql.Tx, op, target string, now int64) error {
	if _, err := tx.Exec("UPDATE spaces SET generation=generation+1 WHERE id=?", o.Space); err != nil {
		return err
	}
	if op == "share" || op == "unshare" || op == "hosted-bind" || op == "job-create" || op == "web-confirm" || op == "resource-archive" || op == "confirm" || op == "project-merge" || op == "project-rename" || op == "link" || op == "unlink" {
		if err := captureVersions(tx, o.Space, op, now); err != nil {
			return err
		}
	}
	return audit(tx, now, o.User, o.Space, op, target)
}

// Dissolve only a confirmed host-only grouping. Never discard policies or checks.
func releaseHosts(tx *sql.Tx, space, id, title string, now int64) error {
	var count, hosts int
	err := tx.QueryRow(`SELECT count(*),coalesce(sum(CASE WHEN json_extract(CAST(r.node AS TEXT),'$.kind')='host' THEN 1 ELSE 0 END),0)
 FROM projects p JOIN project_resources m ON p.space=m.space AND p.id=m.project
 JOIN resources r ON r.space=m.space AND r.key=m.resource
 WHERE p.space=? AND p.id=? AND p.title=?
 AND NOT EXISTS(SELECT 1 FROM project_environments g WHERE g.space=p.space AND p.id IN (g.production,g.testing))
 AND NOT EXISTS(SELECT 1 FROM scoped_policies s WHERE s.space=p.space AND s.scope='project' AND s.target=p.id)`, space, id, title).Scan(&count, &hosts)
	if err != nil {
		return err
	}
	if count == 0 || count != hosts {
		return conflict
	}
	if _, err = tx.Exec("UPDATE topology_versions SET until=? WHERE space=? AND owner=? AND until IS NULL", now, space, id); err != nil {
		return err
	}
	if _, err = tx.Exec("DELETE FROM project_resources WHERE space=? AND project=?", space, id); err != nil {
		return err
	}
	_, err = tx.Exec("DELETE FROM projects WHERE space=? AND id=?", space, id)
	return err
}

func editProject(tx *sql.Tx, space, op, id, title string) error {
	if !businessTitle(title) {
		return badBody
	}
	var source string
	err := tx.QueryRow("SELECT title FROM projects WHERE space=? AND id=?", space, id).Scan(&source)
	if errors.Is(err, sql.ErrNoRows) || source == title {
		return conflict
	}
	if err != nil {
		return err
	}
	var target string
	err = tx.QueryRow("SELECT id FROM projects WHERE space=? AND title=?", space, title).Scan(&target)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if op == "project-rename" {
		if target != "" {
			return conflict
		}
		_, err = tx.Exec("UPDATE projects SET title=? WHERE space=? AND id=?", title, space, id)
		return err
	}
	if target == "" {
		return conflict
	}
	if _, err = tx.Exec("UPDATE hosted_apps SET project=? WHERE space=? AND project=?", target, space, id); err != nil {
		return err
	}
	if _, err = tx.Exec(`INSERT INTO project_resources SELECT space,?,resource FROM project_resources WHERE space=? AND project=? ON CONFLICT DO NOTHING`, target, space, id); err != nil {
		return err
	}
	if _, err = tx.Exec("DELETE FROM project_resources WHERE space=? AND project=?", space, id); err != nil {
		return err
	}
	_, err = tx.Exec("DELETE FROM projects WHERE space=? AND id=?", space, id)
	return err
}

func applyPlan(tx *sql.Tx, space string, s *scanView, p *importPlan, now int64) error {
	nodes := map[string]discovery.Candidate{}
	for _, n := range s.Graph.Candidates {
		nodes[n.Key] = n
	}
	// Bind a set per statement instead of making several round trips per
	// resource. Both stores consume the same validated, server-owned plan.
	type membership struct{ Key, Title string }
	type schedule struct {
		Key, Kind string
		Seconds   int
	}
	var selected, ignored, paused, reactivated []string
	var resources []storedNode
	saved := map[string][]agent.Endpoint{}
	details := map[string]*publicDetails{}
	if err := scanRows(tx, `SELECT r.node FROM resources r JOIN checks c ON r.key=c.resource AND r.space=c.space
 WHERE r.space=? AND r.host=? AND c.kind IN ('container','database','dns','tls','http')`, func(row *sql.Rows) error {
		var raw []byte
		var n storedNode
		if err := row.Scan(&raw); err != nil {
			return err
		}
		if err := json.Unmarshal(raw, &n); err != nil {
			return err
		}
		if n.Public != nil {
			details[n.Key] = n.Public
		}
		if len(n.Ports) > 0 {
			saved[n.Key] = n.Ports
		}
		return nil
	}, space, s.Graph.Host); err != nil {
		return err
	}
	var members []membership
	var projects []project
	var checks []schedule
	seen := map[string]bool{}
	aliases := map[string]string{}
	for _, r := range p.Rows {
		switch r.Mode {
		case "defer":
			continue
		case "ignore":
			if !r.Reused {
				ignored = append(ignored, r.Key)
			}
			continue
		case "record":
			paused = append(paused, r.Key)
		}
		if r.Reactivate {
			reactivated = append(reactivated, r.Key)
		}
		if r.Shared != "" {
			aliases[r.Key] = r.Shared
			r.Key = r.Shared
		} else {
			n := nodes[r.Key]
			n.Projects = nil
			if r.Mode != "monitor" {
				delete(saved, n.Key)
			}
			resources = append(resources, storedNode{Candidate: n, Ports: saved[n.Key], Public: details[n.Key]})
		}
		selected = append(selected, r.Key)
		for _, title := range r.Projects {
			if !seen[title] {
				seen[title] = true
				projects = append(projects, project{ID: secret()[:24], Title: title})
			}
			members = append(members, membership{r.Key, title})
		}
		for _, c := range r.Checks {
			checks = append(checks, schedule{r.Key, c.Kind, c.Seconds})
		}
	}
	// SQL receives one JSON array, never an interpolated key, name or document.
	batch := func(q string, rows any, params ...any) error {
		raw, err := json.Marshal(rows)
		if err != nil {
			return err
		}
		if string(raw) == "null" || string(raw) == "[]" {
			return nil
		}
		_, err = tx.Exec(q, append(params, string(raw))...)
		return err
	}
	if err := batch(`INSERT INTO ignored SELECT ?,value FROM json_each(?) WHERE true ON CONFLICT DO NOTHING`, ignored, space); err != nil {
		return err
	}
	if len(selected) == 0 {
		return nil
	}
	if s.Graph.Docker == "ok" && s.Graph.Proxy == "ok" {
		keys, err := json.Marshal(selected)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(`WITH selected AS (SELECT value FROM json_each(?))
 DELETE FROM dependencies WHERE space=? AND evidence NOT LIKE 'manual:%' AND source IN (SELECT value FROM selected) AND target IN (SELECT value FROM selected)`, string(keys), space); err != nil {
			return err
		}
	}
	if err := batch("DELETE FROM resource_lifecycle WHERE space=? AND resource IN (SELECT value FROM json_each(?))", reactivated, space); err != nil {
		return err
	}
	if err := batch("DELETE FROM checks WHERE space=? AND resource IN (SELECT value FROM json_each(?))", paused, space); err != nil {
		return err
	}
	if err := batch("UPDATE incidents SET ended=?,phase='disabled' WHERE space=? AND ended=0 AND resource IN (SELECT value FROM json_each(?))", paused, now, space); err != nil {
		return err
	}
	if err := batch(`INSERT INTO resources SELECT ?,json_extract(value,'$.key'),?,NULLIF(?,0),value FROM json_each(?) WHERE true
 ON CONFLICT(space,key) DO UPDATE SET revision=excluded.revision,node=excluded.node`, resources, space, s.Graph.Host, s.Revision); err != nil {
		return err
	}
	if err := batch("DELETE FROM ignored WHERE space=? AND key IN (SELECT value FROM json_each(?))", selected, space); err != nil {
		return err
	}
	if err := batch("DELETE FROM project_resources WHERE space=? AND resource IN (SELECT value FROM json_each(?))", selected, space); err != nil {
		return err
	}
	if err := batch(`INSERT INTO projects SELECT ?,json_extract(value,'$.id'),json_extract(value,'$.title')
 FROM json_each(?) WHERE true ON CONFLICT(space,title) DO NOTHING`, projects, space); err != nil {
		return err
	}
	if err := batch(`INSERT INTO project_resources SELECT p.space,p.id,json_extract(m.value,'$.Key')
 FROM (SELECT space,id,title FROM projects WHERE space=?) p JOIN json_each(?) m ON p.title=json_extract(m.value,'$.Title')`, members, space); err != nil {
		return err
	}
	// A reclassified container or database keeps its window and in-flight leases.
	if err := batch(`UPDATE checks AS c SET kind=x.kind,seconds=x.seconds FROM (
 SELECT ? AS workspace,json_extract(value,'$.Key') AS resource,json_extract(value,'$.Kind') AS kind,
 CAST(json_extract(value,'$.Seconds') AS BIGINT) AS seconds FROM json_each(?)) x
 WHERE c.space=x.workspace AND c.resource=x.resource AND (c.kind<>x.kind OR c.seconds<>x.seconds)`, checks, space); err != nil {
		return err
	}
	if err := batch(`INSERT INTO checks(space,resource,kind,seconds,since)
 SELECT ?,json_extract(value,'$.Key'),json_extract(value,'$.Kind'),CAST(json_extract(value,'$.Seconds') AS BIGINT),?
 FROM json_each(?) WHERE true ON CONFLICT(space,resource,kind) DO NOTHING`, checks, space, now); err != nil {
		return err
	}
	edges := slices.Clone(p.Edges)
	for i, e := range edges {
		if k := aliases[e.From]; k != "" {
			edges[i].From = k
		}
		if k := aliases[e.To]; k != "" {
			edges[i].To = k
		}
	}
	if err := batch(`INSERT INTO dependencies SELECT ?,json_extract(value,'$.from'),json_extract(value,'$.to'),json_extract(value,'$.evidence')
 FROM json_each(?) WHERE true ON CONFLICT DO NOTHING`, edges, space); err != nil {
		return err
	}
	// A manual relationship survives a new instance, but not loss of all shared memberships.
	_, err := tx.Exec(`DELETE FROM dependencies AS d WHERE d.space=? AND d.evidence LIKE 'manual:%'
 AND NOT EXISTS(SELECT 1 FROM project_resources a JOIN project_resources b ON a.space=b.space AND a.project=b.project
 WHERE a.space=d.space AND a.resource=d.source AND b.resource=d.target)`, space)
	return err
}
