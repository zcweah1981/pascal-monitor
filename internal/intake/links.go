package intake

import "database/sql"

// A dependency describes the resources themselves, like a discovered route. Only
// projects containing both endpoints include it in their topology.
func editDependency(tx *sql.Tx, space, op string, in input) error {
	var valid bool
	err := tx.QueryRow(`SELECT EXISTS(
 SELECT 1 FROM project_resources a JOIN project_resources b ON b.space=a.space AND b.project=a.project
 JOIN active_resources src ON src.space=a.space AND src.key=a.resource
 JOIN active_resources dst ON dst.space=b.space AND dst.key=b.resource
 WHERE a.space=? AND a.project=? AND a.resource=? AND b.resource=? AND src.host<>dst.host
 AND json_extract(CAST(src.node AS TEXT),'$.kind') IN ('site','container','database')
 AND json_extract(CAST(dst.node AS TEXT),'$.kind') IN ('container','database'))`, space, in.Name, in.Source, in.Target).Scan(&valid)
	if err != nil {
		return err
	}
	if !valid {
		return conflict
	}
	var result sql.Result
	if op == "unlink" {
		result, err = tx.Exec(`DELETE FROM dependencies WHERE space=? AND source=? AND target=? AND evidence='manual:cross-host'`, space, in.Source, in.Target)
	} else {
		// Traverse all confirmed relationships, including earlier cross-host hops.
		result, err = tx.Exec(`WITH RECURSIVE reachable(k) AS (
    SELECT ? UNION SELECT target FROM dependencies JOIN reachable ON source=k WHERE space=?)
    INSERT INTO dependencies SELECT ?,?,?,'manual:cross-host' WHERE NOT EXISTS(SELECT 1 FROM reachable WHERE k=?)
    ON CONFLICT DO NOTHING`, in.Target, space, space, in.Source, in.Target, in.Source)
	}
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err == nil && n != 1 {
		return conflict
	}
	return err
}
