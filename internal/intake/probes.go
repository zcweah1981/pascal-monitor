package intake

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"
	"sync"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/webprobe"
)

type httpAssertion = webprobe.Assertion

const assertionSchema = `CREATE TABLE http_assertions(space TEXT NOT NULL,resource TEXT NOT NULL,status INTEGER NOT NULL,expected TEXT NOT NULL,
 PRIMARY KEY(space,resource),FOREIGN KEY(space,resource) REFERENCES resources(space,key));`

func saveAssertion(tx *sql.Tx, o *overview, in input, now int64) error {
	a := in.Assertion
	if a == nil || !a.Valid() {
		return badBody
	}
	r, e := tx.Exec("UPDATE spaces SET generation=generation+1 WHERE id=? AND generation=?", o.Space, in.Generation)
	if e != nil {
		return e
	}
	if n, _ := r.RowsAffected(); n != 1 {
		return conflict
	}
	r, e = tx.Exec("UPDATE checks SET since=? WHERE space=? AND resource=? AND kind='http'", now+1, o.Space, in.Target)
	if e != nil {
		return e
	}
	if n, _ := r.RowsAffected(); n != 1 {
		return conflict
	}
	if a.Contains != "" {
		var raw []byte
		var node storedNode
		if tx.QueryRow("SELECT node FROM resources WHERE space=? AND key=?", o.Space, in.Target).Scan(&raw) != nil {
			return conflict
		}
		if json.Unmarshal(raw, &node) != nil || node.Public != nil && node.Public.Options.Method == "HEAD" {
			return badBody
		}
	}
	if *a == (httpAssertion{}) {
		_, e = tx.Exec("DELETE FROM http_assertions WHERE space=? AND resource=?", o.Space, in.Target)
	} else {
		_, e = tx.Exec("INSERT INTO http_assertions VALUES(?,?,?,?) ON CONFLICT(space,resource) DO UPDATE SET status=excluded.status,expected=excluded.expected", o.Space, in.Target, a.Status, a.Contains)
	}
	if e != nil {
		return e
	}
	return audit(tx, now, o.User, o.Space, "assertion", in.Target)
}

type probe struct {
	options                          webprobe.Options
	rule                             httpAssertion
	space, key, kind, scheme, domain string
	since                            int64
}

func webPoint(q webprobe.Target, r webprobe.Result, at int64) point {
	state, text := r.Describe(q)
	return point{RecordMismatch: r.Outcome == "mismatch" || r.Outcome == "absent", Answers: r.Answers, Extra: r.Extra, Certificate: r.Certificate, ResponseVia: r.ResponseVia, At: at, State: state, Text: text, Code: r.Code, MS: r.MS, Days: r.Days, TLSExpires: r.TLSExpires}
}

// Keep the correlated lookup on (space, resource, at). SQLite otherwise
// scans the workspace retention index for every check on every tick.
const dueProbeSQL = `SELECT c.space,c.resource,c.kind,coalesce(p.scheme,'https'),r.node,c.since,coalesce(a.status,0),coalesce(a.expected,'')
 FROM checks c JOIN resources r ON r.space=c.space AND r.key=c.resource LEFT JOIN protocols p ON p.space=c.space AND p.resource=c.resource
 LEFT JOIN http_assertions a ON a.space=c.space AND a.resource=c.resource
 WHERE c.kind IN ('http','tls','dns') AND c.since<=? AND NOT EXISTS(SELECT 1 FROM samples s WHERE s.space=c.space AND s.resource=c.resource AND s.received+0>=c.since AND s.at>?-c.seconds)
 ORDER BY coalesce((SELECT max(at) FROM samples s WHERE s.space=c.space AND s.resource=c.resource),0) LIMIT 16`

// Only a known, monitored endpoint in a shared project can match. Neither
// the nonce nor a digest from an untrusted server enters sample history.
func callEvidence(tx *sql.Tx, q probe, r webprobe.Result) map[string]int {
	const prefix = "@web/site/https/"
	if !r.HasCalls() || !strings.HasPrefix(q.key, prefix) {
		return nil
	}
	rows, err := tx.Query(`SELECT DISTINCT b.resource FROM project_resources a
 JOIN project_resources b ON b.space=a.space AND b.project=a.project
 JOIN checks c ON c.space=b.space AND c.resource=b.resource
 WHERE a.space=? AND a.resource=? AND c.kind='http' AND b.resource LIKE '@web/site/https/%' AND a.resource<>b.resource`, q.space, q.key)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var calls map[string]int
	for rows.Next() {
		var key string
		if rows.Scan(&key) != nil {
			return nil
		}
		target := strings.TrimPrefix(key, prefix)
		if code := r.CallStatus(q.domain, target); code != 0 {
			if calls == nil {
				calls = map[string]int{}
			}
			calls[key] = code
		}
	}
	if rows.Err() != nil {
		return nil
	}
	return calls
}

// Resolve the transient header locally. Only an existing platform key can enter history.
func gatewayKey(tx *sql.Tx, q probe, ref string, at int64) string {
	if ref == "" || !strings.HasPrefix(q.key, "@web/site/https/") {
		return ""
	}
	key := ""
	err := scanRows(tx, `SELECT h.id,h.snapshot FROM hosted_apps h JOIN project_resources r
 ON h.space=r.space AND h.project=r.project WHERE h.space=? AND r.resource=?
 AND h.provider='supabase_public' AND h.issue='' AND h.checked BETWEEN ? AND ?`, func(row *sql.Rows) error {
		var id string
		var raw []byte
		var snap struct{ ID string }
		if err := row.Scan(&id, &raw); err != nil {
			return err
		}
		if err := json.Unmarshal(raw, &snap); err != nil {
			return err
		}
		if snap.ID == ref {
			if key != "" {
				return badBody
			}
			key = "@web/platform/" + id
		}
		return nil
	}, q.space, q.key, at-600, at)
	if err != nil {
		return ""
	}
	return key
}

func (db *Store) runProbes(ctx context.Context) error {
	now := db.now().Unix()
	rows, e := db.Query(dueProbeSQL, now, now)
	if e != nil {
		return e
	}
	defer rows.Close()
	var jobs []probe
	for rows.Next() {
		var q probe
		var raw []byte
		var n storedNode
		if e = rows.Scan(&q.space, &q.key, &q.kind, &q.scheme, &raw, &q.since, &q.rule.Status, &q.rule.Contains); e != nil {
			return e
		}
		if e = json.Unmarshal(raw, &n); e != nil {
			return e
		}
		q.domain = n.Name
		if n.Public != nil {
			q.options = n.Public.Options
		}
		if q.kind == "tls" && q.options.Port != 0 {
			q.domain, _, _ = strings.Cut(q.domain, ":")
		}
		jobs = append(jobs, q)
	}
	if e = rows.Err(); e != nil {
		return e
	}
	var wg sync.WaitGroup
	defer wg.Wait()
	slots := make(chan struct{}, 4)
	for _, q := range jobs {
		if ctx.Err() != nil {
			break
		}
		slots <- struct{}{}
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer func() { <-slots }()
			domain, path, _ := strings.Cut(q.domain, "/")
			target := webprobe.Target{Kind: q.kind, Scheme: q.scheme, Domain: domain}
			at := db.now().Unix()
			result := webprobe.MeasureOptions(ctx, target, "/"+path, q.rule, q.options)
			p := webPoint(target, result, at)
			if ctx.Err() != nil {
				return
			}
			tx, e := db.Begin()
			if e != nil {
				return
			}
			defer tx.Rollback()
			var since int64
			if tx.QueryRow("SELECT since FROM checks WHERE space=? AND resource=? AND kind=?", q.space, q.key, q.kind).Scan(&since) != nil || since != q.since {
				return
			}
			p.Calls = callEvidence(tx, q, result)
			p.GatewayKey = gatewayKey(tx, q, result.GatewayRef, at)
			if db.record(tx, q.space, q.key, p, db.now().Unix()) == nil {
				tx.Commit()
			}
		}()
	}
	return nil
}

// Only the serving process runs monitors. Bootstrap and other CLI calls never probe.
func (db *Store) StartMonitoring(dir string) (func(), error) {
	if err := db.loadKey(dir); err != nil {
		return nil, err
	}
	if err := db.loadChannels(dir); err != nil {
		return nil, err
	}
	if _, err := db.Exec("UPDATE deliveries SET status='uncertain' WHERE status='sending'"); err != nil {
		return nil, err
	}
	// Keep SQLite retention off the listening path.
	if !db.postgres && db.lastPrune == 0 {
		db.lastPrune = db.now().Unix()
	}
	if e := db.checkOffline(db.now().Unix()); e != nil {
		return nil, e
	}
	db.checked.Store(db.now().Unix())
	ctx, cancel := context.WithCancel(context.Background())
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for ctx.Err() == nil {
			problem := backupProblem(db.daily(ctx))
			db.backupError.Store(problem)
			delay := 15 * time.Minute
			if problem != "" {
				delay = time.Hour
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(delay):
			}
		}
	}()
	var nextGapScan time.Time
	if !db.postgres {
		wg.Add(1)
		go func() {
			defer wg.Done()
			// Yield the connection between batches. A failed warmup resumes at the next sweep.
			_ = db.prepareHistory(ctx)
		}()
	}
	for _, work := range []func(){
		func() {
			if !db.now().Before(nextGapScan) {
				db.scanGaps(ctx)
				nextGapScan = db.now().Add(time.Minute)
			}
		},
		func() {
			if db.checkOfflineContext(ctx, db.now().Unix()) == nil && db.expireJobs() == nil {
				db.checked.Store(db.now().Unix())
			}
		},
		func() { db.runProbes(ctx) },
		func() { db.pollHosted(ctx) },
		func() { db.pollDiscovery(ctx) },
		func() { db.registerDomains(ctx) },
		func() { db.deliver(ctx) },
	} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for ctx.Err() == nil {
				work()
				select {
				case <-ctx.Done():
					return
				case <-time.After(5 * time.Second):
				}
			}
		}()
	}
	return func() { cancel(); wg.Wait() }, nil
}
