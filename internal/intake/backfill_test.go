package intake

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestBackfillDoesNotRewriteLiveState(t *testing.T) {
	db := fleetStore(t)
	now := int64(fleetNow)
	db.now = func() time.Time { return time.Unix(now, 0) }
	in := input{Space: "a", Title: "Health"}
	manage := func(op string) overview {
		t.Helper()
		v, e := db.manage(op, "admin", in)
		if e != nil {
			t.Fatal(e)
		}
		return v
	}
	manage("project-create")
	c := manage("catalog").Catalog
	in.Name = c.Projects[0].ID
	in.Title = "Local ready"
	in.Operation = "health_http"
	in.Cursor = 500
	in.Revision = 180
	in.Generation = c.Generation
	tok := manage("job-create").Code
	send := func(body string) error { _, err := db.receipt(tok, strings.NewReader(body)); return err }
	start := now
	now += 3000
	live := fmt.Sprintf(`{"event":"sample","run":%d,"sample":{"Status":503,"MS":50}}`, now)
	if e := send(live); e != nil {
		t.Fatal(e)
	}
	before := manage("catalog").Catalog.Resources[0].Job
	batch := fmt.Sprintf(`{"event":"backfill","points":[{"run":%d,"sample":{"Status":200,"MS":800}},{"run":%d,"sample":{"Status":200,"MS":1}}]}`, start+60, now-30)
	for range 2 {
		if err := send(batch); err != nil {
			t.Fatal(err)
		}
	}
	after := manage("catalog").Catalog
	j := after.Resources[0].Job
	if j.Phase != "bad" || j.Due != before.Due || j.Updated != before.Updated || j.Beat != before.Beat || j.Backfilled != 2 || len(after.Events) == 0 || after.Events[0].Ended != 0 {
		t.Fatal(j)
	}
	in.Target = after.Resources[0].Key
	in.Revision = 1
	in.Operation = ""
	in.Cursor = 0
	ps := manage("history").History
	if len(ps) < 3 || ps[0].At != start+60 || ps[0].State != "warn" || ps[0].Job.Received != now {
		t.Fatal(ps)
	}
	in.Operation = "hour"
	in.Revision = 24
	agg := manage("history").History
	if agg[len(agg)-1].Job.Run != now {
		t.Fatal("old sample overwrote newest")
	}
	for _, body := range []string{
		fmt.Sprintf(`{"event":"backfill","points":[{"run":%d,"sample":{"MS":1,"Status":200}}]}`, now+1),
		fmt.Sprintf(`{"event":"backfill","points":[{"run":%d,"sample":{"Depth":3}}]}`, now-5),
		`{"event":"backfill","points":[]}`} {
		if send(body) == nil {
			t.Fatal("invalid batch")
		}
	}
	now += 30
	if err := send(fmt.Sprintf(`{"event":"sample","run":%d,"sample":{"Status":204,"MS":20}}`, now)); err != nil {
		t.Fatal(err)
	}
	if manage("catalog").Catalog.Resources[0].Job.Phase != "ok" {
		t.Fatal("live recovery")
	}
	// Simulate more than a week without writes. Only retained observations
	// may enter history, even when an acknowledgement must be repeated.
	now += 9 * 86400
	if err := send(fmt.Sprintf(`{"event":"sample","run":%d,"sample":{"Status":200,"MS":20}}`, now)); err != nil {
		t.Fatal(err)
	}
	retained := now - 3*86400
	batch = fmt.Sprintf(`{"event":"backfill","points":[{"run":%d,"sample":{"Status":200,"MS":10}},{"run":%d,"sample":{"Status":500,"MS":11}}]}`, now-8*86400, retained)
	for range 2 {
		if err := send(batch); err != nil {
			t.Fatal(err)
		}
	}
	var count int
	if err := db.QueryRow("SELECT count(*) FROM samples WHERE space=? AND resource=? AND at BETWEEN ? AND ?", "a", in.Target, now-8*86400, now-100).Scan(&count); err != nil || count != 1 {
		t.Fatal(err, count)
	}
	if err := db.QueryRow("SELECT count(*) FROM samples WHERE space='b' OR (space='a' AND at=? AND received<>?)", retained, now).Scan(&count); err != nil || count != 0 {
		t.Fatal(err, count)
	}
	if err := db.QueryRow("SELECT count(*) FROM incidents WHERE ended=0").Scan(&count); err != nil || count != 0 {
		t.Fatal(err, count)
	}
	if _, err := db.receipt(secret(), strings.NewReader(batch)); err == nil {
		t.Fatal("accepted unbound token")
	}
	if err := send(fmt.Sprintf(`{"event":"backfill","points":[{"run":%d,"sample":{"Status":200,"MS":10}},{"run":%d,"sample":{"Status":200,"MS":10}}]}`, retained+2, retained+1)); err == nil {
		t.Fatal("unordered batch")
	}
	if err := db.QueryRow("SELECT count(*) FROM samples WHERE at=?", retained+2).Scan(&count); err != nil || count != 0 {
		t.Fatal("partial commit")
	}

}
