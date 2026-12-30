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

// Run only on a developer machine with space for a production-sized
// synthetic database and its daily backup. Never open a configured workspace.
func TestReadyHistoryScale(t *testing.T) {
	if os.Getenv("PASCAL_SCALE_READY") != "1" {
		t.Skip("large synthetic history")
	}
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, e := Open(dir)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	if _, e = db.Exec(`INSERT INTO spaces VALUES('a','isolated',0);
 WITH RECURSIVE keys(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM keys WHERE n<99)
 INSERT INTO resources SELECT 'a','@web/site/'||n,'',NULL,CAST(json_object('name','isolated.example','key','@web/site/'||n,'kind','site') AS BLOB) FROM keys;
 INSERT INTO checks SELECT space,key,'http',300,unixepoch()+600 FROM resources;`); e != nil {
		t.Fatal(e)
	}
	for j := 0; j < 36; j++ {
		_, e = db.Exec(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<10000)
 INSERT INTO samples SELECT 'a','@web/site/'||(n%99+1),?+n,?+n,CAST(json_object('At',?+n,'State','ok','Text',printf('%02500d',n)) AS BLOB) FROM seq`, j*10000, j*10000, j*10000)
		if e != nil {
			t.Fatal(e)
		}
	}
	db.Close()
	st, e := os.Stat(dir + "/intake.sqlite")
	if e != nil || st.Size() < 1500000000 {
		t.Fatal(st, e)
	}
	t.Log("bytes", st.Size())
	for range 2 {
		start := time.Now()
		db, e = Open(dir)
		if e != nil {
			t.Fatal(e)
		}
		defer db.Close()
		stop, e := db.StartMonitoring(dir)
		if e != nil {
			t.Fatal(e)
		}
		h := db.Handler()
		var peak time.Duration
		for j := 0; j < 24; j++ {
			now := time.Now()
			ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
			w := httptest.NewRecorder()
			h.ServeHTTP(w, httptest.NewRequestWithContext(ctx, "GET", "/ready", nil))
			cancel()
			peak = max(peak, time.Since(now))
			if w.Code != 200 {
				stop()
				t.Fatal(j, w.Code)
			}
			if j == 0 {
				t.Log("first ready", time.Since(start))
			}
			time.Sleep(100 * time.Millisecond)
		}
		t.Log("peak", peak)
		stop()
		db.Close()
	}
}
func TestReadyDuringHistoryTransaction(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	w := httptest.NewRecorder()
	start := time.Now()
	db.Handler().ServeHTTP(w, httptest.NewRequestWithContext(ctx, "GET", "/ready", nil))
	t.Log(time.Since(start))
	if w.Code != 200 {
		t.Fatal(w.Code)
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
