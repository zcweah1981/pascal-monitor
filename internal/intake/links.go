package intake

import (
	"database/sql"
	"strings"
)

// A dependency describes the resources themselves, like a discovered route. Only
// projects containing both endpoints include it in their topology.
func editDependency(tx *sql.Tx, space, op string, in input) error {
	var valid bool
	err := tx.QueryRow(`SELECT EXISTS(
 SELECT 1 FROM project_resources a JOIN project_resources b ON b.space=a.space AND b.project=a.project
 JOIN active_resources src ON src.space=a.space AND src.key=a.resource
 JOIN active_resources dst ON dst.space=b.space AND dst.key=b.resource
 WHERE a.space=? AND a.project=? AND a.resource=? AND b.resource=? AND src.key<>dst.key AND (src.host<>dst.host OR src.host='' OR
 (json_extract(CAST(src.node AS TEXT),'$.kind') IN ('container','database','systemd')
 AND json_extract(CAST(dst.node AS TEXT),'$.kind') IN ('container','database','systemd')
 AND coalesce(json_extract(CAST(src.node AS TEXT),'$.evidence'),'')<>'proxy-routes'
 AND coalesce(json_extract(CAST(dst.node AS TEXT),'$.evidence'),'')<>'proxy-routes'))
 AND json_extract(CAST(src.node AS TEXT),'$.kind') IN ('site','container','database','platform','job','systemd')
 AND (json_extract(CAST(dst.node AS TEXT),'$.kind') IN ('container','database','site','platform','job','systemd')
 OR (? AND src.host='' AND json_extract(CAST(src.node AS TEXT),'$.kind')='site' AND dst.host<>''
 AND json_extract(CAST(dst.node AS TEXT),'$.kind')='host')))`, space, in.Name, in.Source, in.Target, op == "unlink" || in.Operation != "").Scan(&valid)
	if err != nil {
		return err
	}
	if !valid {
		return conflict
	}
	if op == "dismiss-dependency" {
		res, e := tx.Exec(`INSERT INTO dismissed_dependencies
 SELECT a.space,a.key,b.key FROM active_resources a JOIN active_resources b ON a.space=b.space
 WHERE a.space=? AND a.key=? AND b.key=? AND a.host='' AND b.host=''
 AND json_extract(CAST(a.node AS TEXT),'$.kind')='site' AND json_extract(CAST(b.node AS TEXT),'$.kind')='platform'
 AND NOT EXISTS(SELECT 1 FROM dependencies d WHERE d.space=a.space AND d.source=a.key AND d.target=b.key)
 ON CONFLICT DO NOTHING`, space, in.Source, in.Target)
		if e != nil {
			return e
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return conflict
		}
		return nil
	}
	var result sql.Result
	if op == "unlink" {
		result, err = tx.Exec(`DELETE FROM dependencies WHERE space=? AND source=? AND target=? AND evidence LIKE 'manual:%'`, space, in.Source, in.Target)
	} else {
		proof := "manual:cross-host"
		if in.Operation != "" {
			if !validProject(in.Operation) || strings.ToLower(in.Operation) != in.Operation {
				return badBody
			}
			proof = "manual:source:" + in.Operation
		}
		if err = compatibleEndpoints(tx, space, in); err != nil {
			return err
		}
		// Traverse all confirmed relationships, including earlier cross-host hops.
		result, err = tx.Exec(`WITH RECURSIVE reachable(k) AS (
    SELECT ? UNION SELECT target FROM dependencies JOIN reachable ON source=k WHERE space=?)
    INSERT INTO dependencies SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM reachable WHERE k=?) AND NOT EXISTS(SELECT 1 FROM dependencies WHERE space=? AND source=? AND target=?)
    ON CONFLICT DO NOTHING`, in.Target, space, space, in.Source, in.Target, proof, in.Source, space, in.Source, in.Target)
	}
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n != 1 {
		return conflict
	}
	if op == "unlink" {
		_, err = tx.Exec(`INSERT INTO dismissed_dependencies SELECT ?,?,? WHERE EXISTS(SELECT 1 FROM resources WHERE space=? AND key=? AND json_extract(CAST(node AS TEXT),'$.kind')='platform') ON CONFLICT DO NOTHING`, space, in.Source, in.Target, space, in.Target)
	} else {
		_, err = tx.Exec("DELETE FROM dismissed_dependencies WHERE space=? AND source=? AND target=?", space, in.Source, in.Target)
	}
	return err
}

// Check the full manual component so an unlabelled intermediary cannot bridge
// production to preview. Older clients may only connect the original host kinds.
func compatibleEndpoints(tx *sql.Tx, space string, in input) error {
	if in.Operation == "" {
		var allowed bool
		if e := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM resources a JOIN resources b ON a.space=b.space
 WHERE a.space=? AND a.key=? AND b.key=? AND a.host<>b.host
 AND json_extract(CAST(a.node AS TEXT),'$.kind') IN ('site','container','database')
 AND json_extract(CAST(b.node AS TEXT),'$.kind') IN ('container','database'))`, space, in.Source, in.Target).Scan(&allowed); e != nil {
			return e
		}
		if !allowed {
			return conflict
		}
	}
	var mismatch bool
	err := tx.QueryRow(`WITH RECURSIVE neighbors(src,dst,proof) AS (
 SELECT source,target,evidence FROM dependencies WHERE space=? AND evidence LIKE 'manual:%'
 UNION ALL SELECT target,source,evidence FROM dependencies WHERE space=? AND evidence LIKE 'manual:%'
 ), connected(k) AS (
 SELECT CAST(? AS TEXT) UNION SELECT CAST(? AS TEXT) UNION SELECT dst FROM neighbors JOIN connected ON src=k)
 SELECT EXISTS(SELECT 1 FROM connected JOIN resources r ON r.key=k AND r.space=?
 LEFT JOIN neighbors n ON n.src=k WHERE
 (coalesce(json_extract(CAST(r.node AS TEXT),'$.environment'),'')<>'' AND json_extract(CAST(r.node AS TEXT),'$.environment')<>?)
 OR (proof LIKE 'manual:source:%' AND proof<>?))`, space, space, in.Source, in.Target, space, in.Operation, "manual:source:"+in.Operation).Scan(&mismatch)
	if err == nil && mismatch {
		return conflict
	}
	return err
}

func editMembership(tx *sql.Tx, space, op string, in input) error {
	var res sql.Result
	var err error
	if op == "share" {
		res, err = tx.Exec(`INSERT INTO project_resources SELECT p.space,p.id,r.key FROM projects p JOIN active_resources r ON p.space=r.space
 WHERE p.space=? AND p.id=? AND r.key=? AND json_extract(CAST(r.node AS TEXT),'$.kind')<>'host' ON CONFLICT DO NOTHING`, space, in.Name, in.Target)
	} else {
		// Keep the owning platform binding and at least one membership. Require
		// removing visible manual dependencies explicitly before detaching.
		res, err = tx.Exec(`DELETE FROM project_resources AS m WHERE space=? AND project=? AND resource=?
 AND EXISTS(SELECT 1 FROM active_resources r WHERE r.space=m.space AND r.key=m.resource AND json_extract(CAST(r.node AS TEXT),'$.kind')<>'host')
 AND EXISTS(SELECT 1 FROM project_resources a WHERE a.space=m.space AND a.resource=m.resource AND a.project<>m.project)
 AND NOT EXISTS(SELECT 1 FROM hosted_apps h WHERE h.space=m.space AND h.project=m.project AND '@web/platform/'||h.id=m.resource)
 AND NOT EXISTS(SELECT 1 FROM dependencies d JOIN project_resources b ON b.space=d.space AND b.project=m.project
 WHERE d.space=m.space AND d.evidence LIKE 'manual:%' AND ((d.source=m.resource AND d.target=b.resource) OR (d.target=m.resource AND d.source=b.resource))
 AND NOT EXISTS(SELECT 1 FROM project_resources x JOIN project_resources y ON x.space=y.space AND x.project=y.project WHERE x.space=m.space AND x.project<>m.project AND x.resource=d.source AND y.resource=d.target))`, space, in.Name, in.Target)
	}
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return conflict
	}
	return nil
}
