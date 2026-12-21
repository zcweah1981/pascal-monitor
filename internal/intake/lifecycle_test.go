package intake

import (
	"bytes"
	"encoding/json"
	"sync"
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/operations"
)

func TestDormantResourceIsOnlyAReviewHint(t *testing.T) {
	db := fleetStore(t)
	token, s := scanDevice(t, db, "a", "west")
	confirmScan(t, db, scanDraft(t, db, token, s, 0))
	if _, e := db.Exec("UPDATE sessions SET expires=expires+345600"); e != nil {
		t.Fatal(e)
	}
	now := fleetNow
	db.now = func() time.Time { return time.Unix(now, 0) }
	check := func(age int64, want bool) {
		t.Helper()
		now = fleetNow + age
		o, e := db.manage("overview", "viewer", input{Space: "a"})
		if e != nil || len(o.Devices) != 1 || o.Devices[0].Dormant != want || o.Devices[0].Monitored != 2 {
			t.Fatal("dormant", age, e, o.Devices)
		}
	}
	check(86399, false)
	check(86400, true)
	check(3*86400, true)
	if _, e := db.handle("heartbeat", token, nil); e != nil {
		t.Fatal(e)
	}
	check(3*86400+10, false)
	if e := db.Revoke("a", "west"); e != nil {
		t.Fatal(e)
	}
	check(3*86400+11, true)
	scanCount(t, db, 0, "SELECT count(*) FROM resource_lifecycle")
	scanCount(t, db, 2, "SELECT count(*) FROM active_resources")
}

func TestConcurrentArchivePreservesSharedHistory(t *testing.T) {
	db := fleetStore(t)
	token, s := scanDevice(t, db, "a", "west")
	draft := scanDraft(t, db, token, s, 0)
	for i := range draft.Choices {
		draft.Choices[i].Projects = []string{"A", "B"}
	}
	confirmScan(t, db, draft)
	key := "west/compose/shop/web/1"
	if _, e := db.Exec(`INSERT INTO incidents(id,space,resource,rule,message,opened,cluster) VALUES('i','a','west/compose/shop/web/1','state','down',1900000001,'u');
 INSERT INTO deliveries(space,channel,body,created,due,cluster) VALUES('a','hook','sample',1900000002,1900000060,'u')`); e != nil {
		t.Fatal(e)
	}
	db.now = func() time.Time { return time.Unix(fleetNow+80, 0) }
	in := input{Operation: "archive", Space: "a", Target: key, Generation: 1}
	p, e := db.manage("lifecycle-preview", "admin", in)
	if e != nil || p.Impact.Projects != 2 {
		t.Fatal(e)
	}
	in.Digest = p.Impact.Digest
	other, e := contractStore(t, db.dir)
	if e != nil {
		t.Fatal(e)
	}
	defer other.Close()
	other.now = db.now
	var wg sync.WaitGroup
	results := make(chan error, 2)
	for _, handle := range []*Store{db, other} {
		wg.Add(1)
		go func() { defer wg.Done(); _, err := handle.manage("lifecycle-confirm", "admin", in); results <- err }()
	}
	wg.Wait()
	a, b := <-results, <-results
	if !(a == nil && b == conflict || a == conflict && b == nil) {
		t.Fatal(a, b)
	}
	scanCount(t, db, 1, "SELECT count(*) FROM deliveries WHERE status='cancelled'")
	scanCount(t, db, 1, "SELECT count(*) FROM audit WHERE action='resource-archive'")
	v, e := db.manage("catalog", "viewer", input{Space: "a"})
	if e != nil || len(v.Catalog.Inactive) != 1 || v.Catalog.Inactive[0].Lifecycle.Actor != "" {
		t.Fatal("private audit", e)
	}
	for _, project := range v.Catalog.Projects {
		o, e := db.manage("workbench", "viewer", input{Space: "a", Target: project.ID, Revision: 1})
		if e != nil || len(o.Board.Timeline) != 2 {
			t.Fatal("missing closure in project timeline", e)
		}
		if _, ok := o.Board.Effective[key]; ok {
			t.Fatal("archived policy still active")
		}
	}
}

func TestLifecycleIsolationAndReclaim(t *testing.T) {
	db := fleetStore(t)
	token, s := scanDevice(t, db, "a", "west")
	key := "west/compose/shop/web/1"
	draft := scanDraft(t, db, token, s, 0)
	confirmScan(t, db, draft)
	draft.Generation = 1
	old := previewScan(t, db, draft)
	if _, e := db.Exec(`INSERT INTO incidents(id,space,resource,rule,message,opened) VALUES('i','a','west/compose/shop/web/1','state','offline',1900000000);
 INSERT INTO samples VALUES('a','west/compose/shop/web/1',1900000000,1900000000,'{"At":1900000000,"State":"bad"}');
 INSERT INTO scoped_policies VALUES('a','resource','west/compose/shop/web/1','{}')`); e != nil {
		t.Fatal(e)
	}
	action := input{Space: "a", Target: key, Operation: "archive", Generation: 1}
	fail := func(op, user string, in input, want error) {
		t.Helper()
		if _, e := db.manage(op, user, in); e != want {
			t.Fatalf("%s %s: got %v want %v", op, user, e, want)
		}
	}
	fail("lifecycle-preview", "viewer", action, invalid)
	fail("lifecycle-confirm", "admin", action, conflict)
	other := action
	other.Space = "b"
	other.Generation = 0
	fail("lifecycle-preview", "admin", other, conflict)
	if _, e := db.Exec("UPDATE members SET role='admin' WHERE name='reader'"); e != nil {
		t.Fatal(e)
	}
	plan, e := db.manage("lifecycle-preview", "viewer", action)
	if e != nil || plan.Impact.Checks != 1 || plan.Impact.OpenEvents != 1 || plan.Impact.Projects != 1 {
		t.Fatal(e, plan.Impact)
	}
	action.Digest = plan.Impact.Digest
	fail("lifecycle-confirm", "admin", action, conflict)
	fail("lifecycle-confirm", "viewer", action, nil)
	fail("lifecycle-confirm", "viewer", action, conflict)
	fail("confirm", "admin", old, conflict)
	scanCount(t, db, 1, "SELECT count(*) FROM incidents WHERE ended>0 AND phase='disabled'")
	scanCount(t, db, 0, "SELECT count(*) FROM checks WHERE resource=?", key)
	scanCount(t, db, 1, "SELECT count(*) FROM scoped_policies")
	scanCount(t, db, 2, "SELECT count(*) FROM topology_versions")
	cat, e := db.manage("catalog", "admin", input{Space: "a"})
	if e != nil || len(cat.Catalog.Resources) != 1 || len(cat.Catalog.Inactive) != 1 || cat.Catalog.Inactive[0].Lifecycle.Status != "archived" {
		t.Fatal("archive not isolated", e)
	}
	v, e := db.manage("overview", "admin", input{Space: "a"})
	if e != nil || v.Devices[0].Resources != 1 || v.Devices[0].Monitored != 1 {
		t.Fatal("active counts", e)
	}
	draft.Generation = 2
	fail("preview", "admin", draft, conflict)
	for i, c := range draft.Choices {
		draft.Choices[i].Reactivate = c.Key == key
	}
	fail("preview", "admin", draft, conflict)
	// A new observation of exactly the same instance may reuse its revision.
	now := fleetNow + 45
	db.now = func() time.Time { return time.Unix(now, 0) }
	s.CollectedAt = db.now()
	if _, e = db.save(token, s); e != nil {
		t.Fatal(e)
	}
	restore := previewScan(t, db, draft)
	now += 91
	fail("confirm", "admin", restore, conflict)
	if _, e = db.handle("heartbeat", token, nil); e != nil {
		t.Fatal(e)
	}
	fail("confirm", "admin", restore, nil)
	scanCount(t, db, 1, "SELECT count(*) FROM checks WHERE resource=? AND since>=?", key, now)
	scanCount(t, db, 0, "SELECT count(*) FROM resource_lifecycle")
	scanCount(t, db, 1, "SELECT count(*) FROM audit WHERE action='resource-reactivate'")
	// An in-flight reading from the paused interval must not become the
	// first current observation when the old logical key is re-enabled.
	stale, _ := json.Marshal(operations.Health{Version: secret(), Arch: "amd64", At: now - 10,
		Containers: map[string]agent.Reading{key: {State: "exited", Instance: s.Services[0].Instance}}})
	if _, e = db.handle("health", token, bytes.NewReader(stale)); e != nil {
		t.Fatal(e)
	}
	scanCount(t, db, 1, "SELECT count(*) FROM samples WHERE resource=?", key)
	action.Generation = 3
	change := func() {
		t.Helper()
		p, e := db.manage("lifecycle-preview", "admin", action)
		if e != nil {
			t.Fatal(e)
		}
		action.Digest = p.Impact.Digest
		fail("lifecycle-confirm", "admin", action, nil)
		action.Generation++
	}
	change()
	action.Operation = "remove"
	fail("lifecycle-preview", "viewer", action, invalid)
	change()
	scanCount(t, db, 0, "SELECT count(*) FROM project_resources WHERE resource=?", key)
	scanCount(t, db, 0, "SELECT count(*) FROM scoped_policies")
	scanCount(t, db, 1, "SELECT count(*) FROM resource_lifecycle WHERE status='removed'")
	scanCount(t, db, 1, "SELECT count(*) FROM samples WHERE resource=?", key)
	history, e := db.manage("history", "viewer", input{Space: "a", Target: key, Revision: 1})
	if e != nil || len(history.History) != 1 {
		t.Fatal("lost history", e)
	}
	now += 2
	s.CollectedAt = db.now()
	if _, e = db.save(token, s); e != nil {
		t.Fatal(e)
	}
	draft.Generation = 5
	fail("preview", "viewer", draft, invalid)
	confirmScan(t, db, draft)
	scanCount(t, db, 1, "SELECT count(*) FROM resources WHERE key=?", key)
	scanCount(t, db, 1, "SELECT count(*) FROM samples WHERE resource=?", key)
}

func TestLifecycleProbeLeaseAndChangedImpact(t *testing.T) {
	db := probeStore(t)
	_, e := db.manage("probe-invite", "admin", input{Space: "a", Host: "edge", Title: "Outside", Resources: []string{"site"}})
	if e != nil {
		t.Fatal(e)
	}
	if _, e = db.Exec("UPDATE probe_targets SET lease='late', deadline=444"); e != nil {
		t.Fatal(e)
	}
	in := input{Space: "a", Target: "site", Operation: "archive"}
	p, e := db.manage("lifecycle-preview", "admin", in)
	if e != nil || p.Impact.Probes != 1 {
		t.Fatal("preview", e)
	}
	in.Digest = p.Impact.Digest
	if _, e = db.Exec("INSERT INTO incidents(id,space,resource,rule,message,opened) VALUES('i','a','site','http','slow',1)"); e != nil {
		t.Fatal(e)
	}
	if _, e = db.manage("lifecycle-confirm", "admin", in); e != conflict {
		t.Fatal("outdated impact", e)
	}
	for _, op := range []string{"archive", "remove"} {
		in.Operation = op
		p, e = db.manage("lifecycle-preview", "admin", in)
		if e != nil {
			t.Fatal(e)
		}
		in.Digest = p.Impact.Digest
		if _, e = db.manage("lifecycle-confirm", "admin", in); e != nil {
			t.Fatal(e)
		}
		if _, e = db.manage("catalog", "admin", input{Space: "a"}); e != nil {
			t.Fatal(e)
		}
		scanCount(t, db, 0, "SELECT count(*) FROM probe_targets WHERE lease IS NOT NULL")
		in.Generation++
	}
	scanCount(t, db, 0, "SELECT count(*) FROM probe_targets")
}

// Advance the store clock only. Daily rollups outlive raw data, including
// after reopening the database and rediscovering an archived logical key.
func TestArchiveRetentionAcrossRestart(t *testing.T) {
	db := fleetStore(t)
	token, snap := scanDevice(t, db, "a", "west")
	draft := scanDraft(t, db, token, snap, 0)
	confirmScan(t, db, draft)
	const key = "west/compose/shop/web/1"
	now := fleetNow
	db.now = func() time.Time { return time.Unix(now, 0) }
	report := func() {
		t.Helper()
		if _, e := db.handle("heartbeat", token, nil); e != nil {
			t.Fatal(e)
		}
		body, _ := json.Marshal(operations.Health{Version: secret(), Arch: "amd64", At: now,
			Containers: map[string]agent.Reading{key: {State: "running", Instance: snap.Services[0].Instance}}})
		if _, e := db.handle("health", token, bytes.NewReader(body)); e != nil {
			t.Fatal(e)
		}
	}
	report()
	in := input{Operation: "archive", Space: "a", Generation: 1, Target: key}
	p, err := db.manage("lifecycle-preview", "admin", in)
	if err != nil {
		t.Fatal(err)
	}
	in.Digest = p.Impact.Digest
	if _, err = db.manage("lifecycle-confirm", "admin", in); err != nil {
		t.Fatal(err)
	}
	for day := 1; day <= 8; day++ {
		now += 86400
		report()
		if err = db.checkOffline(now); err != nil {
			t.Fatal(err)
		}
	}
	dir := db.dir
	if err = db.Close(); err != nil {
		t.Fatal(err)
	}
	db, err = contractStore(t, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.now = func() time.Time { return time.Unix(now, 0) }
	scanCount(t, db, 0, "SELECT count(*) FROM samples WHERE resource=?", key)
	scanCount(t, db, 0, "SELECT count(*) FROM checks WHERE resource=?", key)
	scanCount(t, db, 1, "SELECT count(*) FROM resource_lifecycle WHERE resource=?", key)
	if _, err = db.Exec("UPDATE sessions SET expires=?", now+3600); err != nil {
		t.Fatal(err)
	}
	history := func(n int) {
		t.Helper()
		out, e := db.manage("history", "viewer", input{Space: "a", Target: key, Operation: "day", Revision: 720})
		if e != nil || len(out.History) != n || out.History[0].State != "ok" {
			t.Fatal("missing rollup or invented sample during archive", e, len(out.History))
		}
	}
	history(1)
	snap.CollectedAt = db.now()
	draft = scanDraft(t, db, token, snap, 2)
	for i, c := range draft.Choices {
		draft.Choices[i].Reactivate = c.Key == key
	}
	confirmScan(t, db, draft)
	report()
	history(2)
	scanCount(t, db, 1, "SELECT count(*) FROM samples WHERE resource=?", key)
}
