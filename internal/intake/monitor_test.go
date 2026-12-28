package intake

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/textproto"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/discovery"
	"github.com/zcweah1981/pascal-monitor/internal/operations"
	"github.com/zcweah1981/pascal-monitor/internal/webprobe"
)

func TestSingleAgentOutageInSharedProject(t *testing.T) {
	db := fleetStore(t)
	now := fleetNow
	db.now = func() time.Time { return time.Unix(now, 0) }
	tokens := map[string]string{}
	for i, host := range []string{"alpha", "beta"} {
		token, snap := scanDevice(t, db, "a", host)
		tokens[host] = token
		confirmScan(t, db, scanDraft(t, db, token, snap, int64(i)))
	}
	send := func(host string) {
		t.Helper()
		if _, err := db.heartbeat(tokens[host]); err != nil {
			t.Fatal(err)
		}
		key := host + "/compose/shop/web/1"
		data, err := json.Marshal(operations.Health{
			Version: secret(), Arch: "amd64", At: now,
			Containers: map[string]agent.Reading{key: {State: "running", Instance: strings.Repeat("a", 64)}},
		})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.handle("health", tokens[host], bytes.NewReader(data)); err != nil {
			t.Fatal(err)
		}
	}
	check := func(alpha string, phase string) {
		t.Helper()
		if err := db.checkOffline(now); err != nil {
			t.Fatal(err)
		}
		out, err := db.manage("catalog", "viewer", input{Space: "a"})
		if err != nil {
			t.Fatal(err)
		}
		got := map[string]string{}
		for _, n := range out.Catalog.Resources {
			if n.Kind == "container" && n.Latest != nil {
				got[n.Host] = n.Latest.State
			}
		}
		if got["alpha"] != alpha || got["beta"] != "ok" {
			t.Fatalf("unexpected readings at %d: %v", now, got)
		}
		events := out.Catalog.Events
		if phase == "" && len(events) == 0 {
			return
		}
		if len(events) != 1 || events[0].Rule != "offline" || !strings.HasPrefix(events[0].Key, "alpha/") || events[0].Phase != phase {
			t.Fatalf("unexpected incidents at %d: %+v", now, events)
		}
	}
	send("alpha")
	now += 89
	send("beta")
	check("ok", "")
	now++
	check("unknown", "open")
	now += 30
	send("beta")
	check("unknown", "open")
	send("alpha")
	check("ok", "resolved")

	// Reinstalling with a new identity ends the old incident without
	// reporting a recovery. The other host must keep its current reading.
	now += 91
	send("beta")
	if err := db.checkOffline(now); err != nil {
		t.Fatal(err)
	}
	scanCount(t, db, 1, "SELECT count(*) FROM incidents WHERE phase='open' AND rule='offline' AND resource LIKE 'alpha/%'")
	old := tokens["alpha"]
	tokens["alpha"], _ = scanDevice(t, db, "a", "alpha")
	if _, err := db.heartbeat(old); err == nil {
		t.Fatal("old credentials accepted after reinstall")
	}
	now++
	send("alpha")
	if err := db.checkOffline(now); err != nil {
		t.Fatal(err)
	}
	scanCount(t, db, 1, "SELECT count(*) FROM incidents WHERE phase='disabled' AND rule='offline' AND resource LIKE 'alpha/%'")
	scanCount(t, db, 1, "SELECT count(*) FROM incidents WHERE phase='resolved' AND rule='offline'")
	scanCount(t, db, 0, "SELECT count(*) FROM incidents WHERE ended=0")
	for _, host := range []string{"alpha", "beta"} {
		scanCount(t, db, 1, "SELECT count(*) FROM samples WHERE resource=? AND at BETWEEN ? AND ?", host+"/compose/shop/web/1", fleetNow, fleetNow+89)
		scanCount(t, db, 1, "SELECT count(*) FROM samples WHERE resource=? AND at>=?", host+"/compose/shop/web/1", now-1)
	}
}

func TestMonitorLifecycle(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, err := contractStore(t, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	now := time.Now().UTC()
	db.now = func() time.Time { return now }
	code, _ := db.OwnerCode("owner", "QA", false)
	sid, e := db.authenticate("login", "", input{Name: "owner", Password: secret(), Code: code})
	if e != nil {
		t.Fatal(e)
	}
	o, _ := db.manage("overview", sid, input{})
	space := o.Space
	in := input{Host: "machine", Space: space, Revision: 1}
	run := func(op string) overview {
		t.Helper()
		out, e := db.manage(op, sid, in)
		if e != nil {
			t.Fatal(op, e)
		}
		return out
	}
	invite, _ := db.Invite(space, in.Host)
	token, e := db.pair(in.Host, invite)
	if e != nil {
		t.Fatal(e)
	}
	instance := secret()
	snap := discovery.Snapshot{Host: in.Host, Version: 2, Docker: "ok", Proxy: "unchecked", CollectedAt: now, Routes: []discovery.Route{}, Services: []discovery.Service{{Name: "api", Instance: instance, State: "running", Project: "shop", Service: "api", Slot: 1}}}
	if _, e = db.save(token, snap); e != nil {
		t.Fatal(e)
	}
	web := ""
	for _, n := range run("discovery").Scan.Graph.Candidates {
		if n.Kind == "container" {
			web = n.Key
		}
		in.Choices = append(in.Choices, choice{Key: n.Key, Mode: "monitor", Projects: []string{"shop"}})
	}
	in.PreviewID = run("preview").Plan.ID
	run("confirm")
	if run("catalog").Catalog.Resources[0].Latest != nil {
		t.Fatal("invented sample")
	}
	db.channels = map[string]channels{space: {Webhook: "https://example.invalid/test"}}
	in.Target = "webhook"
	in.Name = "on"
	run("channel")
	count := func(table string, n int) {
		t.Helper()
		var got int
		if e := db.QueryRow("SELECT count(*) FROM " + table).Scan(&got); e != nil || got != n {
			t.Fatal(table, got, n, e)
		}
	}
	cpu := 10.0
	cap := &agent.Capacity{TotalBytes: 100, AvailableBytes: 50}
	h := operations.Health{Version: secret(), Arch: "amd64", Metrics: agent.Metrics{CPUPercent: &cpu, Memory: cap, Root: cap}}
	beat := func() {
		if _, e := db.handle("heartbeat", token, bytes.NewReader(nil)); e != nil {
			t.Fatal(e)
		}
	}
	send := func(state string, n uint64) {
		t.Helper()
		beat()
		h.At = now.Unix()
		h.Containers = map[string]agent.Reading{web: {State: state, Instance: instance, CPU: &n}}
		b, _ := json.Marshal(h)
		if _, e = db.handle("health", token, bytes.NewReader(b)); e != nil {
			t.Fatal(e)
		}
	}
	advance := func() { now = now.Add(30 * time.Second) }
	send("running", 1)
	send("running", 1)
	count("samples", 2)
	advance()
	send("running", 15e9+1)
	in.Target = web
	points := run("history").History
	if len(points) != 2 || points[0].DockerState != "running" || points[0].Text != "容器运行中 · 仅存活检测" || points[0].CPU != nil || points[1].CPU == nil || *points[1].CPU != 50 {
		t.Fatal("cpu delta")
	}
	instance = secret()
	advance()
	send("running", 50e9)
	if run("history").History[2].CPU != nil {
		t.Fatal("mixed instances")
	}
	advance()
	send("starting", 0)
	if got := run("history").History; got[len(got)-1].State != "unknown" {
		t.Fatal("startup must not pass")
	}
	count("incidents", 0)
	advance()
	send("unhealthy", 0)
	if got := run("history").History; got[len(got)-1].State != "bad" || got[len(got)-1].DockerState != "unhealthy" || got[len(got)-1].Text != "容器健康检查失败" {
		t.Fatal("missed failed health check")
	}
	count("incidents", 1)
	advance()
	send("exited", 0)
	count("incidents", 1)
	count("deliveries", 1)
	in.Target = run("catalog").Catalog.Events[0].ID
	run("ack")
	if _, e = db.manage("ack", sid, in); e != conflict {
		t.Fatal("ack replay")
	}
	advance()
	send("healthy", 0)
	count("deliveries", 2)
	if run("catalog").Catalog.Events[0].Phase != "resolved" {
		t.Fatal("missing recovery")
	}
	cpu = 95
	advance()
	send("running", 0)
	count("incidents", 1)
	advance()
	send("running", 0)
	count("incidents", 2)
	now = now.Add(90 * time.Second)
	for range 2 {
		if e = db.checkOffline(now.Unix()); e != nil {
			t.Fatal(e)
		}
	}
	count("incidents", 3)
	count("deliveries", 4)
	for _, n := range run("catalog").Catalog.Resources {
		if n.Latest.State != "unknown" {
			t.Fatal("offline state")
		}
	}
	beat()
	if e = db.checkOffline(now.Unix()); e != nil {
		t.Fatal(e)
	}
	count("deliveries", 5)
	// Reject insecure URLs before any network access and stop after three attempts.
	db.channels[space] = channels{Webhook: "http://localhost"}
	for _, delay := range []int{0, 30, 60} {
		now = now.Add(time.Duration(delay) * time.Second)
		db.deliver(context.Background())
	}
	var failed int
	if e := db.QueryRow("SELECT count(*) FROM deliveries WHERE status='failed' AND attempts=3").Scan(&failed); e != nil || failed != 5 {
		t.Fatal("retry limit", failed, e)
	}
	health := run("policy").Reliability
	if health.Failed != 5 || health.Checks < 1 || health.Estimate == 0 {
		t.Fatal("space health", health)
	}
	in.Target = web
	// A long series is sampled from the same space and stable key in time order.
	if _, e := db.Exec(db.fixtureSQL(`WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM seq WHERE i<1000)
		INSERT INTO samples SELECT ?,?,?-i*600,?-i*600,json_object('At',?-i*600,'State','ok') FROM seq`), space, web, now.Unix()-600, now.Unix()-600, now.Unix()-600); e != nil {
		t.Fatal(e)
	}
	for _, period := range []int64{1, 24, 168} {
		in.Revision = period
		points := run("history").History
		if len(points) == 0 || len(points) > 241 || points[0].At < now.Unix()-period*3600 {
			t.Fatal("history window", period, len(points))
		}
		for i := 1; i < len(points); i++ {
			if points[i].At <= points[i-1].At {
				t.Fatal("unordered history")
			}
		}
	}
	if err := db.Revoke(space, in.Host); err != nil {
		t.Fatal(err)
	}
	for _, n := range run("catalog").Catalog.Resources {
		if n.Latest.State != "unknown" || n.Latest.Text != "已撤销" {
			t.Fatal("revoked device still active")
		}
	}
	for _, event := range run("catalog").Catalog.Events {
		if event.Ended == 0 {
			t.Fatal("active after revoke")
		}
	}
	in.Title = "Another"
	in.Space = run("create").Space
	if other := run("policy").Reliability; other.Failed != 0 || other.Checks != 0 || other.Estimate != 0 || len(run("history").History) != 0 || len(run("notifications").Notify.Log) != 0 {
		t.Fatal("tenant leak")
	}
	if e = db.checkOffline(now.Add(8 * 24 * time.Hour).Unix()); e != nil {
		t.Fatal(e)
	}
	count("samples", 0)
}

func TestLocalTransports(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var msg map[string]string
		if r.Method != "POST" || r.URL.Path != "/botdemo/sendMessage" || json.NewDecoder(r.Body).Decode(&msg) != nil || msg["chat_id"] != "room" || msg["text"] != "恢复" {
			t.Error("telegram payload")
		}
		w.Write([]byte(`{"ok":true}`))
	}))
	defer server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	tr := server.Client().Transport.(*http.Transport).Clone()
	tr.TLSClientConfig.ServerName = "127.0.0.1"
	tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		if addr != "api.telegram.org:443" {
			return nil, invalid
		}
		return (&net.Dialer{}).DialContext(ctx, network, server.Listener.Addr().String())
	}
	c := channels{TelegramToken: "demo", TelegramChat: "room", From: "from@example.invalid", To: "to@example.invalid", User: "local", Password: "test"}
	if e := c.send(ctx, "telegram", "恢复", 1, &http.Client{Transport: tr}, new(bool)); e != nil {
		t.Fatal(e)
	}

	l, err := tls.Listen("tcp", "127.0.0.1:0", server.TLS.Clone())
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	c.SMTP = l.Addr().String()
	pool := x509.NewCertPool()
	pool.AddCert(server.Certificate())
	done := make(chan bool, 1)
	go func() {
		conn, e := l.Accept()
		if e != nil {
			return
		}
		defer conn.Close()
		conn.SetDeadline(time.Now().Add(5 * time.Second))
		s := textproto.NewConn(conn)
		s.PrintfLine("220 localhost")
		for _, step := range [][2]string{{"EHLO ", "250-localhost\r\n250 AUTH PLAIN"}, {"AUTH PLAIN ", "235 ok"}, {"MAIL FROM:<" + c.From + ">", "250 ok"}, {"RCPT TO:<" + c.To + ">", "250 ok"}, {"DATA", "354 continue"}} {
			line, e := s.ReadLine()
			if e != nil || !strings.HasPrefix(line, step[0]) {
				return
			}
			s.PrintfLine("%s", step[1])
		}
		b, e := s.ReadDotBytes()
		done <- e == nil && strings.Contains(string(b), "恢复")
		s.PrintfLine("250 ok")
	}()
	if e := c.email(ctx, "恢复", pool, false); e != nil || !<-done {
		t.Fatal("smtp", e)
	}
}

func TestNotificationQueue(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, e := contractStore(t, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	code, _ := db.OwnerCode("owner", "QA", false)
	sid, e := db.authenticate("login", "", input{Name: "owner", Password: secret(), Code: code})
	if e != nil {
		t.Fatal(e)
	}
	o, _ := db.manage("overview", sid, input{})
	receiver := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var msg struct {
			Message string
			ID      int64
		}
		if json.NewDecoder(r.Body).Decode(&msg) != nil || msg.Message != "Pascal Monitor · 测试通知" || msg.ID <= 0 {
			t.Error("invalid test delivery")
		}
		w.Header().Set("X-Pascal-Receipt", strconv.FormatInt(msg.ID, 10))
		w.WriteHeader(204)
	}))
	defer receiver.Close()
	original := http.DefaultTransport
	http.DefaultTransport = receiver.Client().Transport
	defer func() { http.DefaultTransport = original }()
	secretFile := filepath.Join(dir, "notifications.json")
	cfg, _ := json.Marshal(map[string]channels{o.Space: {Webhook: receiver.URL}})
	if e := os.WriteFile(secretFile, cfg, 0600); e != nil {
		t.Fatal(e)
	}
	if e := db.loadChannels(dir); e != nil {
		t.Fatal(e)
	}
	in := input{Space: o.Space, Target: "webhook"}
	test := func() {
		if _, err := db.manage("test-channel", sid, in); err != nil {
			t.Fatal(err)
		}
	}
	test()
	db.deliver(context.Background())
	test()
	in.Name = "off"
	if _, err := db.manage("channel", sid, in); err != nil {
		t.Fatal(err)
	}
	view, err := db.manage("notifications", sid, in)
	if err != nil || len(view.Notify.Log) != 2 || view.Notify.Log[0].Status != "cancelled" || view.Notify.Log[1].Status != "sent" || view.Notify.Log[1].Attempts != 1 || !view.Notify.Log[1].Receipt || view.Notify.Log[1].Accepted == 0 {
		t.Fatal("delivery log", err)
	}
	raw, _ := json.Marshal(view)
	if strings.Contains(string(raw), receiver.URL) {
		t.Fatal("endpoint exposed")
	}
}

func TestProbeAndChannels(t *testing.T) {
	days, latency := 2, 125
	p := webPoint(webprobe.Target{Kind: "http", Scheme: "https", Domain: "app.example"},
		webprobe.Result{Outcome: "http", Code: 503, MS: &latency, Days: &days}, fleetNow)
	applyThresholds(&p, defaults())
	if p.State != "bad" || !strings.Contains(p.Text, "503") || !strings.Contains(p.Text, "2 天") {
		t.Error("expiry hid HTTP failure", p.Text)
	}
	for _, s := range []string{"::1", "::ffff:127.0.0.1", "10.0.0.1", "169.254.169.254", "100.64.0.1", "fd00::1", "::", "224.0.0.1", "192.0.2.2", "2001:db8::1", "64:ff9b::1"} {
		if webprobe.PublicIP(netip.MustParseAddr(s)) {
			t.Fatal(s)
		}
	}
	var posts int
	receiver := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "POST" {
			var data struct {
				Message string
				ID      int64
			}
			if json.NewDecoder(r.Body).Decode(&data) != nil || data.Message != "告警" || data.ID != 9 {
				t.Error("bad body")
			}
			posts++
		}
		w.WriteHeader(200)
	}))
	defer receiver.Close()
	ctx := context.Background()
	c := channels{Webhook: receiver.URL}
	if c.send(ctx, "webhook", "告警", 9, receiver.Client(), new(bool)) != nil || posts != 1 {
		t.Fatal("webhook")
	}
}
