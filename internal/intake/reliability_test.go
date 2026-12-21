package intake

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"net"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"os"
	"strings"
	"testing"
	"time"
)

func TestSubmissionRequiresTLS(t *testing.T) {
	srv := httptest.NewTLSServer(http.NotFoundHandler())
	defer srv.Close()
	roots := x509.NewCertPool()
	roots.AddCert(srv.Certificate())
	cfg := &tls.Config{ServerName: "127.0.0.1", RootCAs: roots, MinVersion: tls.VersionTLS12}
	c := channels{SMTP: "smtp.example.com:587", User: "qa", Password: "test", From: "a@example.com", To: "b@example.com"}
	if !validEndpoint("email", c) {
		t.Fatal("submission port")
	}
	for _, offer := range []bool{false, true} {
		a, b := net.Pipe()
		ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
		done := make(chan error, 1)
		go func() { defer a.Close(); done <- c.submit(ctx, a, cfg, true, "测试") }()
		b.SetDeadline(time.Now().Add(3 * time.Second))
		r := textproto.NewConn(b)
		step := func(prefix, response string) {
			line, e := r.ReadLine()
			if e != nil || !strings.HasPrefix(line, prefix) {
				t.Fatal("unexpected SMTP step", prefix, e)
			}
			r.PrintfLine("%s", response)
		}
		r.PrintfLine("220 smtp")
		if !offer {
			step("EHLO ", "250-localhost\r\n250 AUTH PLAIN")
			if _, e := r.ReadLine(); e == nil {
				t.Fatal("plaintext credentials")
			}
			if <-done == nil {
				t.Fatal("downgrade accepted")
			}
		} else {
			step("EHLO ", "250-localhost\r\n250 STARTTLS")
			step("STARTTLS", "220 go")
			r = textproto.NewConn(tls.Server(b, srv.TLS.Clone()))
			step("EHLO ", "250-localhost\r\n250 AUTH PLAIN")
			step("AUTH PLAIN ", "235 ok")
			step("MAIL FROM:", "250 ok")
			step("RCPT TO:", "250 ok")
			step("DATA", "354 ok")
			if _, e := r.ReadDotBytes(); e != nil {
				t.Fatal(e)
			}
			r.PrintfLine("250 queued")
			b.Close()
			if e := <-done; e != nil {
				t.Fatal(e)
			}
		}
		cancel()
		b.Close()
	}
}
func TestUnconfirmedWebhook(t *testing.T) {
	s := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, _, e := w.(http.Hijacker).Hijack()
		if e != nil {
			t.Error(e)
			return
		}
		conn.Close()
	}))
	defer s.Close()
	c := channels{Webhook: s.URL}
	if c.send(t.Context(), "webhook", "test", 1, s.Client(), new(bool)) != unconfirmed {
		t.Fatal("ambiguous delivery should not retry")
	}
}
func TestStaleMonitorReadiness(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, e := contractStore(t, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	now := time.Now()
	db.now = func() time.Time { return now }
	ready := func(want int) {
		w := httptest.NewRecorder()
		db.Handler().ServeHTTP(w, httptest.NewRequest("GET", "/ready", nil))
		if w.Code != want {
			t.Fatal(w.Code)
		}
	}
	db.checked.Store(now.Unix() - 91)
	ready(503)
	db.checked.Store(now.Unix())
	ready(200)
	db.Close()
	ready(503)
}
