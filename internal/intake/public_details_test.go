package intake

import (
	"github.com/zcweah1981/pascal-monitor/internal/webprobe"
	"net/http"
	"testing"
)

func TestDomainDetails(t *testing.T) {
	var meta publicDetails
	c := &http.Client{Transport: localRDAP{`{"ldhName":"example.co.uk","entities":[{"roles":["registrant"],"vcardArray":["vcard",[["fn",{},"text","Private"]]]},{"roles":["registrar"],"vcardArray":["vcard",[["fn",{},"text","Example Registrar"]]]}],"events":[{"eventAction":"expiration","eventDate":"2030-02-01T00:00:00Z"},{"eventAction":"registration","eventDate":"2020-02-01T00:00:00Z"}]}`}}
	if lookupExpiry(t.Context(), c, "https://rdap.example.org", "example.co.uk", &meta) == 0 || meta.Registrar != "Example Registrar" || meta.Registered == 0 || registeredName("tenant.vercel.app") != "" {
		t.Fatal(meta)
	}
}
func TestPublicChecksIsolation(t *testing.T) {
	db := fleetStore(t)
	call := func(op string, in input) overview {
		t.Helper()
		o, e := db.manage(op, "admin", in)
		if e != nil {
			t.Fatal(op, e)
		}
		return o
	}
	add := func(kind string, opt webprobe.Options) {
		t.Helper()
		o := call("web-preview", input{Space: "a", Target: "https://site.example", Operation: kind, Standalone: true, Generation: call("catalog", input{Space: "a"}).Catalog.Generation, WebCheck: &webCheckSpec{Options: opt}})
		ticket := input{Space: "a", PreviewID: o.Plan.ID}
		call("web-confirm", ticket)
		call("web-confirm", ticket)
	}
	add("certificate", webprobe.Options{Port: 443})
	add("certificate", webprobe.Options{Port: 8443})
	add("certificate", webprobe.Options{Port: 8443})
	add("domain", webprobe.Options{Record: "A", Expected: "1.1.1.1"})
	scanCount(t, db, 3, "SELECT count(*) FROM checks")
	scanCount(t, db, 1, "SELECT count(*) FROM checks WHERE resource='@web/certificate/site.example:8443'")
	key := "@web/domain/site.example"
	var interval int64
	if e := db.QueryRow("SELECT seconds FROM checks WHERE resource=?", key).Scan(&interval); e != nil {
		t.Fatal(e)
	}
	for j, outcome := range []string{"dns-ok", "dns-ok", "mismatch", "mismatch", "dns-ok"} {
		at := fleetNow + int64(j)*interval
		addr := "1.1.1.1"
		if j == 0 || outcome == "mismatch" {
			addr = "8.8.8.8"
		}
		p := webPoint(webprobe.Target{Kind: "dns"}, webprobe.Result{Outcome: outcome, Answers: []string{addr}}, at)
		tx, e := db.Begin()
		if e != nil {
			t.Fatal(e)
		}
		if e = db.record(tx, "a", key, p, at); e != nil {
			tx.Rollback()
			t.Fatal(e)
		}
		last, e := lastPoint(tx, "a", key, 0)
		if e != nil {
			tx.Rollback()
			t.Fatal(e)
		}
		if e = tx.Commit(); e != nil {
			t.Fatal(e)
		}
		if j == 1 && last.ChangedAt != at {
			t.Fatal("unreported rotation")
		}
		want := 0
		if j == 3 {
			want = 1
		}
		scanCount(t, db, want, "SELECT count(*) FROM incidents WHERE ended=0")
	}
	scanCount(t, db, 1, "SELECT count(*) FROM incidents WHERE ended>0")
}
