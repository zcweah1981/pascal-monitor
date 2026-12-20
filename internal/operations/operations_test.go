package operations

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func setup(t *testing.T) Policy {
	t.Helper()
	base := t.TempDir()
	data := filepath.Join(base, "data")
	state := filepath.Join(base, "state")
	for _, p := range []string{data, state} {
		if err := os.Mkdir(p, 0700); err != nil {
			t.Fatal(err)
		}
	}
	file := filepath.Join(base, "compose.yaml")
	if err := os.WriteFile(file, []byte("services: {}"), 0600); err != nil {
		t.Fatal(err)
	}
	return Policy{Version: 1, State: state, Socket: filepath.Join(base, "docker.sock"), Restart: map[string]string{"web": "docs-web-1"}, Upgrade: map[string]Service{"web": {Project: "docs", File: file, Service: "web"}}, Backup: map[string]string{"docs": data}}
}

func TestBackupRoundTrip(t *testing.T) {
	p := setup(t)
	dir := p.Backup["docs"]
	if err := os.Mkdir(filepath.Join(dir, "files"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "files", "hello.txt"), []byte("hello"), 0600); err != nil {
		t.Fatal(err)
	}
	run := func(args ...string) Result { return execute(context.Background(), p, args, nil) }
	plan := run("backup", "docs")
	if r := plan; r.Status != "preview" || r.Confirm == "" {
		t.Fatal(r)
	}
	if entries, _ := os.ReadDir(p.State); len(entries) != 0 {
		t.Fatal("preview wrote files")
	}
	if r := run("backup", "docs", "--confirm", "other"); r.Status != "rejected" {
		t.Fatal(r)
	}
	r := run("backup", "docs", "--confirm", plan.Confirm)
	if r.Status != "completed" || r.Files != 1 || r.Bytes != 5 || r.Digest == "" {
		t.Fatal(r)
	}
	path := filepath.Join(p.State, "docs-"+r.Digest+".tar.gz")
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	gz, err := gzip.NewReader(f)
	if err != nil {
		t.Fatal(err)
	}
	tr := tar.NewReader(gz)
	var found bool
	for {
		h, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		if h.Name == "files/hello.txt" {
			b, _ := io.ReadAll(tr)
			found = bytes.Equal(b, []byte("hello"))
		}
	}
	gz.Close()
	f.Close()
	if !found || run("verify", "docs", r.Digest).Status != "verified" {
		t.Fatal("restore/verification failed")
	}
	if err := os.WriteFile(path, []byte("damaged"), 0600); err != nil {
		t.Fatal(err)
	}
	if run("verify", "docs", r.Digest).Status != "failed" {
		t.Fatal("corruption accepted")
	}
	audit, err := os.ReadFile(filepath.Join(p.State, "audit.jsonl"))
	if err != nil || !bytes.Contains(audit, []byte("started")) || !bytes.Contains(audit, []byte("completed")) || bytes.Contains(audit, []byte("hello")) {
		t.Fatal("missing or unsafe audit")
	}
}

func TestNoImplicitActions(t *testing.T) {
	p := setup(t)
	for _, args := range [][]string{{}, {"exec", "web"}, {"restart", "-all"}, {"restart", "db"}, {"upgrade", "web", "--shell", "cmd"}, {"verify", "docs", "../private"}, {"backup", "docs", "--confirm", "other"}} {
		if r := execute(context.Background(), p, args, nil); r.Status != "rejected" {
			t.Fatal(args, r)
		}
	}
	p.Backup["docs"] = filepath.Dir(p.State)
	if r := execute(context.Background(), p, []string{"backup", "docs", "--confirm", "docs"}, nil); r.Status != "rejected" {
		t.Fatal(r)
	}
}
func TestPolicyAndBackupGuards(t *testing.T) {
	p := setup(t)
	path := filepath.Join(filepath.Dir(p.State), "policy.json")
	body, err := json.Marshal(p)
	if err != nil {
		t.Fatal(err)
	}
	for _, value := range []string{string(body), string(body) + " {}", strings.Replace(string(body), "version", "bad", 1), strings.Replace(string(body), `"version":1`, `"version":2`, 1)} {
		if err := os.WriteFile(path, []byte(value), 0600); err != nil {
			t.Fatal(err)
		}
		if _, ok := load(path); ok != (value == string(body)) {
			t.Fatal("unexpected policy decision")
		}
	}
	token := execute(context.Background(), p, []string{"backup", "docs"}, nil).Confirm
	run := func(ctx context.Context) Result {
		return execute(ctx, p, []string{"backup", "docs", "--confirm", token}, nil)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if run(ctx).Status != "failed" {
		t.Fatal("cancellation ignored")
	}
	file := filepath.Join(p.Backup["docs"], "large")
	if err := os.WriteFile(file, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Truncate(file, 1<<30+1); err != nil {
		t.Fatal(err)
	}
	if run(context.Background()).Status != "failed" {
		t.Fatal("source limit ignored")
	}
	entries, err := os.ReadDir(p.State)
	if err != nil || len(entries) != 1 || entries[0].Name() != "audit.jsonl" {
		t.Fatal("partial output")
	}
	if err := os.Mkdir(filepath.Join(p.State, "active.lock"), 0700); err != nil {
		t.Fatal(err)
	}
	if run(context.Background()).Reason != "busy_or_unwritable" {
		t.Fatal("lock ignored")
	}
}

func TestBackupRefusesSymlink(t *testing.T) {
	p := setup(t)
	if err := os.Symlink(p.State, filepath.Join(p.Backup["docs"], "outside")); err != nil {
		t.Skip("symlinks unavailable")
	}
	token := execute(context.Background(), p, []string{"backup", "docs"}, nil).Confirm
	if r := execute(context.Background(), p, []string{"backup", "docs", "--confirm", token}, nil); r.Status != "failed" {
		t.Fatal(r)
	}
}
func TestLocalCLI(t *testing.T) {
	p := setup(t)
	original := policyPath
	t.Cleanup(func() { policyPath = original })
	policyPath = filepath.Join(filepath.Dir(p.State), "operations.json")
	call := func(code int, args ...string) Result {
		t.Helper()
		var out bytes.Buffer
		var r Result
		if Run(context.Background(), args, &out) != code || json.Unmarshal(out.Bytes(), &r) != nil {
			t.Fatal(out.String())
		}
		return r
	}
	if call(1, "backup", "docs").Reason != "policy_unavailable" {
		t.Fatal("missing policy accepted")
	}
	write := func() {
		b, err := json.Marshal(p)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(policyPath, b, 0600); err != nil {
			t.Fatal(err)
		}
	}
	write()
	plan := call(0, "backup", "docs")
	if plan.Status != "preview" || !hexID.MatchString(plan.Confirm) {
		t.Fatal(plan)
	}
	p.Backup["docs"] = t.TempDir()
	write()
	if call(1, "backup", "docs", "--confirm", plan.Confirm).Reason != "stale_confirmation" {
		t.Fatal("directory changed")
	}
	plan = call(0, "backup", "docs")
	r := call(0, "backup", "docs", "--confirm", plan.Confirm)
	if call(0, "verify", "docs", r.Digest).Status != "verified" {
		t.Fatal(r)
	}
	if call(0, "backup", "docs", "--confirm", plan.Confirm).Status != "unchanged" {
		t.Fatal("duplicate archive")
	}
}
