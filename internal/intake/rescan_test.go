package intake

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

func scanDevice(t *testing.T, db *Store, space, host string) (string, discovery.Snapshot) {
	t.Helper()
	code, err := db.Invite(space, host)
	if err != nil {
		t.Fatal(err)
	}
	token, err := db.pair(host, code)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.handle("heartbeat", token, nil); err != nil {
		t.Fatal(err)
	}
	return token, discovery.Snapshot{Version: 2, Host: host, Docker: "ok", Proxy: "ok", CollectedAt: db.now(), Services: []discovery.Service{
		{Name: "web", Instance: strings.Repeat("a", 64), State: "running", Project: "shop", Service: "web", Slot: 1, Networks: []string{"front", "back"}},
	}}
}

func scanDraft(t *testing.T, db *Store, token string, s discovery.Snapshot, generation int64) input {
	t.Helper()
	rev, err := db.save(token, s)
	if err != nil {
		t.Fatal(err)
	}
	draft := input{Space: "a", Host: s.Host, Revision: int64(rev), Generation: generation}
	g, err := discovery.Classify(s)
	if err != nil {
		t.Fatal(err)
	}
	for _, n := range g.Candidates {
		draft.Choices = append(draft.Choices, choice{Key: n.Key, Mode: "monitor", Projects: []string{"Store"}})
	}
	return draft
}

func previewScan(t *testing.T, db *Store, draft input) input {
	t.Helper()
	out, err := db.manage("preview", "admin", draft)
	if err != nil {
		t.Fatal(draft.Host, "preview", err)
	}
	return input{Space: draft.Space, Host: draft.Host, Revision: draft.Revision, PreviewID: out.Plan.ID}
}

func confirmScan(t *testing.T, db *Store, draft input) {
	t.Helper()
	out, err := db.manage("confirm", "admin", previewScan(t, db, draft))
	if err != nil || !out.Plan.Confirmed {
		t.Fatal(draft.Host, "confirm", err)
	}
}

func scanCount(t *testing.T, db *Store, want int, q string, args ...any) {
	t.Helper()
	var got int
	if err := db.QueryRow(q, args...).Scan(&got); err != nil || got != want {
		t.Fatalf("%s: got %d, want %d (%v)", q, got, want, err)
	}
}

func TestRescanKeepsCheckAndSampleWindow(t *testing.T) {
	db := fleetStore(t)
	token, s := scanDevice(t, db, "a", "west")
	s.Routes = []discovery.Route{{Domain: "shop.example", Proxy: "edge", Bindings: []discovery.Binding{{Upstream: "web"}}, Certificate: true}}
	confirmScan(t, db, scanDraft(t, db, token, s, 0))
	key := "west/compose/shop/web/1"
	if _, err := db.Exec(`INSERT INTO probes(space,name,title,serial,issuer,expires,credential,paired) VALUES('a','point','outside','probe','qa',0,'example',1);
 INSERT INTO probe_targets VALUES('a','point','west/site/shop.example','lease',777);`); err != nil {
		t.Fatal(err)
	}
	initial := s.Services[0].Instance
	now := fleetNow
	db.now = func() time.Time { return time.Unix(now, 0) }
	record := func(instance string, counter uint64) {
		t.Helper()
		tx, err := db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback()
		if err = db.record(tx, "a", key, point{At: now, State: "ok", Text: "running", Instance: instance, Counter: &counter}, now); err != nil {
			t.Fatal(err)
		}
		if err = tx.Commit(); err != nil {
			t.Fatal(err)
		}
	}
	record(initial, 1)
	now += 30
	record(initial, 1000000000)
	now += 12
	s.CollectedAt = db.now()
	s.Services[0].Instance = strings.Repeat("b", 64)
	confirmScan(t, db, scanDraft(t, db, token, s, 1))
	view, err := db.manage("catalog", "viewer", input{Space: "a"})
	if err != nil {
		t.Fatal(err)
	}
	var found bool
	for _, r := range view.Catalog.Resources {
		if r.Key != key {
			continue
		}
		found = true
		if r.Instance != s.Services[0].Instance || r.Latest == nil || r.Latest.Instance != initial || r.Latest.At != fleetNow+30 || r.Latest.CPU == nil {
			t.Fatalf("replacement reset the last measured point: %+v", r.Latest)
		}
	}
	if !found {
		t.Fatal("lost logical service")
	}
	scanCount(t, db, 5, "SELECT count(*) FROM checks WHERE since=?", fleetNow)
	scanCount(t, db, 1, "SELECT count(*) FROM probe_targets WHERE lease='lease' AND deadline=777")
	now += 18
	record(s.Services[0].Instance, 9000000000)
	now += 30
	record(s.Services[0].Instance, 12000000000)
	out, err := db.manage("history", "viewer", input{Space: "a", Target: key, Revision: 1})
	if err != nil || len(out.History) != 4 || out.History[2].CPU != nil || out.History[3].CPU == nil || *out.History[3].CPU != 10 {
		t.Fatalf("counter crossed an instance boundary: %+v %v", out.History, err)
	}
	scanCount(t, db, 2, "SELECT count(*) FROM topology_versions")
	scanCount(t, db, 1, "SELECT count(*) FROM resources WHERE key=?", key)
	// Explicitly disabling then re-enabling must start a fresh check.
	now++
	s.CollectedAt = db.now()
	draft := scanDraft(t, db, token, s, 2)
	for i, v := range draft.Choices {
		if v.Key == key {
			draft.Choices[i].Mode = "record"
		}
	}
	confirmScan(t, db, draft)
	now++
	s.CollectedAt = db.now()
	confirmScan(t, db, scanDraft(t, db, token, s, 3))
	scanCount(t, db, 1, "SELECT count(*) FROM checks WHERE resource=? AND since=?", key, now)
	scanCount(t, db, 4, "SELECT count(*) FROM samples WHERE resource=?", key)
}

func TestRescanOrderDoesNotCreateRevisions(t *testing.T) {
	db := fleetStore(t)
	token, s := scanDevice(t, db, "a", "west")
	s.Version, s.Systemd, s.Units = 4, "ok", []string{"worker.service", "api.service"}
	s.Services = append(s.Services, discovery.Service{Name: "edge", Instance: "x", State: "running", Networks: []string{"front"}})
	s.Routes = []discovery.Route{{Domain: "a.example", Proxy: "edge", Bindings: []discovery.Binding{{Upstream: "web"}, {Upstream: "other", Conditional: true}}}, {Domain: "b.example", Proxy: "edge", Bindings: []discovery.Binding{{Upstream: "web"}}}}
	if _, err := db.save(token, s); err != nil {
		t.Fatal(err)
	}
	s.Services[0].Networks = []string{"back", "front"}
	s.Services[0], s.Services[1] = s.Services[1], s.Services[0]
	s.Units[0], s.Units[1] = s.Units[1], s.Units[0]
	bindings := s.Routes[0].Bindings
	bindings[0], bindings[1] = bindings[1], bindings[0]
	s.Routes[0], s.Routes[1] = s.Routes[1], s.Routes[0]
	for i := range 2 {
		s.CollectedAt = db.now().Add(time.Duration(i) * time.Second)
		if rev, err := db.save(token, s); err != nil || rev != 1 {
			t.Fatalf("permutation changed revision: %d %v", rev, err)
		}
	}
	s.CollectedAt = s.CollectedAt.Add(time.Second)
	s.Services[1].Instance = "updated"
	if rev, err := db.save(token, s); err != nil || rev != 2 {
		t.Fatal("real change missed", rev, err)
	}
}

func TestConcurrentHostImports(t *testing.T) {
	db := fleetStore(t)
	var plans []input
	for i := range 8 {
		token, s := scanDevice(t, db, "a", fmt.Sprintf("host-%02d", i))
		plans = append(plans, previewScan(t, db, scanDraft(t, db, token, s, 0)))
	}
	// Contention includes a second SQLite connection, not only the Go connection pool.
	other, err := contractStore(t, db.dir)
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	other.now = db.now
	start := make(chan struct{})
	results := make(chan error, len(plans)*2)
	for _, plan := range plans {
		for _, store := range []*Store{db, other} {
			go func() {
				<-start
				out, e := store.manage("confirm", "admin", plan)
				if e == nil && (out.Plan == nil || !out.Plan.Confirmed) {
					e = fmt.Errorf("missing receipt")
				}
				results <- e
			}()
		}
	}
	close(start)
	var failed int
	for range cap(results) {
		if e := <-results; e != nil {
			failed++
		}
	}
	if failed != 0 {
		t.Fatalf("%d independent imports/replays failed", failed)
	}
	for table, want := range map[string]int{"projects": 1, "resources": 16, "checks": 16, "project_resources": 16, "topology_versions": 8} {
		scanCount(t, db, want, "SELECT count(*) FROM "+table)
	}
	scanCount(t, db, 8, "SELECT count(*) FROM audit WHERE action='confirm'")
	scanCount(t, db, 8, "SELECT generation FROM spaces WHERE id='a'")
	if !db.postgres && db.QueryRow("PRAGMA foreign_key_check").Scan(new(string)) != sql.ErrNoRows {
		t.Fatal("foreign key violation")
	}
}

func TestRescanSignal(t *testing.T) {
	db := fleetStore(t)
	now := fleetNow
	db.now = func() time.Time { return time.Unix(now, 500_000_000) }
	a, s := scanDevice(t, db, "a", "west")
	b, _ := scanDevice(t, db, "b", "west")
	other, _ := scanDevice(t, db, "a", "east")
	if _, err := db.save(a, s); err != nil {
		t.Fatal(err)
	}
	issue := func(actor string, want error, hosts ...string) {
		t.Helper()
		if _, err := db.manage("rescan", actor, input{Space: "a", Hosts: hosts}); err != want {
			t.Fatalf("request got %v, want %v", err, want)
		}
	}
	signal := func(token string, want bool) {
		t.Helper()
		v, err := db.handle("heartbeat", token, nil)
		if err != nil {
			t.Fatal(err)
		}
		reply, ok := v.(map[string]bool)
		if !ok || !reply["ok"] || reply["rescan"] != want {
			t.Fatalf("rescan %v, want %v", reply, want)
		}
	}
	issue("viewer", invalid, "west")
	issue("admin", badBody, "west", "west")
	issue("admin", conflict, "west", "absent")
	signal(a, false)
	now += 5
	issue("admin", nil, "west", "east")
	issue("admin", nil, "west")
	scanCount(t, db, 2, "SELECT count(*) FROM audit WHERE action='rescan'")
	signal(b, false)
	signal(a, true)
	signal(other, true)
	if _, err := db.save(a, s); err != nil {
		t.Fatal(err)
	}
	// A periodic upload captured earlier in the same second can arrive late.
	s.CollectedAt = db.now().Add(-200 * time.Millisecond)
	if _, err := db.save(a, s); err != nil {
		t.Fatal(err)
	}
	signal(a, true)
	s.CollectedAt = db.now()
	if rev, err := db.save(a, s); err != nil || rev != 1 {
		t.Fatal("identical fresh scan", rev, err)
	}
	signal(a, false)
	now += 121
	signal(other, false)
	issue("admin", conflict, "west")
	signal(a, false)
	issue("admin", nil, "west")
	signal(a, true)
	if err := db.Revoke("a", "west"); err != nil {
		t.Fatal(err)
	}
	issue("admin", conflict, "west")
	newIdentity, _ := scanDevice(t, db, "a", "west")
	signal(newIdentity, false)
}

func TestImportBarriers(t *testing.T) {
	db := fleetStore(t)
	token, s := scanDevice(t, db, "a", "west")
	draft := scanDraft(t, db, token, s, 0)
	first := previewScan(t, db, draft)
	other, osnap := scanDevice(t, db, "a", "east")
	otherDraft := scanDraft(t, db, other, osnap, 0)
	confirmScan(t, db, otherDraft)
	second := previewScan(t, db, draft)
	if _, e := db.manage("confirm", "admin", first); e != nil {
		t.Fatal(e)
	}
	if _, e := db.manage("confirm", "admin", second); e != conflict {
		t.Fatal("same host conflicting commit", e)
	}
	if _, e := db.manage("preview", "admin", draft); e != conflict {
		t.Fatal("stale decision", e)
	}
	fresh, third := scanDevice(t, db, "a", "north")
	in := scanDraft(t, db, fresh, third, 2)
	pending := previewScan(t, db, in)
	policy := defaults()
	policy.Interval = 15
	if _, e := db.manage("save-policy", "admin", input{Space: "a", Policy: &policy}); e != nil {
		t.Fatal(e)
	}
	if _, e := db.manage("confirm", "admin", pending); e != conflict {
		t.Fatal("overrode a policy edit", e)
	}
	in.Generation = 3
	pending = previewScan(t, db, in)
	if err := db.Revoke("a", "north"); err != nil {
		t.Fatal(err)
	}
	_, _ = scanDevice(t, db, "a", "north")
	if _, e := db.manage("confirm", "admin", pending); e != conflict {
		t.Fatal("stale preview survived credential rotation", e)
	}
	scanCount(t, db, 4, "SELECT count(*) FROM resources")
}

func TestReplacementEvidenceAndHistory(t *testing.T) {
	db := fleetStore(t)
	token, s := scanDevice(t, db, "a", "west")
	in := scanDraft(t, db, token, s, 0)
	confirmScan(t, db, in)
	now := fleetNow
	db.now = func() time.Time { return time.Unix(now, 0) }
	target := input{Space: "a", Target: "west/compose/shop/web/1"}
	old := s.Services[0].Instance
	// A replacement can be sampled before it is in a confirmed topology.
	for i, id := range []string{old, old, "", strings.Repeat("b", 64), strings.Repeat("b", 64), old} {
		now += 30
		tx, e := db.Begin()
		if e != nil {
			t.Fatal(e)
		}
		p := point{At: now, Instance: id, State: "ok", Text: "running"}
		if id == "" {
			p.State, p.Text = "unknown", "no access"
		}
		if e = db.record(tx, "a", target.Target, p, now); e != nil {
			tx.Rollback()
			t.Fatal(e)
		}
		if e = tx.Commit(); e != nil {
			t.Fatal(e)
		}
		if i == 3 {
			s.Services[0].Instance = id
			s.CollectedAt = db.now()
			confirmScan(t, db, scanDraft(t, db, token, s, 1))
		}
	}
	if plain, e := db.manage("resource", "viewer", target); e != nil || len(plain.Asset.Instances) > 0 {
		t.Fatal("unexpected history read", e)
	}
	target.Operation = "instances"
	view, e := db.manage("resource", "viewer", target)
	if e != nil {
		t.Fatal(e)
	}
	v := view.Asset
	if len(v.Instances) != 3 || v.Instances[0].Instance != old || v.Instances[1].Count != 2 || v.Instances[1].First != fleetNow+120 || v.Instances[1].Last != fleetNow+150 || v.Instances[2].Count != 2 {
		t.Fatalf("instance history merged replacement or inferred an unknown id: %+v", v)
	}
	target.Space = "b"
	if _, e = db.manage("resource", "admin", target); e != conflict {
		t.Fatal("cross-space instance data", e)
	}
}

func TestConfirmPreservesRescanDecisions(t *testing.T) {
	db := fleetStore(t)
	token, s := scanDevice(t, db, "a", "west")
	s.Services = append(s.Services, discovery.Service{Name: "tool", Instance: "x", Project: "shop", Service: "tool", Slot: 1, State: "running"})
	draft := scanDraft(t, db, token, s, 0)
	for i, c := range draft.Choices {
		if strings.Contains(c.Key, "/tool/") {
			draft.Choices[i].Mode = "ignore"
		}
		if strings.Contains(c.Key, "/web/") {
			draft.Choices[i].Projects = []string{"Manual"}
			draft.Choices[i].Mode = "record"
		}
	}
	confirmScan(t, db, draft)
	s.CollectedAt = s.CollectedAt.Add(time.Second)
	s.Services = append(s.Services, discovery.Service{Name: "later", Instance: "y", Project: "shop", Service: "later", Slot: 1, State: "running"})
	draft = scanDraft(t, db, token, s, 1)
	for i, c := range draft.Choices {
		if !strings.HasSuffix(c.Key, "/host") {
			draft.Choices[i].Mode = "defer"
		}
	}
	confirmScan(t, db, draft)
	view, err := db.manage("catalog", "viewer", input{Space: "a"})
	if err != nil || len(view.Catalog.Resources) != 2 || len(view.Catalog.Ignored) != 1 || view.Catalog.Ignored[0] != "west/compose/shop/tool/1" || len(view.Catalog.Resources[0].Checks) != 0 || view.Catalog.Resources[0].Projects[0] != "Manual" {
		t.Fatal("changed selection on deferral", err)
	}
	// Permission loss cannot remove existing checks or infer disappearance.
	s.Docker, s.Proxy, s.Services = "denied", "unchecked", nil
	s.CollectedAt = s.CollectedAt.Add(time.Second)
	confirmScan(t, db, scanDraft(t, db, token, s, 2))
	scanCount(t, db, 2, "SELECT count(*) FROM resources")
	scanCount(t, db, 1, "SELECT count(*) FROM ignored")
	scanCount(t, db, 1, "SELECT count(*) FROM checks")
}

func TestRollupAcrossReplacement(t *testing.T) {
	var a aggregate
	var counter uint64 = 7
	cpu := 12.5
	first := point{Instance: "a", CPU: &cpu, Restarts: &counter, Counter: &counter, State: "ok"}
	a.add(first)
	a.add(first)
	if a.point().Instance != "a" {
		t.Fatal("lost single-instance evidence")
	}
	a.add(point{State: "unknown"})
	a.add(point{Instance: "b", Restarts: &counter, Counter: &counter, State: "ok"})
	raw, _ := json.Marshal(a)
	var restored aggregate
	if e := json.Unmarshal(raw, &restored); e != nil {
		t.Fatal(e)
	}
	restored.add(first)
	p := restored.point()
	if p.Instance != "" || p.Restarts != nil || p.Counter != nil || p.CPU == nil || *p.CPU != cpu {
		t.Fatal("mixed rollup attributed to a single instance", p)
	}
	// Legacy aggregate rows have no reliable identity for multi-sample buckets.
	if (aggregate{Samples: 2, Last: first}).point().Instance != "" {
		t.Fatal("invented legacy instance")
	}
}

func TestMissingContainerGraceAndRecovery(t *testing.T) {
	db := fleetStore(t)
	token, s := scanDevice(t, db, "a", "west")
	confirmScan(t, db, scanDraft(t, db, token, s, 0))
	key := "west/compose/shop/web/1"
	for i, state := range []string{"bad", "unknown", "bad", "bad", "unknown", "ok"} {
		now := fleetNow + int64(i*30)
		tx, e := db.Begin()
		if e != nil {
			t.Fatal(e)
		}
		p := point{At: now, State: state, Text: "未发现容器"}
		if state == "unknown" {
			p.Text = "读取受限"
		}
		if state == "ok" {
			p.Instance = strings.Repeat("b", 64)
			p.Text = "运行中"
		}
		if e = db.record(tx, "a", key, p, now); e != nil {
			tx.Rollback()
			t.Fatal(e)
		}
		if e = tx.Commit(); e != nil {
			t.Fatal(e)
		}
		open := 0
		if i == 3 || i == 4 {
			open = 1
		}
		scanCount(t, db, open, "SELECT count(*) FROM incidents WHERE resource=? AND ended=0", key)
	}
	scanCount(t, db, 1, "SELECT count(*) FROM incidents WHERE resource=? AND phase='resolved'", key)
}

func TestRescanMigrationAndRestore(t *testing.T) {
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, "intake.sqlite")
	legacy, err := sql.Open("sqlite", file)
	if err != nil {
		t.Fatal(err)
	}
	defer legacy.Close()
	_, err = legacy.Exec(schema + consoleSchema + catalogSchema + taskSchema + monitorSchema + policySchema + workbenchSchema + stabilitySchema + fleetSchema + probeSchema + `
 INSERT INTO spaces VALUES('a','Store',5);
 INSERT INTO devices VALUES('a','west',x'01',5,6),('a','east',x'02',1,6);
 INSERT INTO scans VALUES('a','west',1,1,3,x'00',x'00'),('a','east',1,1,3,x'00',x'00');
 INSERT INTO imports VALUES('a','done','user','east',1,4,20,4,'{}'),('a','draft','user','west',1,5,20,NULL,'{}');
 CREATE TABLE scan_requests(guard INTEGER);`)
	if err != nil {
		t.Fatal(err)
	}
	if err = migrate(legacy); err == nil {
		t.Fatal("expected migration collision")
	}
	var version, added int
	if err = legacy.QueryRow("SELECT user_version,(SELECT count(*) FROM pragma_table_info('imports') WHERE name='applied') FROM pragma_user_version").Scan(&version, &added); err != nil || version != 9 || added != 0 {
		t.Fatal("partial upgrade", version, added, err)
	}
	if _, err = legacy.Exec("DROP TABLE scan_requests"); err != nil {
		t.Fatal(err)
	}
	if err = legacy.Close(); err != nil {
		t.Fatal(err)
	}
	if err = os.Chmod(file, 0600); err != nil {
		t.Fatal(err)
	}
	db, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	scanCount(t, db, 1, "SELECT count(*) FROM scan_requests WHERE host='west' AND awaiting=1")
	scanCount(t, db, 0, "SELECT count(*) FROM scan_requests WHERE host='east'")
	scanCount(t, db, 0, "SELECT count(*) FROM imports WHERE id='draft' AND expires>0")
	if err = db.loadKey(dir); err != nil {
		t.Fatal(err)
	}
	copyDir, dst := filepath.Join(dir, "backup"), filepath.Join(dir, "restored")
	if err = db.Backup(t.Context(), copyDir); err != nil {
		t.Fatal(err)
	}
	if err = Restore(copyDir, dst); err != nil {
		t.Fatal(err)
	}
	restored, err := Open(dst)
	if err != nil {
		t.Fatal(err)
	}
	defer restored.Close()
	scanCount(t, restored, 19, "PRAGMA user_version")
	scanCount(t, restored, 1, "SELECT count(*) FROM imports WHERE id='done' AND confirmed=4 AND applied IS NULL")
	scanCount(t, restored, 1, "SELECT count(*) FROM scan_requests WHERE host='west' AND awaiting=1")
	scanCount(t, restored, 0, "SELECT count(*) FROM pragma_foreign_key_check")
}

func TestRescanPendingAndIgnoreOnly(t *testing.T) {
	db := fleetStore(t)
	token, s := scanDevice(t, db, "a", "west")
	draft := scanDraft(t, db, token, s, 0)
	confirmScan(t, db, draft)
	s.Services = append(s.Services, discovery.Service{Name: "tool", Instance: "x", State: "running"})
	s.CollectedAt = s.CollectedAt.Add(time.Second)
	draft = scanDraft(t, db, token, s, 1)
	for i, c := range draft.Choices {
		if strings.Contains(c.Key, "/instance/") {
			draft.Choices[i].Mode = "ignore"
		} else {
			draft.Choices[i].Mode = "defer"
		}
	}
	pending := previewScan(t, db, draft)
	if _, e := db.manage("rescan", "admin", input{Space: "a", Hosts: []string{"west"}}); e != nil {
		t.Fatal(e)
	}
	if _, e := db.manage("confirm", "admin", pending); e != conflict {
		t.Fatal("review while awaiting a rescan", e)
	}
	s.CollectedAt = s.CollectedAt.Add(time.Second)
	if _, e := db.save(token, s); e != nil {
		t.Fatal(e)
	}
	if _, e := db.manage("confirm", "admin", pending); e != nil {
		t.Fatal(e)
	}
	scanCount(t, db, 1, "SELECT count(*) FROM ignored")
	scanCount(t, db, 2, "SELECT count(*) FROM checks")
	scanCount(t, db, 1, "SELECT count(*) FROM topology_versions")
}

func TestUnlabelledContainerNeedsFreshSecondScan(t *testing.T) {
	db := fleetStore(t)
	token, s := scanDevice(t, db, "a", "west")
	s.Services = append(s.Services, discovery.Service{Name: "temporary", Instance: "temp", State: "running"})
	for i := 0; i < 3; i++ {
		if i == 2 {
			s.CollectedAt = s.CollectedAt.Add(time.Second)
		}
		rev, err := db.save(token, s)
		if err != nil {
			t.Fatal(err)
		}
		var b []byte
		if err = db.QueryRow("SELECT topology FROM scans WHERE workspace='a' AND host='west' AND revision=?", rev).Scan(&b); err != nil {
			t.Fatal(err)
		}
		var g discovery.Preview
		if err = json.Unmarshal(b, &g); err != nil {
			t.Fatal(err)
		}
		found := false
		for _, n := range g.Candidates {
			if n.Instance == "temp" {
				found = true
				if n.FirstSeen != (i < 2) {
					t.Fatal(i, n)
				}
			}
		}
		if !found {
			t.Fatal("missing container")
		}
	}
}
