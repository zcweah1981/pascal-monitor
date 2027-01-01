package intake

import (
	"os"
	"testing"
)

func TestPressureAndNodeWindow(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, e := contractStore(t, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	tx, e := db.Begin()
	if e != nil {
		t.Fatal(e)
	}
	defer tx.Rollback()
	_, e = tx.Exec(`INSERT INTO spaces VALUES('a','QA',0);INSERT INTO accounts VALUES('admin','','{}',NULL,0);
 INSERT INTO devices VALUES('a','dev',NULL,1,1);
 INSERT INTO scans VALUES('a','dev',1,1,1,'{}','{}');
 INSERT INTO resources VALUES('a','web','dev',1,'{}'),('a','proxy','dev',1,'{}'),('a','site','dev',1,'{}');
 INSERT INTO projects VALUES('a','one','A'),('a','two','B');
 INSERT INTO project_resources VALUES('a','one','web'),('a','two','web'),('a','two','proxy'),('a','one','site');
 INSERT INTO dependencies VALUES('a','site','proxy','route:p/n/x'),('a','proxy','web','route:p/n/y');
 INSERT INTO checks VALUES('a','proxy','container',30,0),('a','web','container',30,0),('a','site','http',300,0);`)
	if e != nil {
		t.Fatal(e)
	}
	o := &overview{Space: "a", User: "admin"}
	now := int64(1900000000)
	if _, err := tx.Exec(db.fixtureSQL(`UPDATE resources SET node=json_object('key',key,'kind','container','name',key)`)); err != nil {
		t.Fatal(err)
	}
	if err := captureVersions(tx, "a", "confirm", now); err != nil {
		t.Fatal(err)
	}
	save := func(name, key string, g int64, v overrides, want error) {
		t.Helper()
		op := "project"
		if key != "" {
			op = "resource"
		}
		if err := db.saveScope(tx, o, input{Operation: op, Name: name, Target: key, Generation: g, Overrides: v}, now); err != want {
			t.Fatalf("scope %v want %v", err, want)
		}
	}
	save("one", "", 0, overrides{"WindowStart": int(now), "WindowEnd": int(now + 60)}, badBody)
	save("one", "web", 0, overrides{"WindowStart": int(now)}, badBody)
	save("one", "web", 0, overrides{"WindowStart": int(now), "WindowEnd": int(now + 32*86400)}, badBody)
	save("one", "web", 0, overrides{"Margin": 21}, badBody)
	save("one", "web", 0, overrides{"WindowStart": int(now), "WindowEnd": int(now + 120), "Margin": 5, "Recoveries": 2}, nil)
	if _, e = tx.Exec("INSERT INTO subscriptions VALUES('a','webhook')"); e != nil {
		t.Fatal(e)
	}
	count := func(open, deliver int) {
		t.Helper()
		var n, m int
		if err := tx.QueryRow("SELECT (SELECT count(*) FROM incidents WHERE ended=0),(SELECT count(*) FROM deliveries)").Scan(&n, &m); err != nil || n != open || m != deliver {
			t.Fatal(n, m, err)
		}
	}
	sample := func(dt int64, v float64) {
		t.Helper()
		if err := db.record(tx, "a", "web", point{At: now + dt, State: "ok", Memory: &v}, now+dt); err != nil {
			t.Fatal(err)
		}
	}
	sample(0, 92)
	sample(30, 93)
	count(1, 0)
	if err := db.incident(tx, "a", "proxy", "check", true, "unrelated outage", now+32); err != nil {
		t.Fatal(err)
	}
	count(2, 1)
	if err := db.incident(tx, "a", "proxy", "check", false, "ok", now+40); err != nil {
		t.Fatal(err)
	}
	count(1, 2)
	sample(60, 89)
	sample(90, 88)
	if err := reminders(tx, now+119); err != nil {
		t.Fatal(err)
	}
	count(1, 2)
	if err := reminders(tx, now+120); err != nil {
		t.Fatal(err)
	}
	count(1, 3)
	sample(120, 84)
	sample(150, 87)
	sample(180, 83)
	count(1, 3)
	sample(210, 84)
	count(0, 4)
	sample(240, 89)
	sample(270, 89)
	count(0, 4)
	save("one", "web", 1, overrides{"WindowStart": int(now + 300), "WindowEnd": int(now + 420)}, nil)
	sample(300, 91)
	sample(330, 91)
	sample(360, 89)
	if err := reminders(tx, now+430); err != nil {
		t.Fatal(err)
	}
	count(0, 4)

	// Only a previously delivered pressure alert can defer a recurrence.
	save("one", "web", 2, overrides{"Cooldown": 61}, badBody)
	save("one", "web", 2, overrides{"Cooldown": 5}, nil)
	if _, err := tx.Exec("UPDATE deliveries SET status='sent'"); err != nil {
		t.Fatal(err)
	}
	sample(450, 91)
	sample(480, 92)
	count(1, 4)
	sample(510, 89)
	count(0, 4)
	sample(540, 92)
	sample(570, 92)
	count(1, 5)
	if _, err := tx.Exec("UPDATE deliveries SET status='sent'"); err != nil {
		t.Fatal(err)
	}
	sample(600, 80)
	count(0, 6)
	sample(630, 91)
	sample(660, 91)
	count(1, 6)
	if err := reminders(tx, now+899); err != nil {
		t.Fatal(err)
	}
	count(1, 6)
	var n int
	if err := tx.QueryRow("SELECT count(*) FROM incident_actions a JOIN incidents i ON i.id=a.incident WHERE i.ended=0 AND a.action='同类超限冷却，暂缓通知'").Scan(&n); err != nil || n != 1 {
		t.Fatal(n, err)
	}
	var id string
	if err := tx.QueryRow("SELECT id FROM incidents WHERE space='a' AND resource='web' AND ended=0").Scan(&id); err != nil {
		t.Fatal(err)
	}
	view := &overview{Space: "a"}
	if err := db.notificationAction(tx, view, "notifications", input{Operation: "incident", Target: id}, now+899); err != nil || view.Notify.CooldownAt != now+660 || len(view.Notify.Log) != 0 {
		t.Fatal(view.Notify, err)
	}
	if err := reminders(tx, now+900); err != nil {
		t.Fatal(err)
	}
	count(1, 7)
	if _, err := tx.Exec("UPDATE deliveries SET status='sent'"); err != nil {
		t.Fatal(err)
	}
	sample(930, 81)
	sample(960, 91)
	sample(990, 91)
	count(1, 8)
	// A real outage during a quiet burst must bypass pressure suppression.
	if err := db.incident(tx, "a", "web", "check", true, "容器已停止", now+1000); err != nil {
		t.Fatal(err)
	}
	if err := reminders(tx, now+1001); err != nil {
		t.Fatal(err)
	}
	count(1, 9)
}
