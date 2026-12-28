package intake

import (
	"bytes"
	"compress/gzip"
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

func TestConsoleAssetEncoding(t *testing.T) {
	h := new(Store).Handler()
	for _, file := range []string{"app.js", "app.css"} {
		raw, err := assets.ReadFile("web/" + file)
		if os.IsNotExist(err) {
			t.Skip("build the console first")
		}
		if err != nil {
			t.Fatal(err)
		}
		for accept, compressed := range map[string]bool{
			"": false, "br": false, "gzip;q=0, br": false, "gzip;q=0.0": false,
			"gzip, deflate, br": true, "GZip": true, "gzip;q=1": true,
		} {
			req := httptest.NewRequest("GET", "https://lab/"+file, nil)
			req.Header.Set("Accept-Encoding", accept)
			w := httptest.NewRecorder()
			h.ServeHTTP(w, req)
			if w.Code != 200 || w.Header().Get("Vary") != "Accept-Encoding" || (w.Header().Get("Content-Encoding") == "gzip") != compressed {
				t.Fatalf("%s %q: %d %v", file, accept, w.Code, w.Header())
			}
			tag := w.Header().Get("ETag")
			if tag == "" || w.Header().Get("Cache-Control") != "private, no-cache" {
				t.Fatal("missing validator")
			}
			req.Header.Set("If-None-Match", tag)
			cached := httptest.NewRecorder()
			h.ServeHTTP(cached, req)
			if cached.Code != 304 || cached.Body.Len() != 0 {
				t.Fatal("bundle downloaded twice")
			}
			body := w.Body.Bytes()
			if compressed {
				if len(body) >= len(raw) {
					t.Fatal("no reduction", file)
				}
				r, err := gzip.NewReader(w.Body)
				if err != nil {
					t.Fatal(err)
				}
				body, err = io.ReadAll(r)
				r.Close()
				if err != nil {
					t.Fatal(err)
				}
			}
			if !bytes.Equal(body, raw) {
				t.Fatal("asset mismatch", file)
			}
		}
	}
}

func TestConsoleScriptPolicy(t *testing.T) {
	h := new(Store).Handler()
	var previous string
	for i := range 2 {
		req := httptest.NewRequest("GET", "https://lab/", nil)
		req.Header.Set("Accept", "text/html")
		if i == 1 {
			req.AddCookie(&http.Cookie{Name: cookieName, Value: "unverified"})
		}
		req.Header.Set("Accept-Encoding", "gzip")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Header().Get("Content-Encoding") != "" || w.Header().Get("Vary") != "Accept" {
			t.Fatal("dynamic page encoding changed")
		}
		policy := w.Header().Get("Content-Security-Policy")
		_, tail, found := strings.Cut(policy, "'nonce-")
		nonce, _, _ := strings.Cut(tail, "'")
		if !found || len(nonce) != 64 || nonce == previous || !strings.Contains(w.Body.String(), `nonce="`+nonce+`"`) || strings.Contains(policy, "unsafe-inline") {
			t.Fatal("invalid script policy")
		}
		previous = nonce
		if strings.Contains(w.Body.String(), "data-guest") != (i == 0) || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatal("session hint")
		}
		if _, e := assets.ReadFile("web/app.js"); e == nil {
			_, tail, ok := strings.Cut(w.Body.String(), "/app.js?v=")
			if !ok || len(tail) < 64 {
				t.Fatal("missing version")
			}
			r := httptest.NewRequest("GET", "https://lab/app.js?v="+tail[:64], nil)
			res := httptest.NewRecorder()
			h.ServeHTTP(res, r)
			if !strings.Contains(res.Header().Get("Cache-Control"), "immutable") {
				t.Fatal("cache")
			}
		}
	}
}

func TestUpgradeAndConsole(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	file := filepath.Join(dir, "intake.sqlite")
	old, err := sql.Open("sqlite", file)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = old.Exec(schema); err != nil {
		t.Fatal(err)
	}
	if _, err = old.Exec("INSERT INTO devices VALUES('old','host',NULL,1,NULL); INSERT INTO scans VALUES('old','host',1,1,1,'{}','{}')"); err != nil {
		t.Fatal(err)
	}
	old.Close()
	os.Chmod(file, 0600)
	db, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	if os.Getenv("PASCAL_TEST_PG") != "" {
		backup := filepath.Join(t.TempDir(), "legacy")
		if e := db.loadKey(dir); e != nil {
			t.Fatal(e)
		}
		if e := db.Backup(t.Context(), backup); e != nil {
			t.Fatal(e)
		}
		db.Close()
		dst := filepath.Join(t.TempDir(), "pg")
		conn := testConnection(t, localPostgres(t))
		if e := RestorePostgres(backup, dst, conn); e != nil {
			t.Fatal(e)
		}
		db, err = OpenPostgres(dst, conn)
		if err != nil {
			t.Fatal(err)
		}
	}
	defer db.Close()
	now := time.Now()
	db.now = func() time.Time { return now }
	if s, e := db.Status("old", "host", 1); e != nil || s.Revision != 1 {
		t.Fatal("migration", e)
	}
	handler := db.Handler()
	do := func(session *string, action string, in input, want int) overview {
		t.Helper()
		b, _ := json.Marshal(in)
		r := httptest.NewRequest("POST", "https://lab/api/console/v1/"+action, bytes.NewReader(b))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-Pascal", "console")
		r.AddCookie(&http.Cookie{Name: cookieName, Value: *session})
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != want || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s got %d want %d", action, w.Code, want)
		}
		if w.Code != 200 {
			return overview{}
		}
		for _, c := range w.Result().Cookies() {
			if !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteStrictMode || c.Path != "/" || c.Name != cookieName {
				t.Fatal("unsafe cookie")
			}
			*session = c.Value
		}
		var o overview
		if json.Unmarshal(w.Body.Bytes(), &o) != nil {
			t.Fatal("invalid response")
		}
		return o
	}
	var owner, admin, viewer string
	do(&owner, "overview", input{}, 401)
	code, err := db.OwnerCode("owner", "工作室", false)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.OwnerCode("other", "新空间", false); err == nil {
		t.Fatal("bootstrap reused")
	}
	password := secret()
	login := input{Name: "owner", Password: password, Code: code}
	do(&owner, "login", login, 200)
	do(&viewer, "login", login, 401)
	o := do(&owner, "overview", input{}, 200)
	if len(o.Spaces) != 1 || len(o.Members) != 1 || len(o.Devices) != 0 || o.Role != "owner" {
		t.Fatal("scope")
	}
	a := o.Space
	b := do(&owner, "create", input{Space: a, Title: "研发"}, 200).Space
	do(&owner, "rename", input{Space: b, Title: "研发组"}, 200)
	do(&owner, "overview", input{Space: "old"}, 403)
	invite := input{Space: a, Name: "manager", Role: "admin"}
	grant := do(&owner, "invite", invite, 200).Code
	do(&admin, "login", input{Name: "manager", Password: password, Code: grant}, 200)
	do(&admin, "invite", input{Space: a, Name: "other", Role: "admin"}, 403)
	do(&admin, "remove", input{Space: a, Name: "owner"}, 403)
	do(&admin, "create", input{Space: a, Title: "test"}, 403)
	do(&admin, "overview", input{Space: b}, 403)
	grant = do(&admin, "invite", input{Space: a, Name: "guest", Role: "viewer"}, 200).Code
	do(&viewer, "login", input{Name: "guest", Password: password, Code: grant}, 200)
	do(&viewer, "pair", input{Space: a, Host: "host"}, 403)
	do(&viewer, "role", input{Space: a, Name: "guest", Role: "admin"}, 403)
	in := input{Space: a, Host: "host"}
	pair := do(&admin, "pair", in, 200).Code
	do(&admin, "pair", in, 409)
	if dev := do(&viewer, "overview", input{}, 200); len(dev.Audit) != 0 || len(dev.Devices) != 1 || dev.Devices[0].State != "pending" || dev.Code != "" {
		t.Fatal("bad viewer")
	}
	token, err := db.pair("host", pair)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.handle("heartbeat", token, nil); err != nil {
		t.Fatal(err)
	}
	if dev := do(&viewer, "overview", input{}, 200); dev.Devices[0].State != "online" {
		t.Fatal("missing heartbeat")
	}
	do(&admin, "revoke", input{Space: b, Host: "host"}, 403)
	do(&owner, "discovery", input{Host: "host"}, 400)
	do(&viewer, "discovery", in, 409)
	snap := discovery.Snapshot{Host: "host", Version: 2, CollectedAt: now, Docker: "ok", Proxy: "ok",
		Services: []discovery.Service{{Name: "web", State: "running", Instance: "first", Project: "studio", Service: "web", Slot: 1}}}
	if _, err := db.save(token, snap); err != nil {
		t.Fatal(err)
	}
	draft := input{Space: a, Host: "host", Revision: 1}
	for _, n := range do(&owner, "discovery", draft, 200).Scan.Graph.Candidates {
		draft.Choices = append(draft.Choices, choice{Key: n.Key, Projects: []string{"共享", "新项目", "共享"}, Mode: "monitor"})
	}
	do(&viewer, "preview", draft, 403)
	do(&admin, "catalog", input{Space: b}, 403)
	bad := draft
	bad.Choices = []choice{draft.Choices[0], draft.Choices[0]}
	do(&owner, "preview", bad, 400)
	confirm := input{Space: a, Host: "host", Revision: 1, PreviewID: do(&admin, "preview", draft, 200).Plan.ID}
	do(&owner, "confirm", confirm, 409)
	do(&viewer, "confirm", confirm, 403)
	do(&admin, "cancel-preview", confirm, 200)
	do(&admin, "confirm", confirm, 409)
	if len(do(&viewer, "catalog", in, 200).Catalog.Resources) != 0 {
		t.Fatal("preview wrote resources")
	}
	confirm.PreviewID = do(&admin, "preview", draft, 200).Plan.ID
	now = now.Add(601 * time.Second)
	do(&admin, "confirm", confirm, 409)
	now = now.Add(300 * time.Second)
	do(&owner, "preview", draft, 409)
	now = now.Add(-901 * time.Second)
	stale := confirm
	stale.PreviewID = do(&admin, "preview", draft, 200).Plan.ID
	confirm.PreviewID = do(&admin, "preview", draft, 200).Plan.ID
	fail, reset := "CREATE TRIGGER failcheck BEFORE INSERT ON checks BEGIN SELECT RAISE(ABORT,'fail'); END", "DROP TRIGGER failcheck"
	if db.postgres {
		fail = "ALTER TABLE checks ADD CONSTRAINT failcheck CHECK(false)"
		reset = "ALTER TABLE checks DROP CONSTRAINT failcheck"
	}
	if _, err := db.Exec(fail); err != nil {
		t.Fatal(err)
	}
	do(&admin, "confirm", confirm, 503)
	if len(do(&owner, "catalog", in, 200).Catalog.Projects) != 0 {
		t.Fatal("partial import")
	}
	if _, err := db.Exec(reset); err != nil {
		t.Fatal(err)
	}
	results := make(chan bool, 2)
	for range 2 {
		go func() {
			o, e := db.manage("confirm", admin, confirm)
			results <- e == nil && o.Plan != nil && o.Plan.Confirmed
		}()
	}
	for range 2 {
		if !<-results {
			t.Fatal("concurrent replay")
		}
	}
	if !do(&admin, "confirm", confirm, 200).Plan.Confirmed {
		t.Fatal("replay")
	}
	do(&admin, "confirm", stale, 409)
	c := do(&viewer, "catalog", in, 200).Catalog
	query := input{Space: a, Target: c.Resources[0].Key, Revision: 24}
	do(&viewer, "history", query, 200)
	boardInput := input{Space: a, Target: c.Projects[0].ID, Revision: 24}
	if do(&viewer, "workbench", boardInput, 200).Board.Effective[c.Resources[0].Key]["Interval"] != 30 {
		t.Fatal("project policy")
	}
	do(&viewer, "scope-policy", boardInput, 403)
	boardInput.Space = b
	do(&viewer, "workbench", boardInput, 403)
	do(&owner, "workbench", boardInput, 409)
	for _, op := range []string{"ack", "policy", "save-policy", "mute", "save-destination", "remove-destination", "hosted-list", "hosted-preview", "hosted-bind", "hosted-renew", "hosted-revoke", "assertion", "protocol", "notifications", "channel", "test-channel"} {
		do(&viewer, op, query, 403)
	}
	query.Revision = 30
	do(&admin, "history", query, 400)
	query.Revision = 1
	query.Space = b
	do(&viewer, "history", query, 403)
	if c.Generation != 1 || len(c.Projects) != 2 || len(c.Resources) != 2 || len(c.Resources[0].Projects) != 2 || len(c.Resources[0].Checks) != 1 {
		t.Fatal("catalog")
	}
	if len(do(&owner, "catalog", input{Space: b}, 200).Catalog.Resources) != 0 {
		t.Fatal("scope")
	}
	edit := input{Space: a, Generation: 1, Name: c.Projects[0].ID, Title: "改名"}
	do(&owner, "project-rename", edit, 200)
	edit.Title = c.Projects[1].Title
	do(&admin, "project-merge", edit, 409)
	edit.Generation++
	do(&admin, "project-merge", edit, 409)
	edit.Digest = do(&admin, "merge-preview", edit, 200).Merge.Digest
	do(&admin, "project-merge", edit, 200)
	draft.Generation = 3
	draft.Choices[0].Mode = "ignore"
	draft.Choices[1].Mode = "record"
	draft.Choices[1].Projects = []string{edit.Title}
	confirm.PreviewID = do(&admin, "preview", draft, 200).Plan.ID
	do(&admin, "confirm", confirm, 200)
	c = do(&owner, "catalog", in, 200).Catalog
	if len(c.Projects) != 1 || len(c.Resources) != 2 || len(c.Resources[0].Projects) != 1 || len(c.Resources[0].Checks)+len(c.Resources[1].Checks) != 1 {
		t.Fatal("update")
	}
	draft.Generation++
	confirm.PreviewID = do(&admin, "preview", draft, 200).Plan.ID
	snap.CollectedAt = now.Add(time.Second)
	snap.Docker = "denied"
	snap.Services = nil
	if _, err := db.save(token, snap); err != nil {
		t.Fatal(err)
	}
	do(&admin, "confirm", confirm, 409)
	latest := do(&viewer, "discovery", in, 200).Scan
	if latest.Revision != 2 || latest.Graph.Docker != "denied" || len(latest.Graph.Candidates) != 1 {
		t.Fatal("missing incomplete scan")
	}
	in.Revision = 1
	first := do(&viewer, "discovery", in, 200).Scan
	if first.Revision != 1 || first.States["first"] != "running" || len(first.Graph.Candidates) != 2 {
		t.Fatal("missing prior snapshot")
	}
	in.Revision = 0
	do(&viewer, "discovery", input{Space: b, Host: "host"}, 403)
	do(&owner, "discovery", input{Space: b, Host: "host"}, 409)
	do(&owner, "discovery", input{Space: a, Host: "host", Revision: -1}, 400)
	do(&viewer, "discovery", input{Space: a, Host: "host", Revision: 3}, 409)
	pending := do(&admin, "rotate", in, 200).Code
	grant = do(&admin, "invite", input{Space: a, Name: "pending", Role: "viewer"}, 200).Code
	do(&owner, "role", input{Space: a, Name: "manager", Role: "viewer"}, 200)
	if _, err = db.pair("host", pending); err == nil {
		t.Fatal("stale admin grant")
	}
	do(&admin, "revoke", in, 403)
	do(&viewer, "login", input{Name: "pending", Password: password, Code: grant}, 401)
	do(&owner, "remove", input{Space: a, Name: "manager"}, 200)
	do(&admin, "overview", input{Space: a}, 403)
	do(&owner, "revoke", in, 200)
	if _, err = db.handle("heartbeat", token, nil); err == nil {
		t.Fatal("credential survived revoke")
	}
	do(&owner, "rotate", in, 200)
	do(&owner, "cancel-pair", in, 200)
	grant = do(&owner, "invite", input{Space: b, Name: "guest", Role: "viewer"}, 200).Code
	do(&viewer, "login", input{Name: "guest", Password: secret(), Code: grant}, 401)
	do(&viewer, "login", input{Name: "guest", Password: password, Code: grant}, 200)
	if s := do(&viewer, "overview", input{Space: b}, 200); len(s.Spaces) != 2 || len(s.Devices) != 0 {
		t.Fatal("cross-space leakage")
	}
	prior := owner
	do(&owner, "password", input{Password: password, NewPassword: secret()}, 200)
	do(&prior, "overview", input{}, 401)
	do(&owner, "logout", input{}, 200)
	do(&owner, "overview", input{}, 401)
	if _, err = db.OwnerCode("guest", "工作室", true); err == nil {
		t.Fatal("reset viewer")
	}
	if _, err = db.OwnerCode("owner", "工作室", true); err != nil {
		t.Fatal(err)
	}
	now = now.Add(sessionLife)
	do(&viewer, "overview", input{}, 401)
}

func TestOriginAndLoginLimit(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	db, err := contractStore(t, dir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	h := db.Handler()
	for i := 0; i < 10; i++ {
		req := httptest.NewRequest("POST", "https://lab/api/console/v1/login", bytes.NewBufferString(`{"name":"user"}`))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Pascal", "console")
		want := 400
		if i == 0 {
			req.Header.Set("Origin", "https://other")
			want = 403
		}
		if i == 9 {
			want = 429
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("step %d got %d", i, w.Code)
		}
	}
}
