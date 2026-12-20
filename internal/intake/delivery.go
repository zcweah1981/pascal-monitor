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
	"net/mail"
	"net/smtp"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

// Destinations are provisioned on the server per workspace. The browser
// only receives channel names and delivery states, never endpoints or secrets.
type channels struct {
	Webhook, TelegramToken, TelegramChat string
	SMTP, User, Password, From, To       string
}
type delivery struct {
	ID, Created, Attempts int64
	Channel, Body, Status string
}
type notificationView struct {
	Available, Enabled []string
	Log                []delivery
}

func (c channels) has(channel string) bool {
	switch channel {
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
	if d.Decode(&db.channels) != nil || d.Decode(new(any)) != io.EOF {
		return invalid
	}
	return nil
}
func enqueue(tx *sql.Tx, space, body string, now int64) error {
	_, err := tx.Exec(`INSERT INTO deliveries(space,channel,body,created,due) SELECT space,channel,?,?,? FROM subscriptions WHERE space=?`, body, now, now, space)
	return err
}
func (db *Store) notificationAction(tx *sql.Tx, o *overview, op string, in input, now int64) error {
	cfg := db.channels[o.Space]
	if op == "notifications" {
		v := new(notificationView)
		o.Notify = v
		for _, k := range []string{"webhook", "email", "telegram"} {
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
		return scanRows(tx, "SELECT id,created,attempts,channel,body,status FROM deliveries WHERE space=? ORDER BY id DESC LIMIT 100", func(r *sql.Rows) error {
			var a delivery
			if e := r.Scan(&a.ID, &a.Created, &a.Attempts, &a.Channel, &a.Body, &a.Status); e != nil {
				return e
			}
			v.Log = append(v.Log, a)
			return nil
		}, o.Space)
	}
	if !cfg.has(in.Target) && !(op == "channel" && in.Name == "off") {
		return invalid
	}
	var err error
	switch {
	case op == "test-channel":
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
	return audit(tx, now, o.User, o.Space, op, in.Target+" "+in.Name)
}

func (db *Store) deliver(ctx context.Context) {
	for range 8 {
		now := db.now().Unix()
		var id, attempt int64
		var space, k, body string
		if db.QueryRow(`UPDATE deliveries SET attempts=attempts+1,status='sending' WHERE id=(SELECT id FROM deliveries WHERE status='pending' AND due<=? ORDER BY id LIMIT 1) RETURNING id,attempts,space,channel,body`, now).Scan(&id, &attempt, &space, &k, &body) != nil {
			return
		}
		status := "sent"
		cfg := db.channels[space]
		if !cfg.has(k) || cfg.send(ctx, k, body, id, nil) != nil {
			status = "pending"
			if attempt >= 3 {
				status = "failed"
			}
		}
		if _, err := db.Exec("UPDATE deliveries SET status=?,due=? WHERE id=?", status, now+30*attempt, id); err != nil {
			return
		}
	}
}
func (c channels) send(ctx context.Context, k, body string, id int64, client *http.Client) error {
	ctx, stop := context.WithTimeout(ctx, 10*time.Second)
	defer stop()
	if k == "email" {
		return c.email(ctx, body, nil)
	}
	endpoint := c.Webhook
	content := map[string]any{"message": body, "id": id}
	if k == "telegram" {
		endpoint = "https://api.telegram.org/bot" + c.TelegramToken + "/sendMessage"
		content = map[string]any{"chat_id": c.TelegramChat, "text": body}
	}
	u, e := url.Parse(endpoint)
	if e != nil || u.Scheme != "https" || u.Host == "" || u.User != nil {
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
	response, e := client.Do(req)
	if e != nil {
		return invalid
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return invalid
	}
	if k == "telegram" {
		var reply struct{ OK bool }
		if json.NewDecoder(io.LimitReader(response.Body, 32768)).Decode(&reply) != nil || !reply.OK {
			return invalid
		}
	}
	return nil
}
func (c channels) email(ctx context.Context, body string, roots *x509.CertPool) error {
	host, _, err := net.SplitHostPort(c.SMTP)
	if err != nil {
		return invalid
	}
	for _, addr := range []string{c.From, c.To} {
		a, e := mail.ParseAddress(addr)
		if e != nil || a.Address != addr || strings.ContainsAny(addr, "\r\n") {
			return invalid
		}
	}
	dial := tls.Dialer{Config: &tls.Config{MinVersion: tls.VersionTLS12, ServerName: host, RootCAs: roots}}
	conn, err := dial.DialContext(ctx, "tcp", c.SMTP)
	if err != nil {
		return invalid
	}
	defer conn.Close()
	deadline, _ := ctx.Deadline()
	conn.SetDeadline(deadline)
	client, err := smtp.NewClient(conn, host)
	if err != nil {
		return invalid
	}
	defer client.Close()
	if c.User != "" && client.Auth(smtp.PlainAuth("", c.User, c.Password, host)) != nil {
		return invalid
	}
	if client.Mail(c.From) != nil || client.Rcpt(c.To) != nil {
		return invalid
	}
	w, err := client.Data()
	if err != nil {
		return invalid
	}
	if _, err = fmt.Fprintf(w, "From: %s\r\nTo: %s\r\nSubject: Pascal Monitor\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n%s\r\n", c.From, c.To, body); err != nil {
		return errors.New("mail write failed")
	}
	return w.Close()
}
