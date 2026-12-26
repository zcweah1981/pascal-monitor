package intake

import "testing"

func TestDeviceHistory(t *testing.T) {
	db := fleetStore(t)
	_, e := db.Exec(`INSERT INTO devices VALUES('a','west',NULL,1,1),('b','west',NULL,1,1);
 INSERT INTO scans VALUES('a','west',1,123,1,'{}','{}'),('b','west',1,124,1,'{}','{}');`)
	if e != nil {
		t.Fatal(e)
	}
	in := input{Space: "a", Host: "west", Revision: 1, Target: "1/123"}
	for _, op := range []string{"clear-discovery", "delete-device"} {
		if _, e = db.manage(op, "viewer", in); e != invalid {
			t.Fatal(e)
		}
		wrong := in
		wrong.Space = "b"
		if _, e = db.manage(op, "admin", wrong); e != conflict {
			t.Fatal(e)
		}
	}
	if _, e = db.manage("clear-discovery", "admin", in); e != nil {
		t.Fatal(e)
	}
	if _, e = db.manage("delete-device", "admin", in); e != conflict {
		t.Fatal(e)
	}
	in.Revision = 0
	in.Target = "1/0"
	if _, e = db.manage("delete-device", "admin", in); e != nil {
		t.Fatal(e)
	}
	var n int
	if e = db.QueryRow("SELECT count(*) FROM scans WHERE workspace='b'").Scan(&n); e != nil || n != 1 {
		t.Fatal(n, e)
	}
}

func TestDeviceHistoryProtection(t *testing.T) {
	db := fleetStore(t)
	_, err := db.Exec(`INSERT INTO devices VALUES('a','west',NULL,1,1);
 INSERT INTO scans VALUES('a','west',1,123,1,'{}','{}');
 INSERT INTO resources VALUES('a','west/host','west',1,'{}');`)
	if err != nil {
		t.Fatal(err)
	}
	in := input{Space: "a", Host: "west", Revision: 1, Target: "1/123"}
	out, err := db.manage("overview", "admin", in)
	if err != nil || out.Devices[0].HistoryKey != "" {
		t.Fatal(err)
	}
	check := func() {
		for _, op := range []string{"delete-device", "clear-discovery"} {
			if _, err := db.manage(op, "admin", in); err != conflict {
				t.Fatal(op, err)
			}
		}
	}
	check()
	if _, err = db.Exec("DELETE FROM resources WHERE space='a'"); err != nil {
		t.Fatal(err)
	}
	pair, err := db.manage("rotate", "admin", in)
	if err != nil {
		t.Fatal(err)
	}
	check()
	if _, err = db.pair(in.Host, pair.Code); err != nil {
		t.Fatal(err)
	}
	in.Target = "1900000000/123"
	check()
}
