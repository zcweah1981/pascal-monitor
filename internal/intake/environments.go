package intake

import (
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"slices"
	"strings"
)

// The two scopes retain their own check policies, incidents, hosted bindings and timelines.
const environmentSchema = `CREATE TABLE project_environments(
 space TEXT NOT NULL, production TEXT NOT NULL, testing TEXT NOT NULL,
 PRIMARY KEY(space,production), UNIQUE(space,testing), CHECK(production<>testing),
 FOREIGN KEY(space,production) REFERENCES projects(space,id),
 FOREIGN KEY(space,testing) REFERENCES projects(space,id));
CREATE TABLE dismissed_dependencies(
 space TEXT NOT NULL, source TEXT NOT NULL, target TEXT NOT NULL,
 PRIMARY KEY(space,source,target),
 FOREIGN KEY(space,source) REFERENCES resources(space,key) ON DELETE CASCADE,
 FOREIGN KEY(space,target) REFERENCES resources(space,key) ON DELETE CASCADE);`

func (o *overview) environment(tx *sql.Tx, op string, in input, now int64) error {
	if o.Role != "owner" || in.Name == "" {
		return invalid
	}
	var res sql.Result
	var err error
	if op == "environment-unpair" {
		res, err = tx.Exec("DELETE FROM project_environments WHERE space=? AND production=? AND testing=?", o.Space, in.Name, in.Target)
	} else {
		if in.Target == "" {
			if !businessTitle(in.Title) {
				return badBody
			}
			in.Target = secret()[:24]
			res, err = tx.Exec("INSERT INTO projects VALUES(?,?,?) ON CONFLICT DO NOTHING", o.Space, in.Target, in.Title)
			if err != nil {
				return err
			}
			if n, _ := res.RowsAffected(); n != 1 {
				return conflict
			}
		}
		res, err = tx.Exec(`INSERT INTO project_environments
 SELECT p.space,p.id,t.id FROM projects p JOIN projects t ON p.space=t.space
 WHERE p.space=? AND p.id=? AND t.id=? AND p.id<>t.id
 AND NOT EXISTS(SELECT 1 FROM project_environments g WHERE g.space=p.space
 AND (g.production IN (p.id,t.id) OR g.testing IN (p.id,t.id))) ON CONFLICT DO NOTHING`, o.Space, in.Name, in.Target)
	}
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return conflict
	}
	if op == "environment-pair" {
		if err = validateStage(tx, o.Space, in.Name, in.Name, ""); err != nil {
			return err
		}
		if err = validateStage(tx, o.Space, in.Target, in.Target, ""); err != nil {
			return err
		}
	}
	return o.changed(tx, op, in.Name+" / "+in.Target, now)
}

// Validate known stage labels on hosted nodes and confirmed internal links.
// Shared infrastructure without an explicit stage stays eligible for both.
func validateStage(tx *sql.Tx, space, scope, members, operation string) error {
	var testing bool
	err := tx.QueryRow("SELECT testing=? FROM project_environments WHERE space=? AND ? IN (production,testing)", scope, space, scope).Scan(&testing)
	if err == sql.ErrNoRows {
		return nil
	}
	if err != nil {
		return err
	}
	mismatched := func(env string) bool {
		switch strings.ToLower(env) {
		case "production", "prod":
			return testing
		case "test", "testing", "stage", "staging", "preview", "development", "dev":
			return !testing
		}
		return false
	}
	if mismatched(operation) {
		return conflict
	}
	return scanRows(tx, `WITH members AS (SELECT resource FROM project_resources WHERE space=? AND project=?)
 SELECT DISTINCT json_extract(CAST(node AS TEXT),'$.environment') FROM resources
 WHERE space=? AND key IN (SELECT resource FROM members) AND json_extract(CAST(node AS TEXT),'$.environment') IS NOT NULL
 UNION SELECT substr(evidence,15) FROM dependencies WHERE space=? AND evidence LIKE 'manual:source:%'
 AND source IN (SELECT resource FROM members) AND target IN (SELECT resource FROM members)`, func(r *sql.Rows) error {
		var env string
		if err := r.Scan(&env); err != nil {
			return err
		}
		if mismatched(env) {
			return conflict
		}
		return nil
	}, space, members, space, space)
}

type mergePreview struct {
	Hosts                                             []string
	Resources, Shared, Checks, Dependencies, Archived int
	Digest                                            string
}

func previewMerge(tx *sql.Tx, space, actor string, in input) (*mergePreview, error) {
	var target string
	err := tx.QueryRow(`SELECT dst.id FROM projects src JOIN projects dst ON src.space=dst.space
 WHERE src.space=? AND src.id=? AND dst.title=? AND src.id<>dst.id
 AND NOT EXISTS(SELECT 1 FROM project_environments g WHERE g.space=src.space AND src.id IN (g.production,g.testing))
 AND NOT EXISTS(SELECT 1 FROM scoped_policies s WHERE s.space=src.space AND s.scope='project' AND s.target=src.id)`, space, in.Name, in.Title).Scan(&target)
	if err == sql.ErrNoRows {
		return nil, conflict
	}
	if err != nil {
		return nil, err
	}
	if err = validateStage(tx, space, target, in.Name, ""); err != nil {
		return nil, err
	}
	plan := &mergePreview{Hosts: []string{}}
	hosts := map[string]bool{}
	err = tx.QueryRow(`WITH members AS (
 SELECT resource,count(*) AS n FROM project_resources WHERE space=? AND project IN (?,?) GROUP BY resource)
 SELECT count(*),count(*) FILTER(WHERE n>1),
 (SELECT count(*) FROM checks WHERE space=? AND resource IN (SELECT resource FROM members)),
 (SELECT count(*) FROM dependencies WHERE space=? AND source IN (SELECT resource FROM members) AND target IN (SELECT resource FROM members)),
 (SELECT count(*) FROM resource_lifecycle WHERE space=? AND resource IN (SELECT resource FROM members))
 FROM members`, space, in.Name, target, space, space, space).Scan(&plan.Resources, &plan.Shared, &plan.Checks, &plan.Dependencies, &plan.Archived)
	if err != nil {
		return nil, err
	}
	err = scanRows(tx, `SELECT DISTINCT r.host FROM project_resources m JOIN resources r ON r.space=m.space AND r.key=m.resource
 WHERE m.space=? AND m.project IN (?,?) AND r.host<>''`, func(row *sql.Rows) error {
		var h string
		if e := row.Scan(&h); e != nil {
			return e
		}
		hosts[h] = true
		return nil
	}, space, in.Name, target)
	if err != nil {
		return nil, err
	}
	for h := range hosts {
		plan.Hosts = append(plan.Hosts, h)
	}
	slices.Sort(plan.Hosts)
	data, err := json.Marshal([]any{space, actor, in.Generation, in.Name, target, in.Title, plan})
	if err != nil {
		return nil, err
	}
	plan.Digest = hex.EncodeToString(digest(string(data)))
	return plan, nil
}

// Keep environment attribution on both the opening and recovery delivery.
func environmentNotice(tx *sql.Tx, space, key, header, msg string, now int64, cluster string) error {
	var names []string
	err := scanRows(tx, `SELECT p.title,CASE WHEN r.project=g.production THEN '生产' ELSE '测试' END
 FROM project_resources r JOIN project_environments g ON g.space=r.space AND r.project IN (g.production,g.testing)
 JOIN projects p ON p.space=g.space AND p.id=g.production
 WHERE r.space=? AND r.resource=? ORDER BY p.title,r.project`, func(row *sql.Rows) error {
		var name, stage string
		if e := row.Scan(&name, &stage); e != nil {
			return e
		}
		if len(names) < 4 {
			names = append(names, name+" / "+stage)
		} else if len(names) == 4 {
			names = append(names, "…")
		}
		return nil
	}, space, key)
	if err != nil {
		return err
	}
	if len(names) > 0 {
		header += " · " + strings.Join(names, "、")
	}
	return enqueue(tx, space, header+" · "+key+" · "+msg, now, cluster)
}

func (c *catalog) readEnvironments(tx *sql.Tx, space string) error {
	if err := scanRows(tx, "SELECT source,target FROM dismissed_dependencies WHERE space=? ORDER BY source,target", func(row *sql.Rows) error {
		var pair [2]string
		if err := row.Scan(&pair[0], &pair[1]); err != nil {
			return err
		}
		c.Dismissed = append(c.Dismissed, pair)
		return nil
	}, space); err != nil {
		return err
	}
	index := make(map[string]*project, len(c.Projects))
	for i := range c.Projects {
		p := &c.Projects[i]
		index[p.ID] = p
	}
	return scanRows(tx, "SELECT production,testing FROM project_environments WHERE space=?", func(row *sql.Rows) error {
		var prod, test string
		if err := row.Scan(&prod, &test); err != nil {
			return err
		}
		if index[prod] == nil || index[test] == nil {
			return invalid
		}
		index[prod].Stage = "production"
		index[test].Parent, index[test].Stage = prod, "testing"
		return nil
	}, space)
}
