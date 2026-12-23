package intake

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/tls"
	"database/sql"
	"encoding/json"
	"github.com/zcweah1981/pascal-monitor/internal/discovery"
	"github.com/zcweah1981/pascal-monitor/internal/webprobe"
	"net"
	"net/http"
	"net/mail"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"
)

func (db *Store) loadKey(dir string) error {
	path := filepath.Join(dir, "channels.key")
	st, e := os.Lstat(path)
	if os.IsNotExist(e) {
		var n int
		if db.QueryRow("SELECT (SELECT count(*) FROM destinations)+(SELECT count(*) FROM hosted_apps)").Scan(&n) != nil || n != 0 {
			return invalid
		}
		key := make([]byte, 32)
		if _, e = rand.Read(key); e != nil {
			return e
		}
		f, e := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if e != nil {
			return e
		}
		_, e = f.Write(key)
		closeErr := f.Close()
		if e != nil {
			return e
		}
		if closeErr != nil {
			return closeErr
		}
		db.channelKey = key
		return nil
	}
	if e != nil || !st.Mode().IsRegular() || st.Size() != 32 || runtime.GOOS != "windows" && st.Mode().Perm()&0077 != 0 {
		return invalid
	}
	db.channelKey, e = os.ReadFile(path)
	return e
}
func (db *Store) box() (cipher.AEAD, error) {
	block, e := aes.NewCipher(db.channelKey)
	if e != nil {
		return nil, e
	}
	return cipher.NewGCMWithRandomNonce(block)
}
func (db *Store) destination(tx *sql.Tx, space, k string) (channels, bool, error) {
	var b []byte
	e := tx.QueryRow("SELECT sealed FROM destinations WHERE space=? AND channel=?", space, k).Scan(&b)
	if e == sql.ErrNoRows {
		return db.channels[space], false, nil
	}
	if e != nil {
		return channels{}, false, e
	}
	a, e := db.box()
	if e != nil {
		return channels{}, false, e
	}
	b, e = a.Open(nil, nil, b, []byte(space+"\x00"+k))
	if e != nil {
		return channels{}, false, e
	}
	var c channels
	e = json.Unmarshal(b, &c)
	return c, true, e
}

var botToken = regexp.MustCompile(`^[0-9]+:[a-zA-Z0-9_-]{15,128}$`)

func validEndpoint(k string, c channels) bool {
	if !c.has(k) {
		return false
	}
	switch k {
	case "email":
		host, port, e := net.SplitHostPort(c.SMTP)
		if e != nil || (port != "465" && port != "587") || !discovery.ValidDomain(host) || net.ParseIP(host) != nil || c.User == "" || c.Password == "" {
			return false
		}
		for _, s := range []string{c.From, c.To} {
			a, e := mail.ParseAddress(s)
			if e != nil || a.Address != s || strings.ContainsAny(s, "\r\n") {
				return false
			}
		}
		return true
	case "telegram":
		return botToken.MatchString(c.TelegramToken) && len(c.TelegramChat) <= 128
	}
	endpoint := map[string]string{"webhook": c.Webhook, "feishu": c.Feishu, "wecom": c.WeCom}[k]
	u, e := url.Parse(endpoint)
	if e != nil || u.Scheme != "https" || u.User != nil || u.Fragment != "" || !discovery.ValidDomain(u.Hostname()) || net.ParseIP(u.Hostname()) != nil || u.Port() != "" && u.Port() != "443" {
		return false
	}
	switch k {
	case "wecom":
		return u.Hostname() == "qyapi.weixin.qq.com" && u.Path == "/cgi-bin/webhook/send" && u.Query().Get("key") != ""
	case "feishu":
		return u.Hostname() == "open.feishu.cn" && strings.HasPrefix(u.Path, "/open-apis/bot/v2/hook/") && len(strings.TrimPrefix(u.Path, "/open-apis/bot/v2/hook/")) > 0
	}
	return k == "webhook"
}
func (db *Store) saveDestination(tx *sql.Tx, o *overview, op string, in input, now int64) error {
	k := in.Target
	if op == "save-destination" {
		if in.Destination == nil || !validEndpoint(k, *in.Destination) {
			return badBody
		}
		a, e := db.box()
		if e != nil {
			return e
		}
		b, _ := json.Marshal(in.Destination)
		sealed := a.Seal(nil, nil, b, []byte(o.Space+"\x00"+k))
		if _, e = tx.Exec("INSERT INTO destinations VALUES(?,?,?) ON CONFLICT(space,channel) DO UPDATE SET sealed=excluded.sealed", o.Space, k, sealed); e != nil {
			return e
		}
	} else {
		res, e := tx.Exec("DELETE FROM destinations WHERE space=? AND channel=?", o.Space, k)
		if e != nil {
			return e
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return conflict
		}
	}
	if _, e := tx.Exec("DELETE FROM subscriptions WHERE space=? AND channel=?", o.Space, k); e != nil {
		return e
	}
	if _, e := tx.Exec("UPDATE deliveries SET status='cancelled' WHERE space=? AND channel=? AND status='pending'", o.Space, k); e != nil {
		return e
	}
	return audit(tx, now, o.User, o.Space, op, k)
}

// Only use DNS answers that were validated for this connection.
func publicDial(ctx context.Context, network, addr string) (net.Conn, error) {
	h, p, e := net.SplitHostPort(addr)
	if e != nil || !discovery.ValidDomain(h) || net.ParseIP(h) != nil || strings.HasSuffix(h, ".internal") || strings.HasSuffix(h, ".local") {
		return nil, invalid
	}
	ips, e := net.DefaultResolver.LookupNetIP(ctx, "ip", h+".")
	if e != nil || len(ips) == 0 {
		return nil, invalid
	}
	for _, ip := range ips {
		if !webprobe.PublicIP(ip) {
			return nil, invalid
		}
	}
	var conn net.Conn
	for _, ip := range ips {
		conn, e = (&net.Dialer{Timeout: 3 * time.Second}).DialContext(ctx, network, net.JoinHostPort(ip.String(), p))
		if e == nil {
			return conn, nil
		}
	}
	return nil, e
}
func publicClient() *http.Client {
	return &http.Client{Transport: &http.Transport{DialContext: publicDial, DisableKeepAlives: true, MaxResponseHeaderBytes: 32 << 10, TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS12}}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

func (db *Store) nextDelivery(now int64) (int64, int64, string, string, channels, bool, error) {
	tx, e := db.Begin()
	if e != nil {
		return 0, 0, "", "", channels{}, false, e
	}
	defer tx.Rollback()
	var id, attempt int64
	var space, k, body string
	e = tx.QueryRow(`UPDATE deliveries SET attempts=attempts+1,status='sending' WHERE id=(SELECT d.id FROM deliveries d LEFT JOIN policies p ON p.space=d.space WHERE status='pending' AND due<=? AND (cluster='' OR
 (NOT (? >= coalesce(CAST(json_extract(p.config,'$.Start') AS BIGINT),0) AND ? < coalesce(CAST(json_extract(p.config,'$.End') AS BIGINT),0)) AND NOT EXISTS (SELECT 1 FROM incidents i WHERE i.space=d.space AND i.cluster=d.cluster AND i.muted>?))) ORDER BY d.id LIMIT 1) RETURNING id,attempts,space,channel,body`, now, now, now, now).Scan(&id, &attempt, &space, &k, &body)
	if e != nil {
		return 0, 0, "", "", channels{}, false, e
	}
	cfg, custom, e := db.destination(tx, space, k)
	if e != nil {
		return 0, 0, "", "", channels{}, false, e
	}
	return id, attempt, k, body, cfg, custom, tx.Commit()
}
