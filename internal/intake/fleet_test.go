package intake

import (
	"database/sql"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"
)

const fleetNow int64 = 1900000000

func fleetStore(t *testing.T) *Store {
	t.Helper()
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	db, err := contractStore(t, dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	db.now = func() time.Time { return time.Unix(fleetNow, 0) }
	_, err = db.Exec(`INSERT INTO accounts VALUES('owner','','',NULL,0),('reader','','',NULL,0);
 INSERT INTO spaces VALUES('a','A',0),('b','B',0);
 INSERT INTO members VALUES('a','owner','owner'),('a','reader','viewer'),('b','owner','owner');`)
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Exec(`INSERT INTO sessions VALUES(?,'owner',?),(?,'reader',?)`, digest("admin"), fleetNow+3600, digest("viewer"), fleetNow+3600)
	if err != nil {
		t.Fatal(err)
	}
	return db
}

func TestFleetMigrationAndRestore(t *testing.T) {
	dir := t.TempDir()
	if e := os.Chmod(dir, 0700); e != nil {
		t.Fatal(e)
	}
	file := filepath.Join(dir, "intake.sqlite")
	legacy, e := sql.Open("sqlite", file)
	if e != nil {
		t.Fatal(e)
	}
	defer legacy.Close()
	_, e = legacy.Exec(schema + consoleSchema + catalogSchema + taskSchema + monitorSchema + policySchema + workbenchSchema + stabilitySchema + `
INSERT INTO spaces VALUES('a','Shop',7);
INSERT INTO devices VALUES('a','old',NULL,1,1);
INSERT INTO scans VALUES('a','old',1,1,1,x'00',x'00');
INSERT INTO resources VALUES('a','app','old',1,'{"key":"app","kind":"site","name":"app.example"}');
INSERT INTO projects VALUES('a','shop','Shop');
INSERT INTO project_resources VALUES('a','shop','app');
INSERT INTO checks VALUES('a','app','http',60,0);
CREATE TABLE probes(guard INTEGER);`)
	if e != nil {
		t.Fatal(e)
	}
	// A conflicting table midway through the upgrade must leave v8 intact.
	if migrate(legacy) == nil {
		t.Fatal("expected rollback")
	}
	var v, n int
	if e = legacy.QueryRow("SELECT user_version,(SELECT count(*) FROM sqlite_schema WHERE name='host_profiles') FROM pragma_user_version").Scan(&v, &n); e != nil || v != 8 || n != 0 {
		t.Fatal("partial upgrade", v, n, e)
	}
	if _, e = legacy.Exec("DROP TABLE probes"); e != nil {
		t.Fatal(e)
	}
	if e = legacy.Close(); e != nil {
		t.Fatal(e)
	}
	if e = os.Chmod(file, 0600); e != nil {
		t.Fatal(e)
	}
	db, e := Open(dir)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	if e = db.loadKey(dir); e != nil {
		t.Fatal(e)
	}
	if _, e = db.Exec(`INSERT INTO host_profiles VALUES('a','old','west','["front"]');
INSERT INTO probes(space,name,title,serial,issuer,expires,credential,paired) VALUES('a','probe','east','sample','qa',0,x'01',1);
INSERT INTO probe_targets(space,name,resource) VALUES('a','probe','app');
INSERT INTO probe_samples VALUES('a','sample','app',2,'{"State":"ok","At":2}');`); e != nil {
		t.Fatal(e)
	}
	copyDir, dst := filepath.Join(dir, "copy"), filepath.Join(dir, "restored")
	if e = db.Backup(t.Context(), copyDir); e != nil {
		t.Fatal(e)
	}
	if e = Restore(copyDir, dst); e != nil {
		t.Fatal(e)
	}
	restored, e := Open(dst)
	if e != nil {
		t.Fatal(e)
	}
	defer restored.Close()
	tx, e := restored.Begin()
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback()
	c, e := readCatalog(tx, "a")
	if e != nil || c.Generation != 7 || len(c.Projects) != 1 || len(c.Resources) != 1 {
		t.Fatal("lost catalog", e)
	}
	if e = readStatus(tx, "a", c, 2); e != nil || len(c.Probes) != 1 || len(c.Resources[0].Vantages) != 1 || c.Resources[0].Vantages[0].Latest.State != "ok" {
		t.Fatal("lost external readings", e)
	}
	if e = tx.QueryRow("SELECT user_version,(SELECT count(*) FROM host_profiles WHERE group_name='west') FROM pragma_user_version").Scan(&v, &n); e != nil || v != 13 || n != 1 {
		t.Fatal("restored schema or labels", v, n, e)
	}
}

func TestFleetBatchAndScope(t *testing.T) {
	db := fleetStore(t)
	in := input{Space: "a", Hosts: []string{"west", "east"}, Group: "生产", Tags: []string{"入口", "华北"}}
	if _, err := db.manage("pair-hosts", "viewer", in); err != invalid {
		t.Fatal("viewer issued a batch", err)
	}
	out, err := db.manage("pair-hosts", "admin", in)
	if err != nil || len(out.Pairs) != 2 || out.Pairs[0].Host != "west" || out.Pairs[0].Code == out.Pairs[1].Code || out.Pairs[0].Expires != fleetNow+300 {
		t.Fatal("batch pairing", err)
	}
	if _, err := db.pair("east", out.Pairs[0].Code); err == nil {
		t.Fatal("wrong identity")
	}
	if _, err := db.pair("west", out.Pairs[0].Code); err != nil {
		t.Fatal(err)
	}
	if _, err := db.pair("west", out.Pairs[0].Code); err == nil {
		t.Fatal("replayed code")
	}
	get := func() []device {
		o, e := db.manage("overview", "viewer", input{Space: "a"})
		if e != nil || len(o.Pairs) != 0 || len(o.Devices) != 2 {
			t.Fatal("read-only overview", e)
		}
		return o.Devices
	}
	hosts := get()
	if hosts[0].State != "pending" || hosts[1].State != "paired" || hosts[0].Group != "生产" || !slices.Equal(hosts[1].Tags, in.Tags) {
		t.Fatal(hosts)
	}
	in.Hosts = []string{"north", "west"}
	if _, err := db.manage("pair-hosts", "admin", in); err != conflict {
		t.Fatal("partial batch accepted", err)
	}
	get()
	in.Hosts = []string{"west", "east"}
	in.Space = "b"
	if _, err := db.manage("profile-hosts", "admin", in); err != conflict {
		t.Fatal("cross-space profiles", err)
	}
	in.Space = "a"
	in.Group = "边缘"
	if _, err := db.manage("profile-hosts", "viewer", in); err != invalid {
		t.Fatal("viewer changed labels", err)
	}
	in.Tags = []string{"重复", "重复"}
	if _, err := db.manage("profile-hosts", "admin", in); err != badBody {
		t.Fatal("duplicate tags", err)
	}
	in.Tags = nil
	if _, err := db.manage("profile-hosts", "admin", in); err != nil {
		t.Fatal(err)
	}
	for _, d := range get() {
		if d.Group != "边缘" || len(d.Tags) != 0 {
			t.Fatal(d)
		}
	}
	in.Hosts = []string{"west", "west"}
	if _, err := db.manage("profile-hosts", "admin", in); err != badBody {
		t.Fatal("duplicate hosts", err)
	}
	in.Hosts = []string{"west", "ghost"}
	in.Group = "无效"
	if _, err := db.manage("profile-hosts", "admin", in); err != conflict || get()[1].Group != "边缘" {
		t.Fatal("partial change", err)
	}
	db.now = func() time.Time { return time.Unix(fleetNow+301, 0) }
	if _, err := db.manage("pair", "admin", input{Space: "a", Host: "east"}); err != nil {
		t.Fatal(err)
	}
	if get()[0].Group != "" {
		t.Fatal("old invitation labels reused")
	}
}
