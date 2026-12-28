package intake

import (
	"bytes"
	"encoding/json"
	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/discovery"
	"github.com/zcweah1981/pascal-monitor/internal/operations"
	"testing"
	"time"
)

func TestSystemdJourney(t *testing.T) {
	db := fleetStore(t)
	now := fleetNow
	db.now = func() time.Time { return time.Unix(now, 0) }
	token, s := scanDevice(t, db, "a", "alpha")
	s.Version = 4
	s.Systemd = "ok"
	s.Units = []string{"app.service"}
	confirmScan(t, db, scanDraft(t, db, token, s, 0))
	key := "alpha/systemd/app.service"
	for _, pair := range [][2]string{{"active", "ok"}, {"failed", "bad"}, {"unknown", "unknown"}, {"active", "ok"}} {
		now += 35
		if _, e := db.heartbeat(token); e != nil {
			t.Fatal(e)
		}
		data, _ := json.Marshal(operations.Health{Version: secret(), Arch: "amd64", At: now, Containers: map[string]agent.Reading{key: {State: pair[0]}}})
		if _, e := db.handle("health", token, bytes.NewReader(data)); e != nil {
			t.Fatal(e)
		}
		o, e := db.manage("catalog", "admin", input{Space: "a"})
		if e != nil {
			t.Fatal(e)
		}
		found := false
		for _, n := range o.Catalog.Resources {
			if n.Key == key {
				found = n.Latest != nil && n.Latest.State == pair[1]
			}
		}
		if !found {
			t.Fatal(pair)
		}
	}
	if _, e := db.handle("disconnect", token, nil); e != nil {
		t.Fatal(e)
	}
	scanCount(t, db, 0, "SELECT count(*) FROM incidents WHERE resource='alpha/systemd/app.service' AND ended=0")
}

func TestTaskHealthJourney(t *testing.T) {
	db := fleetStore(t)
	now := fleetNow
	db.now = func() time.Time { return time.Unix(now, 0) }
	token, s := scanDevice(t, db, "a", "alpha")
	name := "backup.service"
	key := "alpha/systemd/" + name
	s.Version, s.Systemd, s.Units, s.OneShot = 6, "ok", []string{name}, []string{name}
	s.Runs = map[string]discovery.TaskRun{name: {State: "failed", Ended: now - 1}}
	draft := scanDraft(t, db, token, s, 0)
	confirmScan(t, db, draft)
	send := func(state string, ended int64) error {
		data, _ := json.Marshal(operations.Health{Version: secret(), Arch: "amd64", At: now, Containers: map[string]agent.Reading{key: {State: "task", Run: &discovery.TaskRun{State: state, Ended: ended}}}})
		_, e := db.handle("health", token, bytes.NewReader(data))
		return e
	}
	for _, v := range []struct {
		state string
		ended int64
		open  int
	}{
		{"failed", fleetNow - 1, 1}, {"failed", fleetNow - 1, 1}, {"running", 0, 1}, {"unknown", 0, 1}, {"success", fleetNow + 130, 0},
	} {
		now += 35
		if err := send(v.state, v.ended); err != nil {
			t.Fatal(err)
		}
		scanCount(t, db, v.open, "SELECT count(*) FROM incidents WHERE ended=0 AND resource='alpha/systemd/backup.service'")
	}
	scanCount(t, db, 1, "SELECT count(*) FROM incidents WHERE resource='alpha/systemd/backup.service'")
	if send("success", now+900) == nil || send("invalid", 0) == nil {
		t.Fatal("invalid result accepted")
	}
	before, _ := scanPayload(s)
	s.Runs[name] = discovery.TaskRun{State: "success", Ended: fleetNow - 1}
	after, _ := scanPayload(s)
	if !bytes.Equal(before, after) {
		t.Fatal("outcome changed inventory")
	}
}

func TestTaskSchedule(t *testing.T) {
	prev := point{}
	for _, v := range []struct {
		run   discovery.TaskRun
		want  string
		count int
	}{
		{discovery.TaskRun{State: "failed", Ended: 100}, "bad", 1},
		{discovery.TaskRun{State: "failed", Ended: 100}, "bad", 1},
		{discovery.TaskRun{State: "failed", Ended: 200}, "bad", 2},
		{discovery.TaskRun{State: "success", Ended: 110}, "unknown", 2},
		{discovery.TaskRun{State: "unknown"}, "unknown", 2},
		{discovery.TaskRun{State: "running", Started: 850, Timeout: 90}, "bad", 2},
		{discovery.TaskRun{State: "success", Ended: 700, Trigger: 810}, "bad", 2},
		{discovery.TaskRun{State: "success", Ended: 840}, "ok", 0},
		{discovery.TaskRun{State: "success", Ended: 840, Next: 860}, "bad", 0},
		{discovery.TaskRun{State: "success", Ended: 970, Trigger: 965, Next: 2000}, "ok", 0},
	} {
		p := point{At: 1000, Task: &v.run, TaskEnded: v.run.Ended, State: map[string]string{"failed": "bad", "unknown": "unknown", "success": "ok", "running": "unknown"}[v.run.State]}
		p.taskHealth(prev, 30)
		if p.State != v.want || p.TaskFailures != v.count {
			t.Fatal(v, p)
		}
		prev = p
	}
}
