//go:build pascal_integration

package intake

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/webprobe"
)

func TestSiteFailureJourney(t *testing.T) {
	db := fleetStore(t)
	now := fleetNow
	db.now = func() time.Time { return time.Unix(now, 0) }
	var phase atomic.Int32
	origin := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/ready" {
			switch phase.Load() {
			case 1:
				fmt.Fprint(w, "private body")
				return
			case 2:
				w.WriteHeader(503)
				return
			case 3:
				<-r.Context().Done()
				return
			}
		}
		fmt.Fprint(w, "ready")
	}))
	defer origin.Close()
	type delivery struct {
		ID      int64
		Message string
	}
	got := make(chan delivery, 8)
	receiver := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var d delivery
		if json.NewDecoder(r.Body).Decode(&d) != nil || d.ID < 1 {
			w.WriteHeader(400)
			return
		}
		got <- d
		w.Header().Set("X-Pascal-Receipt", fmt.Sprint(d.ID))
		w.WriteHeader(204)
	}))
	defer receiver.Close()
	original := http.DefaultTransport
	http.DefaultTransport = receiver.Client().Transport
	defer func() { http.DefaultTransport = original }()
	db.channels = map[string]channels{"a": {Webhook: receiver.URL}}
	call := func(op string, in input) overview {
		t.Helper()
		in.Space = "a"
		o, err := db.manage(op, "admin", in)
		if err != nil {
			t.Fatal(op, err)
		}
		return o
	}
	cat := func() *catalog { return call("catalog", input{Operation: "daily"}).Catalog }
	call("project-create", input{Title: "Site"})
	project := cat().Projects[0].ID
	in := input{Name: project, Target: "https://shop.example/ready", Generation: cat().Generation}
	preview := call("web-preview", in).Plan
	if len(cat().Resources) != 0 {
		t.Fatal("preview activated checks")
	}
	call("web-confirm", input{PreviewID: preview.ID})
	var key string
	for _, r := range cat().Resources {
		if r.Kind == "site" {
			key = r.Key
		}
	}
	rule := httpAssertion{Status: 200, Contains: "ready"}
	call("assertion", input{Target: key, Assertion: &rule, Generation: cat().Generation})
	call("test-channel", input{Target: "webhook"})
	call("channel", input{Target: "webhook", Name: "on"})
	check := func(prefix string) {
		t.Helper()
		db.deliver(context.Background())
		if prefix != "" {
			select {
			case d := <-got:
				if !strings.HasPrefix(d.Message, prefix) || strings.Contains(d.Message, "private body") {
					t.Fatal("unexpected notification")
				}
			default:
				t.Fatal("missing", prefix)
			}
		}
		if len(got) != 0 {
			t.Fatal("duplicate notification")
		}
	}
	check("Pascal Monitor")
	var id string
	var received []int64
	const timeoutDelay = 9
	for i, reason := range []string{"断言通过", "内容断言失败", "503", "超时", "断言通过"} {
		phase.Store(int32(i))
		now += 301
		if root := webprobe.MeasureTestOrigin(t.Context(), origin, "/", rule); root.Outcome != "matched" {
			t.Fatal("root", root)
		}
		ctx, cancel := context.WithTimeout(t.Context(), 400*time.Millisecond)
		r := webprobe.MeasureTestOrigin(ctx, origin, "/ready", rule)
		cancel()
		started := now
		if i == 3 {
			// The timeout belongs to the request start but is known only on receipt.
			now += timeoutDelay
		}
		received = append(received, now)
		p := webPoint(webprobe.Target{Kind: "http", Scheme: "https", Domain: "shop.example"}, r, started)
		if !strings.Contains(p.Text, reason) {
			t.Fatal(i, p.Text)
		}
		tx, err := db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		if err = db.record(tx, "a", key, p, now); err != nil {
			tx.Rollback()
			t.Fatal(err)
		}
		if err = tx.Commit(); err != nil {
			t.Fatal(err)
		}
		check([]string{"", "告警", "", "", "恢复"}[i])
		c := cat()
		if i == 1 {
			if len(c.Events) != 1 {
				t.Fatal("expected one incident")
			}
			id = c.Events[0].ID
			call("ack", input{Target: id})
		}
		if i == 2 || i == 3 {
			if len(c.Events) != 1 || c.Events[0].ID != id || c.Events[0].Phase != "ack" {
				t.Fatal("reopened incident")
			}
		}
	}
	c := call("catalog", input{}).Catalog
	if len(c.Events) != 1 || c.Events[0].ID != id || c.Events[0].Ended != now {
		t.Fatal("recovery")
	}
	for i, code := range []int{200, 200, 503, 0, 200} {
		at := received[i]
		if i == 3 {
			before := call("workbench", input{Target: project, Revision: 1, Cursor: at - 1}).Board
			if prev := before.Frame[key]; prev.At >= at-timeoutDelay || strings.Contains(prev.Text, "超时") {
				t.Fatal("replay exposed timeout before receipt", prev)
			}
		}
		b := call("workbench", input{Target: project, Revision: 1, Cursor: at}).Board
		p := b.Frame[key]
		if i == 3 && (p.At != at-timeoutDelay || !strings.Contains(p.Text, "超时")) {
			t.Fatal("missing timeout on receipt", p)
		}
		if p.Code != code || p.At == 0 || (p.State == "bad") != (i > 0 && i < 4) {
			t.Fatal(i, p)
		}
	}
	scanCount(t, db, 3, "SELECT count(*) FROM deliveries WHERE receipt=1 AND accepted>0")

	// Same website, separate renewals. Exercise the real outbox and TLS receiver
	// with synthetic expiry dates, even when dependency grouping is enabled.
	policy := defaults()
	policy.Merge, policy.DomainMilestones, policy.TLSMilestones = true, true, true
	call("save-policy", input{Policy: &policy})
	keys := map[string]string{}
	for _, n := range cat().Resources {
		keys[n.Kind] = n.Key
	}
	const day = 86400
	for i, days := range []int{10, 10, 90, 90} {
		now += day
		tx, err := db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		if i%2 == 0 {
			_, err = tx.Exec("INSERT INTO registrations VALUES('a',?,'shop.example',?,?) ON CONFLICT(space,resource) DO UPDATE SET checked=excluded.checked,expires=excluded.expires", keys["domain"], now, now+int64(days)*day)
			if err == nil {
				err = db.evaluateDomains(tx, "a", policy, now)
			}
		} else {
			err = db.record(tx, "a", keys["certificate"], point{State: "ok", Text: fmt.Sprintf("证书剩余 %d 天", days), Days: &days, At: now, TLSExpires: now + int64(days)*day}, now)
		}
		if err != nil {
			tx.Rollback()
			t.Fatal(err)
		}
		if err = tx.Commit(); err != nil {
			t.Fatal(err)
		}
		check([]string{"告警", "告警", "恢复", "恢复"}[i])
		scanCount(t, db, []int{1, 2, 1, 0}[i], "SELECT count(*) FROM incidents WHERE ended=0 AND rule IN ('expiry','tls-expiry')")
	}
	scanCount(t, db, 7, "SELECT count(*) FROM deliveries WHERE receipt=1 AND accepted>0")
	var interval int64
	if err := db.QueryRow("SELECT seconds FROM checks WHERE space='a' AND resource=?", keys["domain"]).Scan(&interval); err != nil {
		t.Fatal(err)
	}
	for j, outcome := range []string{"mismatch", "mismatch", "dns-ok"} {
		now += interval
		p := webPoint(webprobe.Target{Kind: "dns"}, webprobe.Result{Outcome: outcome}, now)
		tx, err := db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		if err := db.record(tx, "a", keys["domain"], p, now); err != nil {
			tx.Rollback()
			t.Fatal(err)
		}
		if err := tx.Commit(); err != nil {
			t.Fatal(err)
		}
		check([]string{"", "告警", "恢复"}[j])
	}
	scanCount(t, db, 9, "SELECT count(*) FROM deliveries WHERE receipt=1 AND accepted>0")
}
