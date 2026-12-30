package intake

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestDiscoveryDesk(t *testing.T) {
	db := fleetStore(t)
	db.channelKey = make([]byte, 32)
	client := &platformTransport{t: t, status: 200}
	db.hostingClient.Transport = client
	run := func(op string, in input) overview {
		t.Helper()
		o, e := db.manage(op, "admin", in)
		if e != nil {
			t.Fatal(op, e)
		}
		b, _ := json.Marshal(o)
		if bytes.Contains(b, []byte("test-fixture")) || bytes.Contains(b, []byte("not-shared")) {
			t.Fatal("leak")
		}
		return o
	}
	in := input{Space: "a", Access: &hostedAccess{Provider: "vercel", Scope: "team", Token: "test-fixture"}, Target: "pine", Operation: "production"}
	in.Digest = run("hosted-preview", in).Hosted.Digest
	d := run("desk-add", in).Desk
	if _, e := db.manage("desk-add", "admin", in); e == nil {
		t.Fatal("stale")
	}
	if _, e := db.manage("desk-load", "viewer", in); e == nil {
		t.Fatal("role")
	}
	if run("desk-load", input{Space: "b"}).Desk.Version != 0 {
		t.Fatal("space")
	}
	var raw, sec []byte
	if e := db.QueryRow("SELECT body,secrets FROM discovery_desks").Scan(&raw, &sec); e != nil || bytes.Contains(append(raw, sec...), []byte("test-fixture")) {
		t.Fatal("storage")
	}
	id := d.Sources[0].ID
	in = input{Space: "a", Version: d.Version, Source: id}
	d = run("desk-refresh", in).Desk
	in.Version = d.Version
	in.Operation = "start"
	in.Version = run("desk-follow", in).Desk.Version
	db.now = func() time.Time { return time.Unix(fleetNow+302, 0) }
	client.status = 403
	db.pollDiscovery(context.Background())
	fail := run("desk-load", in).Desk
	if fail.Sources[0].Issue != "denied" || fail.Sources[0].Follow || fail.Version <= in.Version {
		t.Fatal("background denial")
	}
	client.status = 200
	in.Version = fail.Version
	in.Version = run("desk-refresh", in).Desk.Version
	in.Draft = &deskDraft{Picks: []deskPick{
		{Key: "https://pine.example", Projects: []string{"Pine"}},
		{Key: "cloud:" + id, Projects: []string{"Pine"}},
	}, Links: []deskLink{{Project: "Pine", From: "https://pine.example", To: "cloud:" + id}}, Parents: map[string]string{"Pine QA": "Pine"}}
	for i, h := range []string{"host1", "host2"} {
		token, s := scanDevice(t, db, "a", h)
		draft := scanDraft(t, db, token, s, 0)
		for _, r := range draft.Choices {
			titles := []string{"Pine"}
			if i == 1 {
				titles = []string{"Pine QA"}
			}
			in.Draft.Picks = append(in.Draft.Picks, deskPick{Key: r.Key, Host: h, Revision: draft.Revision, Projects: titles})
		}
	}
	in.Version = run("desk-save", in).Desk.Version
	if len(run("desk-load", in).Desk.Draft.Picks) != 6 {
		t.Fatal("draft")
	}
	in.Draft.Links[0].To = "unknown"
	if _, e := db.manage("desk-preview", "admin", in); e == nil {
		t.Fatal("bad edge")
	}
	in.Draft.Links[0].To = "cloud:" + id
	in.Draft.Picks[1].Projects = []string{"Pine", "Pine QA"}
	if _, e := db.manage("desk-preview", "admin", in); e != badBody {
		t.Fatal("non-database platform must not be shared during intake", e)
	}
	in.Draft.Picks[1].Projects = []string{"Pine"}
	preview := run("desk-preview", in)
	if preview.Catalog.PreviewKeys["cloud:"+id] != platformPrefix+preview.Catalog.Hosted[0].ID ||
		preview.Catalog.PreviewKeys["https://pine.example"] != "@web/site/https/pine.example" ||
		len(preview.Catalog.PreviewKeys) != len(in.Draft.Picks) {
		t.Fatal("missing preview key mapping")
	}
	if len(preview.Catalog.Resources) != 8 {
		t.Fatal("preview", len(preview.Catalog.Resources))
	}
	if len(preview.Catalog.Hosted) != 1 || preview.Catalog.Hosted[0].Snapshot.Domains[0] != "pine.example" {
		t.Fatal("missing verified platform binding in preview")
	}
	for _, table := range []string{"projects", "checks", "resources", "hosted_apps", "imports", "dependencies"} {
		scanCount(t, db, 0, "SELECT count(*) FROM "+table)
	}
	confirm := input{Space: "a", Version: preview.Desk.Version, PreviewID: preview.Desk.PreviewID}
	client.status = 403
	if _, e := db.manage("desk-confirm", "admin", confirm); e == nil {
		t.Fatal("revoked provider")
	}
	scanCount(t, db, 0, "SELECT count(*) FROM resources")
	client.status = 200
	actual := run("desk-confirm", confirm)
	if actual.Catalog.PreviewKeys != nil {
		t.Fatal("draft keys leaked after confirmation")
	}
	if len(actual.Catalog.Resources) != 8 || len(actual.Desk.Sources) != 0 {
		t.Fatal("commit")
	}
	if _, e := db.manage("desk-confirm", "admin", confirm); e == nil {
		t.Fatal("replay")
	}
	scanCount(t, db, 1, "SELECT count(*) FROM project_environments")
	scanCount(t, db, 1, "SELECT count(*) FROM dependencies WHERE evidence LIKE 'manual:%'")
	scanCount(t, db, 1, "SELECT count(*) FROM hosted_apps")
}

type deskTransport struct{ *platformTransport }

func (d deskTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.URL.Host != "api.cloudflare.com" {
		return d.platformTransport.RoundTrip(r)
	}
	res, err := (deskDNS{d.t}).RoundTrip(r)
	if err == nil && strings.HasSuffix(r.URL.Path, "/dns_records") {
		res.Body.Close()
		res.Body = io.NopCloser(strings.NewReader(`{"success":true,"result":[{"type":"A","name":"pine.example"},{"type":"A","name":"other.example"}]}`))
	}
	return res, err
}

type deskDNS struct{ t *testing.T }

func (d deskDNS) RoundTrip(r *http.Request) (*http.Response, error) {
	account := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer fixture-")
	if r.Method == "GET" && r.URL.Host == "api.cloudflare.com" && r.URL.Path == "/client/v4/user/tokens/verify" && (account == "first" || account == "second") {
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"success":true,"result":{"status":"active","expires_on":"2031-01-15T00:00:00Z"}}`))}, nil
	}
	prefix := "/client/v4/zones/" + account
	if r.Method != "GET" || r.URL.Host != "api.cloudflare.com" || account != "first" && account != "second" || !strings.HasPrefix(r.URL.Path, prefix) {
		d.t.Fatal("wrong account or token")
	}
	result := `{"id":"` + account + `","name":"` + account + `.example"}`
	if r.URL.Path == prefix+"/dns_records" {
		result = `[{"type":"A","name":"` + account + `.example"}]`
	}
	return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"success":true,"result":` + result + "}"))}, nil
}
func TestDiscoveryDeskAccounts(t *testing.T) {
	db := fleetStore(t)
	db.channelKey = make([]byte, 32)
	db.hostingClient.Transport = deskDNS{t}
	in := input{Space: "a", Operation: "dns"}
	run := func(action string) overview {
		t.Helper()
		o, e := db.manage(action, "admin", in)
		if e != nil {
			t.Fatal(action, e)
		}
		if o.Desk != nil {
			in.Version = o.Desk.Version
		}
		return o
	}
	for _, scope := range []string{"first", "second", "first"} {
		in.Access = &hostedAccess{Provider: "dns", Scope: scope, Token: "fixture-" + scope}
		in.Target = scope
		in.Group = "Workspace"
		in.Digest = run("hosted-preview").Hosted.Digest
		run("desk-add")
	}
	in.Access = nil
	d := run("desk-load").Desk
	if len(d.Sources) != 2 {
		t.Fatal("dedup")
	}
	for _, s := range d.Sources {
		in.Source = s.ID
		run("desk-refresh")
	}
	in.Operation = "start"
	run("desk-follow")
	db.now = func() time.Time { return time.Unix(fleetNow+301, 0) }
	db.pollDiscovery(context.Background())
	sync := run("desk-load").Desk
	if sync.Sources[1].Snapshot.TokenExpires != time.Date(2031, 1, 15, 0, 0, 0, 0, time.UTC).Unix() {
		t.Fatal("lost token expiry")
	}
	if sync.Sources[0].Snapshot.Connection == "" || sync.Sources[1].Snapshot.Connection == sync.Sources[0].Snapshot.Connection || sync.Sources[1].Snapshot.Connection != d.Sources[1].Snapshot.Connection || sync.Sources[1].Snapshot.Alias != "Workspace" {
		t.Fatal("connection identity")
	}
	if sync.Sources[1].Checked != fleetNow+301 || sync.Sources[0].Checked != fleetNow {
		t.Fatal("scope")
	}
	in.Operation = "stop"
	run("desk-follow")
	in.Operation = "defer"
	in.Draft = &deskDraft{Picks: []deskPick{{Key: "https://unknown.example"}}}
	if _, e := db.manage("desk-review", "admin", in); e == nil {
		t.Fatal("unverified")
	}
	in.Draft.Picks[0].Key = "https://first.example"
	run("desk-review")
	if run("desk-load").Desk.Decisions["https://first.example"].Mode != "defer" {
		t.Fatal("preference")
	}
	in.Operation = "task"
	if _, e := db.manage("desk-review", "admin", in); e == nil {
		t.Fatal("type")
	}
	in.Operation = "reset"
	src := in.Source
	in.Source = "https://first.example"
	run("desk-review")
	in.Source = src
	in.Resources = []string{strings.Repeat("a", 64)}
	if len(run("desk-seen").Desk.Seen) != 1 {
		t.Fatal("baseline")
	}
	if _, err := db.Exec("INSERT INTO projects VALUES('a','existing','A')"); err != nil {
		t.Fatal(err)
	}
	in.Resources = []string{"https://first.example"}
	in.Draft = &deskDraft{Picks: []deskPick{{Key: "https://first.example", Projects: []string{"A"}}, {Key: "https://second.example", Projects: []string{"B"}}}}
	in.PreviewID = run("desk-preview").Desk.PreviewID
	if v := run("desk-load").Desk.Decisions["https://first.example"]; v.Mode != "assign" || len(v.Projects) != 1 || v.Projects[0] != "existing" {
		t.Fatal("missing correction")
	}
	in.Resources = nil
	run("desk-forget")
	if _, e := db.manage("desk-confirm", "admin", in); e == nil {
		t.Fatal("stale confirm")
	}
	if _, e := db.manage("desk-preview", "admin", in); e == nil {
		t.Fatal("removed domain")
	}
	scanCount(t, db, 0, "SELECT count(*) FROM checks")
	in.Draft.Picks = in.Draft.Picks[:1]
	in.PreviewID = run("desk-preview").Desk.PreviewID
	d = run("desk-confirm").Desk
	if len(d.Sources) != 1 || len(d.secrets) != 1 {
		t.Fatal("retention")
	}
	scanCount(t, db, 3, "SELECT count(*) FROM checks")
}
