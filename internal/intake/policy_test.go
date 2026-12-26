package intake

import (
	"bytes"
	"context"

	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"testing"
)

func TestPolicyAndSuppression(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, e := contractStore(t, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	if e = db.loadKey(dir); e != nil {
		t.Fatal(e)
	}
	tx, e := db.Begin()
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback()
	exec := func(s string, args ...any) {
		t.Helper()
		if _, e := tx.Exec(s, args...); e != nil {
			t.Fatal(e)
		}
	}
	exec(`INSERT INTO spaces VALUES('a','QA',0);INSERT INTO accounts VALUES('admin','','{}',NULL,0);
 INSERT INTO devices VALUES('a','dev',NULL,1,1);
 INSERT INTO scans VALUES('a','dev',1,1,1,'{}','{}');
 INSERT INTO resources VALUES('a','web','dev',1,'{}'),('a','proxy','dev',1,'{}');
 INSERT INTO dependencies VALUES('a','web','proxy','proof');
 INSERT INTO checks VALUES('a','proxy','container',30,0),('a','web','container',30,0);`)
	o := &overview{Space: "a", User: "admin"}
	p := defaults()
	now := int64(1900000000)
	p.Start = now - 1
	p.End = now + 120
	p.Repeat = 1
	p.Interval = 15
	p.Failures = 2
	p.Recoveries = 2
	p.Pressure = 1
	p.MaxRows = 10000
	p.CPU = 50
	if e := db.policyAction(tx, o, "save-policy", input{Policy: &p, Name: "confirm-retention"}, now); e != nil {
		t.Fatal(e)
	}
	bad := p
	bad.RawDays = 1
	if e := db.policyAction(tx, o, "save-policy", input{Policy: &bad}, now); e != conflict {
		t.Fatal("retention approval")
	}
	bad = p
	bad.Failures = 0
	if e := db.policyAction(tx, o, "save-policy", input{Policy: &bad}, now); e != badBody {
		t.Fatal("invalid policy")
	}
	in := input{Target: "webhook", Destination: &channels{Webhook: "https://notify.example.org/hidden-test-value"}}
	if e := db.saveDestination(tx, o, "save-destination", in, now); e != nil {
		t.Fatal(e)
	}
	var b []byte
	if e := tx.QueryRow("SELECT sealed FROM destinations").Scan(&b); e != nil || bytes.Contains(b, []byte("hidden-test-value")) {
		t.Fatal("cleartext stored")
	}
	cfg, custom, e := db.destination(tx, "a", "webhook")
	if e != nil || !custom || cfg.Webhook != in.Destination.Webhook {
		t.Fatal("destination")
	}
	exec("INSERT INTO subscriptions VALUES('a','webhook')")
	count := func(table string, want int) {
		t.Helper()
		var n int
		if e := tx.QueryRow("SELECT count(*) FROM " + table).Scan(&n); e != nil || n != want {
			t.Fatal(table, n, want, e)
		}
	}
	record := func(key, state string, delta int64, cpu *float64) {
		t.Helper()
		if e := db.record(tx, "a", key, point{At: now + delta, State: state, Text: state, CPU: cpu}, now+delta); e != nil {
			t.Fatal(e)
		}
	}
	record("web", "bad", 0, nil)
	count("incidents", 0)
	record("web", "bad", 15, nil)
	count("incidents", 1)
	cpu := 60.0
	record("proxy", "ok", 15, &cpu)
	count("incidents", 2)
	count("deliveries", 0)
	count("aggregates", 6)
	check := func(n int64) {
		if e := reminders(tx, now+n); e != nil {
			t.Fatal(e)
		}
	}
	check(119)
	count("deliveries", 0)
	check(121)
	count("deliveries", 1)
	var id string
	if e := tx.QueryRow("SELECT id FROM incidents LIMIT 1").Scan(&id); e != nil {
		t.Fatal(e)
	}
	if e := db.monitorAction(tx, o, "mute", input{Target: id, Revision: 1}, now+130); e != nil {
		t.Fatal(e)
	}
	check(185)
	count("deliveries", 1)
	check(191)
	count("deliveries", 2)
	record("proxy", "ok", 195, nil)
	record("proxy", "ok", 210, nil)
	count("deliveries", 2)
	record("web", "ok", 210, nil)
	record("web", "ok", 225, nil)
	count("deliveries", 3)
	if e = sampleHistory(tx, o, input{Revision: 720, Operation: "hour", Target: "proxy"}, now+230); e != nil || len(o.History) == 0 || o.History[0].CPU == nil || *o.History[0].CPU != 60 {
		t.Fatal("rollup", e)
	}
	if e = db.prune(tx, now+9*86400); e != nil {
		t.Fatal(e)
	}
	count("samples", 0)
	count("aggregates WHERE period=60", 0)
	count("aggregates WHERE period=3600", 2)
	exec("UPDATE checks SET kind='dns' WHERE resource='web'")
	exec("INSERT INTO registrations VALUES('a','web','example.com',?,?)", now, now+50*86400)
	p.Domain = 60
	if e := db.policyAction(tx, o, "save-policy", input{Policy: &p}, now); e != nil {
		t.Fatal(e)
	}
	count("incidents WHERE rule='expiry' AND ended=0", 1)
	p.Domain = 30
	if e := db.policyAction(tx, o, "save-policy", input{Policy: &p}, now+1); e != nil {
		t.Fatal(e)
	}
	count("incidents WHERE rule='expiry' AND phase='resolved'", 1)
	if e = db.prune(tx, now+200*86400); e != nil {
		t.Fatal(e)
	}
	count("aggregates", 2)
	o.History = nil
	if err := sampleHistory(tx, o, input{Operation: "day", Revision: 8760, Target: "proxy"}, now+200*86400); err != nil || len(o.History) != 1 || o.History[0].CPU == nil || *o.History[0].CPU != 60 {
		t.Fatal("daily retention", err)
	}
	if e = db.prune(tx, now+366*86400); e != nil {
		t.Fatal(e)
	}
	count("aggregates", 0)
	count("incidents", 0)
	exec("WITH RECURSIVE seq(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM seq WHERE i<10008) INSERT INTO samples SELECT 'a','web',?+i,?+i,'{}' FROM seq", now, now)
	if e := db.prune(tx, now+11000); e != nil {
		t.Fatal(e)
	}
	count("samples", 10000)
	var earliest int64
	if e := tx.QueryRow("SELECT min(at) FROM samples").Scan(&earliest); e != nil || earliest != now+9 {
		t.Fatal("oldest rows retained")
	}
}

type localRDAP struct{ raw string }

func (r localRDAP) RoundTrip(req *http.Request) (*http.Response, error) {
	w := httptest.NewRecorder()
	if req.URL.Path != "/domain/example.co.uk" {
		return nil, invalid
	}
	fmt.Fprint(w, r.raw)
	return w.Result(), nil
}
func TestRegistrationAndBots(t *testing.T) {
	if registeredName("docs.example.co.uk") != "example.co.uk" || registeredName("localhost") != "" {
		t.Fatal("domain")
	}
	c := &http.Client{Transport: localRDAP{`{"ldhName":"EXAMPLE.CO.UK","events":[{"eventAction":"expiration","eventDate":"2031-01-01T00:00:00Z"}]}`}}
	r := registration{Checked: 1, Expires: lookupExpiry(context.Background(), c, "https://rdap.example.org", "example.co.uk")}
	if r.Expires == 0 {
		t.Fatal("missing expiry")
	}
	r.Checked = r.Expires - 100
	r.describe(r.Checked, 30)
	if r.State != "bad" {
		t.Fatal(r)
	}
	r.describe(r.Checked+3*86400, 30)
	if r.State != "unknown" {
		t.Fatal(r)
	}
	for _, endpoint := range []string{"http://public.example/path", "https://127.0.0.1", "https://user:pass@host.example/", "https://notify.example:1234"} {
		if validEndpoint("webhook", channels{Webhook: endpoint}) {
			t.Fatal("unsafe URL")
		}
	}
	for _, k := range []string{"wecom", "feishu"} {
		srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var payload map[string]any
			if json.NewDecoder(r.Body).Decode(&payload) != nil {
				t.Error("bad json")
			}
			if k == "wecom" && payload["msgtype"] != "text" || k == "feishu" && payload["msg_type"] != "text" {
				t.Error("bad bot payload")
			}
			if r.URL.Path == "/fail" {
				fmt.Fprint(w, `{"errcode":1,"code":1}`)
				return
			}
			fmt.Fprint(w, `{"errcode":0,"code":0}`)
		}))
		defer srv.Close()
		for _, path := range []string{"", "/fail"} {
			endpoint, _ := url.JoinPath(srv.URL, path)
			cfg := channels{WeCom: endpoint, Feishu: endpoint}
			if e := cfg.send(context.Background(), k, "测试", 1, srv.Client(), new(bool)); (e != nil) != (path != "") {
				t.Fatal(k, e)
			}
		}
	}
}

func TestDomainRegistrationCoverage(t *testing.T) {
	db := probeStore(t)
	now := int64(fleetNow)
	dns := func(state string) {
		raw, _ := json.Marshal(point{At: now, State: state, Text: "DNS " + state})
		if _, err := db.Exec("INSERT INTO samples VALUES('a','dns',?,?,?) ON CONFLICT(space,resource,at) DO UPDATE SET payload=excluded.payload", now, now, raw); err != nil {
			t.Fatal(err)
		}
	}
	check := func(want, dnsState string) {
		t.Helper()
		o, err := db.manage("catalog", "viewer", input{Space: "a", Operation: "daily"})
		if err != nil {
			t.Fatal(err)
		}
		for _, n := range o.Catalog.Resources {
			if n.Key != "dns" {
				continue
			}
			if n.Latest == nil || n.DNS == nil || n.Latest.State != want || n.DNS.State != dnsState {
				t.Fatalf("want %s DNS %s, got %+v %+v", want, dnsState, n.Latest, n.DNS)
			}
			return
		}
		t.Fatal("domain missing")
	}
	dns("ok")
	check("unknown", "ok")
	for _, tc := range []struct {
		checked, expires int64
		want             string
	}{
		{now, 0, "unknown"}, {now - 172801, now + 90*86400, "unknown"}, {now + 1, now + 90*86400, "unknown"},
		{now, now + 90*86400, "ok"}, {now, now + 3600, "bad"}, {now, now - 1, "bad"},
	} {
		if _, err := db.Exec("INSERT INTO registrations VALUES('a','dns','app.example',?,?) ON CONFLICT(space,resource) DO UPDATE SET checked=excluded.checked,expires=excluded.expires", tc.checked, tc.expires); err != nil {
			t.Fatal(err)
		}
		check(tc.want, "ok")
	}
	dns("bad")
	check("bad", "bad")
	if _, err := db.Exec("DELETE FROM registrations WHERE space='a'"); err != nil {
		t.Fatal(err)
	}
	check("bad", "bad")
}

func TestDomainMilestoneReminders(t *testing.T) {
	db := probeStore(t)
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, e := tx.Exec(q, args...); e != nil {
			t.Fatal(e)
		}
	}
	const day = int64(86400)
	end := int64(fleetNow) + 10*day
	exec("INSERT INTO subscriptions VALUES('a','webhook')")
	exec("INSERT INTO policies VALUES('a',?)", []byte(`{"Repeat":1,"DomainMilestones":true}`))
	exec("INSERT INTO registrations VALUES('a','dns','app.example',?,?)", fleetNow, end)
	if e := db.evaluateDomains(tx, "a", defaults(), fleetNow); e != nil {
		t.Fatal(e)
	}
	check := func(now int64, want int) {
		t.Helper()
		if e := reminders(tx, now); e != nil {
			t.Fatal(e)
		}
		var count, groups int
		if e := tx.QueryRow("SELECT count(*),count(DISTINCT cluster) FROM deliveries WHERE space='a'").Scan(&count, &groups); e != nil || count != want || groups != 1 {
			t.Fatalf("time %d deliveries %d want %d groups %d err %v", now, count, want, groups, e)
		}
	}
	check(fleetNow+61, 1)
	check(end-7*day, 1) // stale registration cannot trigger reminders
	exec("UPDATE registrations SET checked=?", end-7*day+5)
	check(end-7*day+5, 2)
	check(end-7*day+65, 2)
	exec("UPDATE registrations SET checked=?", end-3*day)
	exec("UPDATE incidents SET muted=?", end-3*day+60)
	check(end-3*day, 2)
	check(end-3*day+60, 3)
	exec("UPDATE registrations SET checked=?", end-day)
	check(end-day, 4)
	check(end, 5)
	check(end+60, 5)
	var body string
	if e := tx.QueryRow("SELECT body FROM deliveries ORDER BY created DESC LIMIT 1").Scan(&body); e != nil || body != "提醒 · dns · app.example · 域名已到期" {
		t.Fatal(body, e)
	}
	exec("UPDATE registrations SET expires=?,checked=?", end+365*day, end+120)
	if e := db.evaluateDomains(tx, "a", defaults(), end+120); e != nil {
		t.Fatal(e)
	}
	check(end+120, 6)

	// A second cycle spans two thresholds during maintenance, then is acknowledged.
	next := end + 20*day
	exec("UPDATE registrations SET expires=?,checked=?", next, end+10*day)
	if e := db.evaluateDomains(tx, "a", defaults(), end+10*day); e != nil {
		t.Fatal(e)
	}
	exec("UPDATE policies SET config=?", []byte(fmt.Sprintf(`{"DomainMilestones":true,"Start":%d,"End":%d}`, next-8*day, next-2*day)))
	exec("UPDATE registrations SET checked=?", next-3*day)
	for _, at := range []int64{next - 3*day, next - 2*day, next - 2*day + 1} {
		if e := reminders(tx, at); e != nil {
			t.Fatal(e)
		}
	}
	exec("UPDATE incidents SET phase='ack' WHERE ended=0")
	exec("UPDATE registrations SET checked=?", next)
	if e := reminders(tx, next); e != nil {
		t.Fatal(e)
	}
	var count int
	if e := tx.QueryRow("SELECT count(*) FROM deliveries WHERE created>=?", end+10*day).Scan(&count); e != nil || count != 2 {
		t.Fatal("maintenance or acknowledgement", count, e)
	}
}
