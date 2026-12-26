package intake

import (
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"strings"
	"testing"
)

func TestRelayIsolation(t *testing.T) {
	db := fleetStore(t)
	token := strings.Repeat("a", 64)
	db.channels = map[string]channels{"a": {RelayHash: hex.EncodeToString(digest(token))}}
	_, err := db.Exec("INSERT INTO deliveries(space,channel,body,created,due) VALUES('a','relay','恢复 · private',1,1),('b','relay','private',1,1)")
	if err != nil {
		t.Fatal(err)
	}
	if _, _, _, _, _, _, err = db.nextDelivery(10); err != sql.ErrNoRows {
		t.Fatal(err)
	}
	pull := func(k, in string) (any, error) { return db.handle("relay", k, strings.NewReader(in)) }
	if _, err = pull(strings.Repeat("b", 64), "{}"); err != sql.ErrNoRows {
		t.Fatal(err)
	}
	v, err := pull(token, "{}")
	b, _ := json.Marshal(v)
	if err != nil || strings.Contains(string(b), "private") || !strings.Contains(string(b), "recovery") {
		t.Fatal(err, string(b))
	}
	var id int64
	if err = db.QueryRow("SELECT id FROM deliveries WHERE space='a'").Scan(&id); err != nil {
		t.Fatal(err)
	}
	ack, _ := json.Marshal(map[string]int64{"ack": id})
	for range 2 {
		if _, err = pull(token, string(ack)); err != nil {
			t.Fatal(err)
		}
	}
	scanCount(t, db, 1, "SELECT count(*) FROM deliveries WHERE status='sent' AND space='a' AND receipt=1")
	scanCount(t, db, 1, "SELECT count(*) FROM deliveries WHERE status='pending' AND space='b'")
}
