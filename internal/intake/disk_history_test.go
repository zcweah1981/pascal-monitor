package intake

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/operations"
)

func TestDiskNoticeAdvice(t *testing.T) {
	d := 89.
	for _, size := range []int64{0, 500 << 20, 5 << 30} {
		var state capacityState
		n := &resource{Latest: &point{At: 10000, State: "ok", Disk: &d, Seconds: 30}, Capacity: &hostCapacity{
			Disk:    diskOutlook{Limit: 90, Reason: "short"},
			Sources: &agent.DiskSources{Current: agent.DiskUsage{At: 9900, Build: &size, Review: &agent.DiskReview{IdleDay: &size}}},
		}}
		if title, _ := state.observe(n, 10000, 30); title != "" {
			t.Fatal("premature")
		}
		n.Latest.At += 60
		title, msg := state.observe(n, 10060, 30)
		if title != "容量预警" || strings.Contains(msg, "5.0 GiB") != (size >= 1<<30) {
			t.Fatal(title, msg)
		}
		n.Latest.At += 60
		if title, _ := state.observe(n, 10120, 30); title != "" {
			t.Fatal("duplicate")
		}
	}
}

func TestDiskHistory(t *testing.T) {
	db := fleetStore(t)
	token, _ := scanDevice(t, db, "a", "lab")
	other, _ := scanDevice(t, db, "b", "lab")
	now := fleetNow
	db.now = func() time.Time { return time.Unix(now, 0) }
	send := func(space, key string, at int64) telemetryFrame {
		t.Helper()
		h := operations.Health{At: now, Arch: "amd64", Version: secret()}
		if at != 0 {
			h.Sources = &agent.DiskSources{Current: agent.DiskUsage{At: at, Images: &at}}
		}
		raw, _ := json.Marshal(h)
		if _, e := db.deviceExchange("health", key, bytes.NewReader(raw)); e != nil {
			t.Fatal(e)
		}
		if e := db.QueryRow("SELECT health FROM telemetry WHERE space=? AND host='lab'", space).Scan(&raw); e != nil {
			t.Fatal(e)
		}
		var frame telemetryFrame
		if e := json.Unmarshal(raw, &frame); e != nil {
			t.Fatal(e)
		}
		return frame
	}
	send("a", token, now)
	now += 900
	if f := send("a", token, 0); f.Sources != nil || len(f.DiskTrail) != 1 {
		t.Fatal("lost baseline on restart")
	}
	if f := send("b", other, now); len(f.DiskTrail) != 0 {
		t.Fatal("crossed tenant")
	}
	for i := 0; i < 6; i++ {
		send("a", token, now)
		f := send("a", token, now)
		if len(f.DiskTrail) == 0 || len(f.DiskTrail) > 5 || f.DiskTrail[0].At >= now || f.DiskTrail[len(f.DiskTrail)-1].At < now-26*3600 {
			t.Fatal("history", len(f.DiskTrail))
		}
		var c hostCapacity
		c.diskHistory(&f, now-60, now)
		if c.Sources == nil || len(c.DiskTrail) != 0 {
			t.Fatal("prior activation")
		}
		now += 21600
	}
	if _, e := db.deviceExchange("health", token, bytes.NewBufferString(`{"DiskTrail":[]}`)); e != badBody {
		t.Fatal("untrusted history")
	}
}
