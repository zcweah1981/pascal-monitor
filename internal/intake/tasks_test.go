package intake

import (
	"bytes"
	"encoding/json"
	"os"
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/operations"
)

func TestTaskLeaseAndAuthority(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, e := contractStore(t, dir)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	now := time.Now()
	db.now = func() time.Time { return now }
	code, _ := db.OwnerCode("owner", "QA", false)
	session, e := db.authenticate("login", "", input{Name: "owner", Code: code, Password: secret()})
	if e != nil {
		t.Fatal(e)
	}
	o, _ := db.manage("overview", session, input{})
	in := input{Host: "vps", Space: o.Space, Operation: "backup", Target: "files"}
	code, _ = db.Invite(in.Space, in.Host)
	token, e := db.pair(in.Host, code)
	if e != nil {
		t.Fatal(e)
	}
	call := func(op string, body any) (any, error) {
		b, _ := json.Marshal(body)
		return db.handle(op, token, bytes.NewReader(b))
	}
	must := func(op string, data any) any {
		t.Helper()
		r, e := call(op, data)
		if e != nil {
			t.Fatal(op, e)
		}
		return r
	}
	must("heartbeat", struct{}{})
	must("health", operations.Health{Version: secret(), Arch: "amd64"})
	check := func(op string, want error) *deviceDetail {
		t.Helper()
		r, err := db.manage(op, session, in)
		if err != want {
			t.Fatalf("%s got %v want %v", op, err, want)
		}
		return r.Detail
	}
	check("task-preview", conflict)
	offer := operations.Pull{Choices: []operations.Choice{{Action: "backup", Target: "files"}}}
	pull := func() operations.Job { return must("tasks", offer).(operations.Job) }
	pull()
	in.Target = "forbidden"
	check("task-preview", invalid)
	in.Target = "files"
	in.Space = "foreign"
	check("device", invalid)
	in.Space = o.Space
	invite, e := db.manage("invite", session, input{Space: o.Space, Name: "reader", Role: "viewer"})
	if e != nil {
		t.Fatal(e)
	}
	reader, e := db.authenticate("login", "", input{Name: "reader", Password: secret(), Code: invite.Code})
	if e != nil {
		t.Fatal(e)
	}
	if _, e = db.manage("task-preview", reader, in); e != invalid {
		t.Fatal("viewer can write")
	}
	if r, e := db.manage("device", reader, in); e != nil || r.Detail.Health == nil || r.Detail.Choices != nil {
		t.Fatal("viewer scope", e)
	}
	check("task-preview", nil)
	check("task-preview", conflict)
	j := pull()
	if j.ID == "" || j.Confirm != "" || pull().ID != "" {
		t.Fatal("preview replay")
	}
	in.JobID = j.ID
	check("task-confirm", conflict)
	proof := secret()
	r := operations.Receipt{ID: j.ID, Lease: secret(), Result: operations.Result{Status: "preview", Confirm: proof}}
	reply := operations.Pull{Receipt: &r}
	if _, e = call("tasks", reply); e != invalid {
		t.Fatal("wrong lease")
	}
	r.Lease = j.Lease
	must("tasks", reply)
	if h := check("device", nil).History[0]; h.Status != "preview" || h.Result.Confirm != "" {
		t.Fatal("proof leak")
	}
	check("task-confirm", nil)
	check("task-confirm", conflict)
	job := pull()
	if job.Confirm != proof || job.Lease == j.Lease || pull().ID != "" {
		t.Fatal("invalid execution lease")
	}
	check("task-cancel", conflict)
	now = now.Add(17 * time.Minute)
	if check("device", nil).History[0].Status != "uncertain" {
		t.Fatal("lost receipt")
	}
	r.Lease = job.Lease
	r.Result = operations.Result{Status: "completed", Digest: secret()}
	must("tasks", reply)
	must("tasks", reply)
	if check("device", nil).History[0].Status != "completed" {
		t.Fatal("reconciliation")
	}
	must("heartbeat", struct{}{})
	pull()
	check("task-preview", nil)
	now = now.Add(91 * time.Second)
	if pull().ID != "" || check("device", nil).History[0].Status != "expired" {
		t.Fatal("expired job")
	}
	must("heartbeat", struct{}{})
	check("task-preview", nil)
	in.JobID = check("device", nil).History[0].ID
	check("task-cancel", nil)
	if pull().ID != "" {
		t.Fatal("cancel ignored")
	}
	// Revoking a manager's authority after confirmation must block delivery.
	role := input{Space: o.Space, Name: "reader", Role: "admin"}
	if _, e = db.manage("role", session, role); e != nil {
		t.Fatal(e)
	}
	if _, e = db.manage("task-preview", reader, in); e != nil {
		t.Fatal(e)
	}
	j = pull()
	in.JobID = j.ID
	r = operations.Receipt{ID: j.ID, Lease: j.Lease, Result: operations.Result{Status: "preview", Confirm: secret()}}
	must("tasks", reply)
	check("task-confirm", invalid)
	if _, e = db.manage("task-confirm", reader, in); e != nil {
		t.Fatal(e)
	}
	role.Role = "viewer"
	if _, e = db.manage("role", session, role); e != nil {
		t.Fatal(e)
	}
	if pull().ID != "" || check("device", nil).History[0].Status != "cancelled" {
		t.Fatal("demoted actor retained execution privileges")
	}
	check("task-preview", nil)
	must("disconnect", struct{}{})
	if _, e = call("tasks", offer); e == nil {
		t.Fatal("revoked credential")
	}
	if d := check("device", nil); d.Health != nil || d.History[0].Status != "cancelled" {
		t.Fatal("stale grants")
	}
}
