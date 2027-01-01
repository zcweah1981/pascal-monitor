package intake

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptrace"
	"net/mail"
	"net/smtp"
	"net/textproto"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

// Destinations are provisioned on the server per workspace. The browser
// only receives channel names and delivery states, never endpoints or secrets.
type channels struct {
	RelayHash                                           string
	WeCom, Feishu, Webhook, TelegramToken, TelegramChat string
	SMTP, User, Password, From, To                      string
}

var unconfirmed = errors.New("delivery outcome unknown")

type delivery struct {
	Due                   int64
	Accepted              int64
	Receipt               bool
	ID, Created, Attempts int64
	Channel, Body, Status string
}
type notificationView struct {
	CooldownAt                 int64
	Reconciled                 string
	GapNotify, CapacityNotify  bool
	Available, Enabled, Custom []string
	Log                        []delivery
}

func (c channels) has(channel string) bool {
	switch channel {
	case "relay":
		return len(c.RelayHash) == 64
	case "feishu":
		return c.Feishu != ""
	case "wecom":
		return c.WeCom != ""
	case "telegram":
		return c.TelegramToken != "" && c.TelegramChat != ""
	case "webhook":
		return c.Webhook != ""
	case "email":
		return c.SMTP != "" && c.From != "" && c.To != ""
	}
	return false
}
func (db *Store) loadChannels(dir string) error {
	file := filepath.Join(dir, "notifications.json")
	st, err := os.Lstat(file)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil || !st.Mode().IsRegular() || st.Size() > 65536 || runtime.GOOS != "windows" && st.Mode().Perm()&0077 != 0 {
		return invalid
	}
	raw, e := os.ReadFile(file)
	if e != nil {
		return e
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if d.Decode(&db.channels) != nil || d.Decode(new(any)) != io.EOF || !validRelays(db.channels) {
		return invalid
	}
	return nil
}
func enqueue(tx *sql.Tx, space, body string, now int64, cluster string) error {
	_, err := tx.Exec(`INSERT INTO deliveries(space,channel,body,created,due,cluster) SELECT space,channel,?,?,?,? FROM subscriptions WHERE space=?`, body, now, now, cluster, space)
	return err
}
func (db *Store) notificationAction(tx *sql.Tx, o *overview, op string, in input, now int64) error {
	if op == "save-destination" || op == "remove-destination" {
		if in.Target == "relay" {
			return invalid
		}
		return db.saveDestination(tx, o, op, in, now)
	}
	if op == "notifications" {
		v := new(notificationView)
		var raw []byte
		if e := tx.QueryRow("SELECT enabled,body FROM gap_states WHERE space=?", o.Space).Scan(&v.GapNotify, &raw); e != nil && e != sql.ErrNoRows {
			return e
		}
		var flags struct{ CapacityEnabled bool }
		if len(raw) > 0 && json.Unmarshal(raw, &flags) != nil {
			return invalid
		}
		v.CapacityNotify = flags.CapacityEnabled
		o.Notify = v
		for _, k := range []string{"relay", "webhook", "email", "telegram", "feishu", "wecom"} {
			cfg, custom, e := db.destination(tx, o.Space, k)
			if e != nil {
				return e
			}
			if custom {
				v.Custom = append(v.Custom, k)
			}
			if cfg.has(k) {
				v.Available = append(v.Available, k)
			}
		}
		if e := scanRows(tx, "SELECT channel FROM subscriptions WHERE space=?", func(r *sql.Rows) error {
			var s string
			if e := r.Scan(&s); e != nil {
				return e
			}
			v.Enabled = append(v.Enabled, s)
			return nil
		}, o.Space); e != nil {
			return e
		}
		query := "SELECT id,created,attempts,channel,body,status,accepted,receipt,due FROM deliveries WHERE space=?"
		args := []any{o.Space}
		if in.Operation == "incident" {
			if in.Target == "" {
				return badBody
			}
			query += " AND cluster<>'' AND cluster=(SELECT cluster FROM incidents WHERE space=? AND id=?)"
			args = append(args, o.Space, in.Target)
			if err := tx.QueryRow(`SELECT COALESCE(max(a.at),0) FROM incident_actions a JOIN incidents i ON i.id=a.incident
 WHERE i.space=? AND i.id=? AND a.action='同类超限冷却，暂缓通知'`, o.Space, in.Target).Scan(&v.CooldownAt); err != nil {
				return err
			}
		} else if err := tx.QueryRow("SELECT target FROM audit WHERE space=? AND action='reconcile-recovery' ORDER BY id DESC LIMIT 1", o.Space).Scan(&v.Reconciled); err != nil && err != sql.ErrNoRows {
			return err
		}
		return scanRows(tx, query+" ORDER BY id DESC LIMIT 100", func(r *sql.Rows) error {
			var a delivery
			if e := r.Scan(&a.ID, &a.Created, &a.Attempts, &a.Channel, &a.Body, &a.Status, &a.Accepted, &a.Receipt, &a.Due); e != nil {
				return e
			}
			v.Log = append(v.Log, a)
			return nil
		}, args...)
	}
	cfg, _, e := db.destination(tx, o.Space, in.Target)
	if e != nil {
		return e
	}
	switch in.Target {
	case "relay", "webhook", "email", "telegram", "wecom", "feishu":
	default:
		return badBody
	}
	if !cfg.has(in.Target) && !(op == "channel" && in.Name == "off") {
		return invalid
	}
	var err error
	switch {
	case op == "test-channel":
		var count int
		if e := tx.QueryRow("SELECT count(*) FROM deliveries WHERE space=? AND created>? AND body='Pascal Monitor · 测试通知'", o.Space, now-60).Scan(&count); e != nil {
			return e
		}
		if count >= 5 {
			return conflict
		}
		_, err = tx.Exec("INSERT INTO deliveries(space,channel,body,created,due) VALUES(?,?,?,?,?)", o.Space, in.Target, "Pascal Monitor · 测试通知", now, now)
	case in.Name == "on":
		_, err = tx.Exec("INSERT INTO subscriptions VALUES(?,?) ON CONFLICT DO NOTHING", o.Space, in.Target)
	case in.Name == "off":
		if _, err = tx.Exec("DELETE FROM subscriptions WHERE space=? AND channel=?", o.Space, in.Target); err == nil {
			_, err = tx.Exec("UPDATE deliveries SET status='cancelled' WHERE space=? AND channel=? AND status='pending'", o.Space, in.Target)
		}
	default:
		return badBody
	}
	if err != nil {
		return err
	}
	return audit(tx, now, o.User, o.Space, op, in.Target)
}

func (db *Store) deliver(ctx context.Context) {
	for range 8 {
		now := db.now().Unix()
		id, attempt, k, body, cfg, custom, e := db.nextDelivery(now)
		if e != nil {
			return
		}
		var client *http.Client
		if custom {
			client = publicClient()
		}
		status := "sent"
		var accepted int64
		var receipt bool
		sendErr := invalid
		if cfg.has(k) {
			sendErr = cfg.send(ctx, k, body, id, client, &receipt)
		}
		if errors.Is(sendErr, unconfirmed) {
			status = "uncertain"
		} else if sendErr != nil {
			status = "pending"
			if attempt >= 3 {
				status = "failed"
			}
		} else {
			accepted = db.now().Unix()
		}
		if _, err := db.Exec("UPDATE deliveries SET status=?,due=?,accepted=?,receipt=CASE WHEN ? THEN 1 ELSE 0 END WHERE id=? AND status='sending'", status, now+30*attempt, accepted, receipt, id); err != nil {
			return
		}
	}
}
func (c channels) send(ctx context.Context, k, body string, id int64, client *http.Client, receipt *bool) error {
	*receipt = false
	ctx, stop := context.WithTimeout(ctx, 10*time.Second)
	defer stop()
	if k == "email" {
		return c.email(ctx, body, nil, client != nil)
	}
	endpoint := c.Webhook
	content := map[string]any{"message": body, "id": id}
	if k == "feishu" {
		endpoint = c.Feishu
		content = map[string]any{"msg_type": "text", "content": map[string]string{"text": body}}
	}
	if k == "wecom" {
		endpoint = c.WeCom
		content = map[string]any{"msgtype": "text", "text": map[string]string{"content": body}}
	}
	if k == "telegram" {
		endpoint = "https://api.telegram.org/bot" + c.TelegramToken + "/sendMessage"
		content = map[string]any{"chat_id": c.TelegramChat, "text": body}
	}
	// Only the operator's workspace file can opt in to the fixed local receiver.
	u, e := url.Parse(endpoint)
	if k == "webhook" && client == nil && endpoint == "unix:/state/inbox/receipt.sock" {
		endpoint = "http://localhost/"
		client = &http.Client{Transport: &http.Transport{DisableKeepAlives: true,
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				return (&net.Dialer{}).DialContext(ctx, "unix", "/state/inbox/receipt.sock")
			}}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	} else if e != nil || u.Scheme != "https" || u.Host == "" || u.User != nil {
		return invalid
	}
	data, _ := json.Marshal(content)
	req, e := http.NewRequestWithContext(ctx, "POST", endpoint, bytes.NewReader(data))
	if e != nil {
		return invalid
	}
	req.Header.Set("Content-Type", "application/json")
	if client == nil {
		client = &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	}
	var written atomic.Bool
	trace := &httptrace.ClientTrace{WroteRequest: func(i httptrace.WroteRequestInfo) {
		if i.Err == nil {
			written.Store(true)
		}
	}}
	response, e := client.Do(req.WithContext(httptrace.WithClientTrace(req.Context(), trace)))
	if e != nil {
		if written.Load() {
			return unconfirmed
		}
		return invalid
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return invalid
	}
	if k == "webhook" {
		values := response.Header.Values("X-Pascal-Receipt")
		*receipt = len(values) == 1 && values[0] == strconv.FormatInt(id, 10)
	}
	if k == "feishu" || k == "wecom" {
		var res struct{ Code, ErrCode *int }
		if json.NewDecoder(io.LimitReader(response.Body, 32768)).Decode(&res) != nil {
			return unconfirmed
		}
		code := res.Code
		if k == "wecom" {
			code = res.ErrCode
		}
		if code == nil {
			return unconfirmed
		}
		if *code != 0 {
			return invalid
		}
	}
	if k == "telegram" {
		var reply struct{ OK *bool }
		if json.NewDecoder(io.LimitReader(response.Body, 32768)).Decode(&reply) != nil || reply.OK == nil {
			return unconfirmed
		}
		if !*reply.OK {
			return invalid
		}
	}
	return nil
}
func (c channels) email(ctx context.Context, body string, roots *x509.CertPool, public bool) error {
	host, port, err := net.SplitHostPort(c.SMTP)
	if err != nil {
		return invalid
	}
	for _, addr := range []string{c.From, c.To} {
		a, e := mail.ParseAddress(addr)
		if e != nil || a.Address != addr || strings.ContainsAny(addr, "\r\n") {
			return invalid
		}
	}
	config := &tls.Config{MinVersion: tls.VersionTLS12, ServerName: host, RootCAs: roots}
	var raw net.Conn
	if public {
		raw, err = publicDial(ctx, "tcp", c.SMTP)
	} else {
		raw, err = (&net.Dialer{}).DialContext(ctx, "tcp", c.SMTP)
	}
	if err != nil {
		return invalid
	}
	defer raw.Close()
	return c.submit(ctx, raw, config, port == "587", body)
}
func (c channels) submit(ctx context.Context, raw net.Conn, config *tls.Config, startTLS bool, body string) error {
	deadline, ok := ctx.Deadline()
	if !ok {
		deadline = time.Now().Add(10 * time.Second)
	}
	raw.SetDeadline(deadline)
	conn := raw
	if !startTLS {
		t := tls.Client(raw, config)
		if t.HandshakeContext(ctx) != nil {
			return invalid
		}
		conn = t
	}
	client, err := smtp.NewClient(conn, config.ServerName)
	if err != nil {
		return invalid
	}
	defer client.Close()
	// Submission on 587 must negotiate TLS before credentials or recipients.
	if startTLS {
		if ok, _ := client.Extension("STARTTLS"); !ok || client.StartTLS(config) != nil {
			return invalid
		}
	}
	if c.User != "" && client.Auth(smtp.PlainAuth("", c.User, c.Password, config.ServerName)) != nil {
		return invalid
	}
	if client.Mail(c.From) != nil || client.Rcpt(c.To) != nil {
		return invalid
	}
	w, err := client.Data()
	if err != nil {
		return invalid
	}
	if _, err = fmt.Fprintf(w, "From: %s\r\nTo: %s\r\nSubject: Pascal Monitor\r\nMIME-Version: 1.0\r\nContent-Transfer-Encoding: 8bit\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n%s\r\n", c.From, c.To, body); err != nil {
		return errors.New("mail write failed")
	}
	if e := w.Close(); e != nil {
		var reply *textproto.Error
		if errors.As(e, &reply) {
			return invalid
		}
		return unconfirmed
	}
	return nil
}
