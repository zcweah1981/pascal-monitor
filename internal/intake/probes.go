package intake

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
	"github.com/zcweah1981/pascal-monitor/internal/webprobe"
)

type probe struct {
	space, key, kind, scheme, domain string
	since                            int64
}

func webPoint(q webprobe.Target, r webprobe.Result, at int64) point {
	state, text := r.Describe(q)
	return point{At: at, State: state, Text: text, Code: r.Code, MS: r.MS, Days: r.Days}
}

func (db *Store) runProbes(ctx context.Context) error {
	now := db.now().Unix()
	rows, e := db.Query(`SELECT c.space,c.resource,c.kind,coalesce(p.scheme,'https'),r.node,c.since
 FROM checks c JOIN resources r ON r.space=c.space AND r.key=c.resource LEFT JOIN protocols p ON p.space=c.space AND p.resource=c.resource
 WHERE c.kind IN ('http','tls','dns') AND c.since<=? AND NOT EXISTS(SELECT 1 FROM samples s WHERE s.space=c.space AND s.resource=c.resource AND s.received>=c.since AND s.at>?-c.seconds)
 ORDER BY coalesce((SELECT max(at) FROM samples s WHERE s.space=c.space AND s.resource=c.resource),0) LIMIT 16`, now, now)
	if e != nil {
		return e
	}
	defer rows.Close()
	var jobs []probe
	for rows.Next() {
		var q probe
		var raw []byte
		var n discovery.Candidate
		if e = rows.Scan(&q.space, &q.key, &q.kind, &q.scheme, &raw, &q.since); e != nil {
			return e
		}
		if e = json.Unmarshal(raw, &n); e != nil {
			return e
		}
		q.domain = n.Name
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
			p := webPoint(target, webprobe.MeasurePath(ctx, target, "/"+path), at)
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
			db.backupError.Store(db.daily(ctx) != nil)
			select {
			case <-ctx.Done():
				return
			case <-time.After(15 * time.Minute):
			}
		}
	}()
	for _, work := range []func(){
		func() {
			if db.checkOffline(db.now().Unix()) == nil {
				db.checked.Store(db.now().Unix())
			}
		},
		func() { db.runProbes(ctx) },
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
