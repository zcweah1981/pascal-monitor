// pascal-observer reads local services with separate, per-check credentials.
// It has no Agent identity, maintenance permissions, or remote configuration.
package main

import (
	"bytes"
	"context"
	"crypto/tls"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/lib/pq"
	"github.com/redis/go-redis/v9"
	"github.com/zcweah1981/pascal-monitor/internal/business"
)

type target struct {
	Path                                             string
	Duration                                         bool
	Source, Token, Address, User, Password, Database string
	Plaintext                                        bool
	Key, Type                                        string
	DB                                               int
}

type config struct {
	Origin  string
	Seconds int
	Targets []target
}

func (c config) valid() bool {
	u, e := url.Parse(c.Origin)
	if e != nil || u.Hostname() == "" || u.User != nil || c.Origin != "https://"+u.Host || c.Seconds < 10 || c.Seconds > 1800 || len(c.Targets) == 0 || len(c.Targets) > 32 {
		return false
	}
	seen := map[string]bool{}
	for _, t := range c.Targets {
		host, port, e := net.SplitHostPort(t.Address)
		n, err := strconv.Atoi(port)
		_, bad := hex.DecodeString(t.Token)
		if e != nil || host == "" || err != nil || n < 1 || n > 65535 || bad != nil || len(t.Token) != 64 || seen[t.Token] || !business.Source(t.Source) {
			return false
		}
		if t.Path != "" && t.Source != "health_http" || t.Duration && t.Source != "pg_worker" {
			return false
		}
		seen[t.Token] = true
		switch t.Source {
		case "health_http", "health_tcp", "health_udp":
			if t.Source == "health_udp" && (host != "localhost" || t.Plaintext) {
				return false
			}
			if t.User != "" || t.Password != "" || t.Database != "" || t.Key != "" || t.Type != "" || t.DB != 0 || strings.ContainsAny(host, "@/?#%") {
				return false
			}
			if t.Source == "health_http" && t.Path != "/misc/ping" && !healthPath.MatchString(t.Path) {
				return false
			}
		case "queue":
			if t.Key == "" || len(t.Key) > 512 || t.Type != "list" && t.Type != "zset" && t.Type != "stream" {
				return false
			}
		case "pg_worker", "pg_sync", "pg_queue":
			if t.Key == "" || len(t.Key) > 64 {
				return false
			}
			fallthrough
		case "postgres", "worker_stats":
			if t.Database == "" || t.User == "" || t.User == "postgres" {
				return false
			}
		}
	}
	return true
}

func failure(e error) business.Sample {
	var pg *pq.Error
	if errors.As(e, &pg) && (pg.Code.Class() == "28" || pg.Code == "42501") || strings.HasPrefix(e.Error(), "NOPERM") || strings.HasPrefix(e.Error(), "NOAUTH") || strings.HasPrefix(e.Error(), "WRONGPASS") {
		return business.Sample{Failure: "permission"}
	}
	return business.Sample{Failure: "query"}
}
func (t target) pg(ctx context.Context) business.Sample {
	u := url.URL{Scheme: "postgres", Host: t.Address, User: url.UserPassword(t.User, t.Password), Path: "/" + t.Database}
	q := url.Values{"sslmode": {"verify-full"}, "connect_timeout": {"3"}, "statement_timeout": {"2000"}, "default_transaction_read_only": {"on"}, "application_name": {"pascal-observer"}}
	if t.Plaintext {
		q.Set("sslmode", "disable")
	}
	u.RawQuery = q.Encode()
	db, e := sql.Open("postgres", u.String())
	if e != nil {
		return failure(e)
	}
	defer db.Close()
	conn, e := db.Conn(ctx)
	if e != nil {
		return failure(e)
	}
	defer conn.Close()
	if strings.HasPrefix(t.Source, "pg_") {
		return t.report(ctx, conn)
	}
	if t.Source == "worker_stats" {
		var done, failed, waiting int64
		if e = conn.QueryRowContext(ctx, "SELECT succeeded, failed, pending FROM pascal_metrics.worker_summary").Scan(&done, &failed, &waiting); e != nil {
			return failure(e)
		}
		return business.Sample{Succeeded: &done, Failed: &failed, Depth: &waiting}
	}
	var one int
	var clients int64
	start := time.Now()
	e = conn.QueryRowContext(ctx, "SELECT 1, numbackends FROM pg_catalog.pg_stat_database WHERE datname=current_database()").Scan(&one, &clients)
	if e != nil {
		return failure(e)
	}
	if one != 1 {
		return business.Sample{Failure: "query"}
	}
	ms := time.Since(start).Milliseconds()
	return business.Sample{MS: &ms, Clients: &clients}
}

// Keys select an aggregate row, never a table name or an SQL fragment.
func (t target) report(ctx context.Context, conn *sql.Conn) business.Sample {
	var s business.Sample
	var statement string
	var fields []any
	switch t.Source {
	case "pg_worker":
		statement = "SELECT succeeded, failed, last_ok, last_bad FROM pascal_metrics.worker_results WHERE stream=$1 LIMIT 2"
		fields = []any{&s.Succeeded, &s.Failed, &s.LastOK, &s.LastBad}
		if t.Duration {
			statement = "SELECT succeeded, failed, last_ok, last_bad, worker_ms FROM pascal_metrics.worker_results WHERE stream=$1 LIMIT 2"
			fields = append(fields, &s.WorkerMS)
		}
	case "pg_queue":
		statement = "SELECT pending FROM pascal_metrics.queue_depth WHERE stream=$1 LIMIT 2"
		fields = []any{&s.Depth}
	case "pg_sync":
		statement = "SELECT age_seconds, failed FROM pascal_metrics.sync_status WHERE stream=$1 LIMIT 2"
		fields = []any{&s.Age, &s.Failed}
	default:
		return business.Sample{Failure: "query"}
	}
	rows, err := conn.QueryContext(ctx, statement, t.Key)
	if err != nil {
		return failure(err)
	}
	defer rows.Close()
	if !rows.Next() {
		if err = rows.Err(); err != nil {
			return failure(err)
		}
		return business.Sample{Failure: "missing"}
	}
	if rows.Scan(fields...) != nil || rows.Next() || rows.Err() != nil {
		return business.Sample{Failure: "query"}
	}
	return s
}

func (t target) cache(ctx context.Context) business.Sample {
	opt := &redis.Options{Addr: t.Address, Username: t.User, Password: t.Password, DB: t.DB, Protocol: 2, DisableIdentity: true, MaxRetries: -1, PoolSize: 1, DialTimeout: 3 * time.Second, ContextTimeoutEnabled: true}
	if !t.Plaintext {
		opt.TLSConfig = &tls.Config{MinVersion: tls.VersionTLS12}
	}
	c := redis.NewClient(opt)
	defer c.Close()
	if t.Source == "queue" {
		var cmd *redis.IntCmd
		switch t.Type {
		case "list":
			cmd = c.LLen(ctx, t.Key)
		case "zset":
			cmd = c.ZCard(ctx, t.Key)
		case "stream":
			cmd = c.XLen(ctx, t.Key)
		}
		depth, e := cmd.Result()
		if e != nil {
			return failure(e)
		}
		if depth == 0 {
			exists, e := c.Exists(ctx, t.Key).Result()
			if e != nil {
				return failure(e)
			}
			if exists == 0 {
				return business.Sample{Failure: "missing"}
			}
		}
		return business.Sample{Depth: &depth}
	}
	start := time.Now()
	if e := c.Ping(ctx).Err(); e != nil {
		return failure(e)
	}
	ms := time.Since(start).Milliseconds()
	s := business.Sample{MS: &ms}
	dst := map[string]**int64{"connected_clients": &s.Clients, "used_memory": &s.Used, "maxmemory": &s.Maximum, "keyspace_hits": &s.Hits, "keyspace_misses": &s.Misses, "evicted_keys": &s.Evicted}
	for _, section := range []string{"memory", "stats", "clients"} {
		info, e := c.Info(ctx, section).Result()
		if e != nil {
			return failure(e)
		}
		for _, line := range strings.Split(info, "\r\n") {
			k, v, _ := strings.Cut(line, ":")
			if out := dst[k]; out != nil {
				if n, e := strconv.ParseInt(v, 10, 64); e == nil {
					*out = &n
				}
			}
		}
	}
	return s
}

func (t target) measure() business.Sample {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	var s business.Sample
	if t.Source == "health_udp" {
		s = t.udpBinding()
	} else if t.Source == "health_http" || t.Source == "health_tcp" {
		s = t.probe(ctx)
	} else if t.Source == "postgres" || t.Source == "worker_stats" || strings.HasPrefix(t.Source, "pg_") {
		s = t.pg(ctx)
	} else {
		s = t.cache(ctx)
	}
	if state, _ := s.Result(t.Source, 1); state == "" {
		return business.Sample{Failure: "query"}
	}
	return s
}

// Retry only idempotent sample receipts, within the server freshness window.
// A lost response reuses exactly the same source, observation time and body.
func (t target) deliver(ctx context.Context, client *http.Client, origin string, raw []byte, backoff time.Duration) (ack, keep bool) {
	for {
		req, err := http.NewRequestWithContext(ctx, "POST", origin+"/api/pascal/v1/receipt", bytes.NewReader(raw))
		if err != nil {
			return false, false
		}
		req.Header.Set("Authorization", "Bearer "+t.Token)
		req.Header.Set("Content-Type", "application/json")
		res, err := client.Do(req)
		if err == nil {
			var reply struct{ OK bool }
			if res.StatusCode == 200 && json.NewDecoder(io.LimitReader(res.Body, 1024)).Decode(&reply) == nil && reply.OK {
				res.Body.Close()
				return true, true
			}
			res.Body.Close()
			switch res.StatusCode {
			case 401, 403:
				return false, false
			case 200, 408, 429, 500, 502, 503, 504:
			default:
				return false, true
			}
		}
		select {
		case <-ctx.Done():
			return false, true
		case <-time.After(backoff):
		}
		backoff = min(backoff*2, 5*time.Second)
	}
}

func (t target) run(c config, once bool) bool {
	client := http.Client{Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	interval := time.Duration(c.Seconds) * time.Second
	var q *spool
	dir := os.Getenv("PASCAL_SPOOL")
	for {
		start := time.Now()
		s := t.measure()
		if once {
			ok := s.Failure == "" && (s.Bound == nil || *s.Bound) && (s.Status == nil || *s.Status >= 200 && *s.Status < 300)
			fmt.Println(t.Source, ok)
			return ok
		}
		body := map[string]any{"event": "sample", "run": start.Unix(), "sample": s}
		if dir != "" {
			if q == nil {
				q, _ = t.openSpool(dir, c.Origin)
			}
			stats := business.Buffer{}
			if q == nil || q.push(business.Observation{Run: start.Unix(), Sample: s}) != nil {
				stats.Unavailable = true
				fmt.Fprintln(os.Stderr, "observer: local buffer unavailable")
			}
			if q != nil {
				stats.Pending = max(len(q.Pending)-1, 0)
				stats.Dropped = q.Dropped
			}
			body["buffer"] = stats
		}
		raw, _ := json.Marshal(body)
		ctx, cancel := context.WithDeadline(context.Background(), start.Add(min(50*time.Second, interval-time.Second)))
		ack, keep := t.deliver(ctx, &client, c.Origin, raw, time.Second)
		if ack && q != nil {
			keep = q.flush(ctx, t, &client, c.Origin, start.Unix())
		}
		cancel()
		if !keep {
			return false
		}
		time.Sleep(time.Until(start.Add(interval)))
	}
}

func main() {
	if len(os.Args) < 2 || len(os.Args) > 3 || len(os.Args) == 3 && os.Args[2] != "check" {
		os.Exit(2)
	}
	f, e := os.Open(os.Args[1])
	if e != nil {
		os.Exit(2)
	}
	st, e := f.Stat()
	if e != nil || !st.Mode().IsRegular() || st.Mode().Perm()&0077 != 0 || st.Size() > 1<<20 {
		os.Exit(2)
	}
	var c config
	d := json.NewDecoder(f)
	d.DisallowUnknownFields()
	if d.Decode(&c) != nil || d.Decode(new(any)) != io.EOF || !c.valid() {
		os.Exit(2)
	}
	f.Close()
	done := make(chan bool, len(c.Targets))
	for _, t := range c.Targets {
		go func() { done <- t.run(c, len(os.Args) == 3) }()
	}
	failed := false
	for range c.Targets {
		if !<-done {
			failed = true
		}
	}
	if failed {
		os.Exit(1)
	}
}
