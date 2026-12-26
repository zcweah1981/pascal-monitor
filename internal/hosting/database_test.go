package hosting

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/go-sql-driver/mysql"
)

func TestSupabaseIndependent(t *testing.T) {
	ref := "abcdefghijklmnopqrst"
	code := 200
	client := Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "api.supabase.com" || r.Method != "GET" || r.Header.Get("Authorization") != "Bearer fixture-only" {
			t.Fatal("unexpected request")
		}
		body := "[]"
		switch r.URL.Path {
		case "/v1/projects":
			body = `[{"ref":"abcdefghijklmnopqrst","name":"demo","database":{"host":"private"}},{"ref":"bcdefghijklmnopqrstu","name":"other"}]`
		case "/v1/projects/" + ref + "/health":
			if strings.Join(r.URL.Query()["services"], ",") != "rest,db" {
				t.Fatal("service selection")
			}
			body = `[{"name":"rest","status":"ACTIVE_HEALTHY"},{"name":"db","status":"UNHEALTHY","error":"private"}]`
		default:
			t.Fatal("endpoint")
		}
		return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	p := client.Open(context.Background(), Access{"supabase", ref, "fixture-only"})
	rows, e := p.List()
	if e != nil || len(rows) != 1 {
		t.Fatal("scope")
	}
	s, e := p.Snapshot(rows[0])
	if e != nil || s.Health == nil || s.Health.Connection != "" || s.Health.API != "ACTIVE_HEALTHY" || s.State != "DEGRADED" {
		t.Fatal("false health")
	}
	b, _ := json.Marshal(s)
	if strings.Contains(string(b), "private") {
		t.Fatal("payload")
	}
	code = 403
	if _, e = p.Snapshot(rows[0]); e != Denied {
		t.Fatal("permission")
	}
}
func TestPublicHealth(t *testing.T) {
	a := Access{"supabase_public", "abcdefghijklmnopqrst", "sb_publishable_fixture"}
	auth, rest := 200, 401
	client := Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "abcdefghijklmnopqrst.supabase.co" || r.Header.Get("apikey") != a.Token || r.Header.Get("Authorization") != "" {
			t.Fatal("destination")
		}
		code := auth
		if r.URL.Path == "/rest/v1/public_status" && r.Method == "HEAD" && r.URL.RawQuery == "limit=0" {
			code = rest
		} else if r.URL.Path != "/auth/v1/health" || r.Method != "GET" {
			t.Fatal("unexpected request")
		}
		return &http.Response{StatusCode: code, Body: http.NoBody}, nil
	})}
	p := client.Open(context.Background(), a)
	rows, e := p.List()
	if e != nil || len(rows) != 1 {
		t.Fatal("public")
	}
	s, e := p.Snapshot(rows[0])
	if e != nil || s.State != "AUTH_ONLY" || s.Health.RestCode != 0 {
		t.Fatal("legacy access must not request the OpenAPI specification")
	}
	a.Scope += "/public_status"
	p = client.Open(t.Context(), a)
	rows, e = p.List()
	if e != nil || len(rows) != 1 {
		t.Fatal("public table")
	}
	s, e = p.Snapshot(rows[0])
	if e != nil || s.State != "RESTRICTED" || s.Health.Database != "" {
		t.Fatal("incorrect evidence")
	}
	rest = 200
	if s, e = p.Snapshot(rows[0]); e != nil || s.State != "HEALTHY" {
		t.Fatal("public health")
	}
	auth, rest = 401, 401
	if _, e = p.Snapshot(rows[0]); e != Denied {
		t.Fatal("revoked")
	}
	rows[0].Project = "different"
	auth, rest = 200, 200
	if _, e = p.Snapshot(rows[0]); e != Denied {
		t.Fatal("wrong relation")
	}
	for _, scope := range []string{"localhost", "abcdefghijklmnopqrst/", "abcdefghijklmnopqrst/../rpc", "abcdefghijklmnopqrst/t?select=id", "abcdefghijklmnopqrst/more/path"} {
		a.Scope = scope
		if a.Valid() {
			t.Fatal("invalid target", scope)
		}
	}
}
func TestPublicHealthLimited(t *testing.T) {
	for _, limitedAt := range []int{1, 2} {
		calls := 0
		client := Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
			calls++
			code := 200
			if calls == limitedAt {
				code = 429
			}
			return &http.Response{StatusCode: code, Body: http.NoBody}, nil
		})}
		p := client.Open(context.Background(), Access{"supabase_public", "abcdefghijklmnopqrst/public_status", "sb_publishable_fixture"})
		rows, err := p.List()
		if err != nil || len(rows) != 1 {
			t.Fatal("list")
		}
		if s, err := p.Snapshot(rows[0]); err != Limited || calls != limitedAt || s.Health != nil {
			t.Errorf("limited at %d: calls %d, err %v", limitedAt, calls, err)
		}
	}
}
func TestDatabaseScope(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "databases.json")
	row := profile{Space: "test", Name: "test", Engine: "postgres", User: "test", Host: "localhost", Port: 5432, Password: "private", Database: "postgres"}
	b, _ := json.Marshal([]profile{row})
	if e := os.WriteFile(file, b, 0600); e != nil {
		t.Fatal(e)
	}
	if (Access{"database", "host", "private"}).Valid() || len(profiles(dir, "other")) != 0 {
		t.Fatal("scope")
	}
	row.Password = "rotated"
	if profiles(dir, "test")[row.key()].Name != "test" {
		t.Fatal("identity")
	}
	row.Host = "different"
	if profiles(dir, "test")[row.key()].Name != "" {
		t.Fatal("target drift")
	}
	p := Client{}.Open(context.Background(), Access{Provider: "database"})
	p.DatabaseProfiles(dir, "other")
	if _, e := p.Snapshot(Choice{ID: row.key(), Env: "postgres"}); e != Missing {
		t.Fatal("missing")
	}
}

func TestMySQLFailureCodes(t *testing.T) {
	for code, want := range map[uint16]string{3118: "LOCKED", 3955: "TEMP_LOCKED", 1862: "PASSWORD_EXPIRED", 1044: "DENIED", 1045: "DENIED", 1040: "FAILED"} {
		err := fmt.Errorf("connect: %w", &mysql.MySQLError{Number: code, Message: "private account details"})
		if got := failure(err); got != want {
			t.Errorf("%d: got %s, want %s", code, got, want)
		}
	}
}
