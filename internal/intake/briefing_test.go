package intake

import (
	"fmt"
	"testing"
)

func TestDailyBrief(t *testing.T) {
	db := fleetStore(t)
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if _, err = tx.Exec("INSERT INTO resources VALUES(?,?,'',NULL,?)", "a", "@web/job/x", []byte(`{"key":"@web/job/x","kind":"job","name":"weekly"}`)); err != nil {
		t.Fatal(err)
	}
	insert := func(id, phase, rule, cluster string, start, end int64) {
		t.Helper()
		_, err := tx.Exec(`INSERT INTO incidents(id,space,resource,rule,message,opened,ended,phase,cluster) VALUES(?,'a','@web/job/x',?,'weekly',?,?,?,?)`, id, rule, start, end, phase, cluster)
		if err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; i < 1001; i++ {
		insert(fmt.Sprint(i), "resolved", "check", "", fleetNow-60, fleetNow)
	}
	insert("off", "disabled", "check", "", fleetNow-86400, fleetNow)
	insert("old", "resolved", "check", "", fleetNow-10*86400, fleetNow-9*86400)
	insert("a1", "open", "check", "same", fleetNow-86401, 0)
	insert("a2", "ack", "expiry", "same", fleetNow, 0)
	if _, err = tx.Exec(`INSERT INTO subscriptions VALUES('a','webhook'),('a','email');
 INSERT INTO deliveries(space,channel,body,created,due,status) VALUES('a','email','x',1900000000,0,'uncertain'),('b','email','x',1900000000,0,'failed')`); err != nil {
		t.Fatal(err)
	}
	if err = tx.Commit(); err != nil {
		t.Fatal(err)
	}
	db.channels = map[string]channels{"a": {Webhook: "https://example.org"}}
	read := func(user, space, op, id string) *catalog {
		t.Helper()
		o, e := db.manage("catalog", user, input{Space: space, Operation: op, Target: id})
		if e != nil {
			t.Fatal(e)
		}
		return o.Catalog
	}
	c := read("admin", "a", "daily", "")
	b := c.Brief
	if len(b.Activity) != 1 || b.Activity[0].Recovered != 1001 || b.Activity[0].RecoveryGroups != 1 || len(b.Activity[0].Recurring) != 1 || b.Activity[0].Recurring[0].Count != 1002 || b.Activity[0].Recurring[0].Recovered != 1001 {
		t.Fatal("incomplete activity", b.Activity)
	}
	if len(b.Recurring) != 1 || b.Recurring[0].Count != 1002 || len(read("admin", "b", "daily", "").Brief.Recurring) != 0 {
		t.Fatal("recurring scope or window", b.Recurring)
	}
	if len(c.Events) != 1000 || b == nil || b.Opened != 1003 || b.RecoveryGroups != 1 || b.Recovered != 1001 || b.Active != 2 || b.Ongoing != 1 || b.Groups != 1 || b.Expiry != 1 {
		t.Fatalf("counts %+v", b)
	}
	if n := b.Notifications; n == nil || n.Enabled != 1 || n.Unavailable != 1 || n.Failed != 0 || n.Uncertain != 1 {
		t.Fatalf("channels %+v", n)
	}
	if read("viewer", "a", "daily", "").Brief.Notifications != nil || read("admin", "b", "daily", "").Brief.Active != 0 || read("admin", "a", "baseline", "").Brief != nil {
		t.Fatal("scope")
	}
	history := read("viewer", "a", "incident", "old").Events
	if len(history) != 1001 || history[1000].ID != "old" || len(read("admin", "b", "incident", "old").Events) != 0 || len(read("admin", "a", "incident", "a1").Events) != 1000 {
		t.Fatal("history lookup")
	}
	if err := seedBriefOverflow(db); err != nil {
		t.Fatal(err)
	}
	c = read("viewer", "a", "daily", "")
	if len(c.Events) != 1003 || c.Brief.Groups != 1002 || c.Events[1002].ID != "a1" || c.Brief.Notifications != nil {
		t.Fatalf("overflow %d %+v", len(c.Events), c.Brief)
	}
	if len(read("admin", "a", "", "").Events) != 1000 || len(read("admin", "b", "daily", "").Events) != 0 {
		t.Fatal("overflow leaked into normal catalog or another space")
	}
}

// Use the fixture's one active check as the older, higher-priority failure.
func seedBriefOverflow(db *Store) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var space, key string
	var opened int64
	if err := tx.QueryRow("SELECT space,resource,opened FROM incidents WHERE ended=0 AND rule='check'").Scan(&space, &key, &opened); err != nil {
		return err
	}
	for i := 0; i < 1001; i++ {
		id := fmt.Sprintf("probe:%04d", i)
		if _, err := tx.Exec("INSERT INTO incidents(id,space,resource,rule,message,opened) VALUES(?,?,?,?,?,?)", id, space, key, id, id, opened+1); err != nil {
			return err
		}
	}
	return tx.Commit()
}
