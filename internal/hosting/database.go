package hosting

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"
	"github.com/lib/pq"
	"github.com/redis/go-redis/v9"
)

type Health struct {
	API, Database, Connection, Query string
	AuthCode, RestCode               int
	ConnectMS, QueryMS               *int64
	Clients, Bytes                   *int64
}
type profile struct {
	Space, Name, Engine, Host, User, Password, Database string
	Port                                                int
	Plaintext                                           bool
}

func profiles(dir, space string) map[string]profile {
	out := map[string]profile{}
	if dir == "" || space == "" {
		return out
	}
	file := filepath.Join(dir, "databases.json")
	info, e := os.Lstat(file)
	if e != nil || !info.Mode().IsRegular() || runtime.GOOS != "windows" && info.Mode().Perm()&0077 != 0 || info.Size() > 1<<20 {
		return out
	}
	raw, e := os.ReadFile(file)
	var rows []profile
	if e != nil || json.Unmarshal(raw, &rows) != nil {
		return out
	}
	for _, r := range rows {
		if r.Space != space || r.Name == "" || r.User == "" || r.Password == "" || r.Host == "" || r.Port < 1 || r.Port > 65535 {
			continue
		}
		if r.Engine != "postgres" && r.Engine != "mysql" && r.Engine != "redis" {
			continue
		}
		if r.Engine != "redis" && r.Database == "" {
			continue
		}
		out[r.key()] = r
	}
	return out
}
func (r profile) key() string {
	r.Password = ""
	b, _ := json.Marshal(r)
	return fmt.Sprintf("%x", sha256.Sum256(b))
}
func (p *api) DatabaseProfiles(dir, space string) {
	if p.Provider == "database" {
		p.profiles = profiles(dir, space)
	}
}
func elapsed(start time.Time) *int64 { n := time.Since(start).Milliseconds(); return &n }
func failure(e error) string {
	var pg *pq.Error
	var my *mysql.MySQLError
	if errors.As(e, &my) {
		switch my.Number {
		case 3118:
			return "LOCKED"
		case 3955:
			return "TEMP_LOCKED"
		case 1862:
			return "PASSWORD_EXPIRED"
		case 1044, 1045:
			return "DENIED"
		}
		return "FAILED"
	}
	if errors.As(e, &pg) && pg.Code.Class() == "28" || strings.HasPrefix(e.Error(), "WRONGPASS") || strings.HasPrefix(e.Error(), "NOAUTH") {
		return "DENIED"
	}
	return "FAILED"
}
func (r profile) check(ctx context.Context) Health {
	ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	addr := net.JoinHostPort(r.Host, strconv.Itoa(r.Port))
	h := Health{}
	if r.Engine == "redis" {
		opt := &redis.Options{Addr: addr, Username: r.User, Password: r.Password, Protocol: 2, DisableIdentity: true, PoolSize: 1, MaxRetries: -1, DialTimeout: 3 * time.Second, ContextTimeoutEnabled: true}
		if !r.Plaintext {
			opt.TLSConfig = &tls.Config{MinVersion: tls.VersionTLS12, ServerName: r.Host}
		}
		client := redis.NewClient(opt)
		defer client.Close()
		start := time.Now()
		if e := client.Ping(ctx).Err(); e != nil {
			h.Connection = failure(e)
			if strings.HasPrefix(e.Error(), "NOPERM") {
				h.Connection = "OK"
				h.Query = "DENIED"
			}
			return h
		}
		h.ConnectMS = elapsed(start)
		h.Connection = "OK"
		start = time.Now()
		if e := client.Ping(ctx).Err(); e != nil {
			h.Query = "FAILED"
			return h
		}
		h.QueryMS = elapsed(start)
		h.Query = "OK"
		for _, section := range []string{"clients", "memory"} {
			body, e := client.Info(ctx, section).Result()
			if e != nil {
				continue
			}
			for _, line := range strings.Split(body, "\r\n") {
				k, s, _ := strings.Cut(line, ":")
				if n, e := strconv.ParseInt(s, 10, 64); e == nil {
					if k == "connected_clients" {
						h.Clients = &n
					}
					if k == "used_memory" {
						h.Bytes = &n
					}
				}
			}
		}
		return h
	}
	var db *sql.DB
	if r.Engine == "postgres" {
		u := url.URL{Scheme: "postgres", Host: addr, User: url.UserPassword(r.User, r.Password), Path: "/" + r.Database}
		u.RawQuery = "connect_timeout=3&sslmode=verify-full"
		if r.Plaintext {
			u.RawQuery = "connect_timeout=3&sslmode=disable"
		}
		connector, e := pq.NewConnector(u.String())
		if e != nil {
			h.Connection = "FAILED"
			return h
		}
		db = sql.OpenDB(connector)
	} else {
		c := mysql.NewConfig()
		c.User, c.Passwd, c.Net, c.Addr, c.DBName = r.User, r.Password, "tcp", addr, r.Database
		c.Timeout, c.ReadTimeout, c.WriteTimeout = 3*time.Second, 3*time.Second, 3*time.Second
		if !r.Plaintext {
			c.TLSConfig = "true"
		}
		connector, e := mysql.NewConnector(c)
		if e != nil {
			h.Connection = "FAILED"
			return h
		}
		db = sql.OpenDB(connector)
	}
	defer db.Close()
	start := time.Now()
	conn, e := db.Conn(ctx)
	if e != nil {
		h.Connection = failure(e)
		return h
	}
	defer conn.Close()
	h.Connection = "OK"
	h.ConnectMS = elapsed(start)
	start = time.Now()
	var one int
	if conn.QueryRowContext(ctx, "SELECT 1").Scan(&one) != nil || one != 1 {
		h.Query = "FAILED"
		return h
	}
	h.Query = "OK"
	h.QueryMS = elapsed(start)
	var clients, size int64
	if r.Engine == "postgres" {
		if conn.QueryRowContext(ctx, "SELECT numbackends FROM pg_catalog.pg_stat_database WHERE datname=current_database()").Scan(&clients) == nil {
			h.Clients = &clients
		}
		if conn.QueryRowContext(ctx, "SELECT pg_catalog.pg_database_size(current_database())").Scan(&size) == nil {
			h.Bytes = &size
		}
	} else {
		var key string
		if conn.QueryRowContext(ctx, "SHOW GLOBAL STATUS LIKE 'Threads_connected'").Scan(&key, &clients) == nil {
			h.Clients = &clients
		}
	}
	return h
}
