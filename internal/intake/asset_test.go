package intake

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

func TestResourceDetailsUseConfirmedSnapshot(t *testing.T) {
	db := fleetStore(t)
	code, e := db.Invite("a", "west")
	if e != nil {
		t.Fatal(e)
	}
	token, e := db.pair("west", code)
	if e != nil {
		t.Fatal(e)
	}
	snap := discovery.Snapshot{Version: 2, Host: "west", CollectedAt: db.now(), Docker: "ok", Proxy: "unchecked", Services: []discovery.Service{
		{Name: "db1", State: "running", Instance: "first", Project: "shop", Service: "store", Slot: 1, Database: true, Networks: []string{"isolated"}},
		{Name: "unrelated", State: "running", Instance: "second"},
	}}
	if _, e = db.save(token, snap); e != nil {
		t.Fatal(e)
	}
	if _, e = db.Exec("UPDATE devices SET heartbeat=?", fleetNow); e != nil {
		t.Fatal(e)
	}
	draft := input{Space: "a", Host: "west", Revision: 1}
	g, e := discovery.Classify(snap)
	if e != nil {
		t.Fatal(e)
	}
	for _, n := range g.Candidates {
		draft.Choices = append(draft.Choices, choice{Key: n.Key, Projects: []string{"shop"}, Mode: "monitor"})
	}
	view, e := db.manage("preview", "admin", draft)
	if e != nil {
		t.Fatal(e)
	}
	draft.PreviewID = view.Plan.ID
	if _, e = db.manage("confirm", "admin", draft); e != nil {
		t.Fatal(e)
	}
	snap.CollectedAt = snap.CollectedAt.Add(time.Second)
	snap.Services[0].Instance = "replacement"
	snap.Services[0].Networks = []string{"newNetwork"}
	if _, e = db.save(token, snap); e != nil {
		t.Fatal(e)
	}
	in := input{Space: "a", Target: "west/compose/shop/store/1"}
	out, e := db.manage("resource", "viewer", in)
	if e != nil {
		t.Fatal(e)
	}
	d := out.Asset
	if d == nil || d.Service == nil || d.Service.Instance != "first" || d.Service.Networks[0] != "isolated" || d.Revision != 1 || d.Received != fleetNow || d.Policy["Memory"] != 90 {
		t.Fatalf("wrong metadata: %+v", d)
	}
	if b, _ := json.Marshal(d); strings.Contains(string(b), "unrelated") || strings.Contains(string(b), "newNetwork") || strings.Contains(string(b), "MaxRows") {
		t.Fatal("excess scope")
	}
	in.Space = "b"
	if _, e = db.manage("resource", "admin", in); e != conflict {
		t.Fatal("cross-tenant details", e)
	}
}
