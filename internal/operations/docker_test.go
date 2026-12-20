package operations

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestDockerActions(t *testing.T) {
	p := setup(t)
	id := strings.Repeat("a", 64)
	image := "sha256:" + strings.Repeat("b", 64)
	next := "sha256:" + strings.Repeat("c", 64)
	pin := "example/web@sha256:" + strings.Repeat("d", 64)
	config := strings.Repeat("e", 64)
	start := "2026-01-01T00:00:00Z"
	status := "running"
	cached, failUp, multiple, drift := false, false, false, false
	restarts, ups, pulls := 0, 0, 0
	svc := p.Upgrade["web"]
	cmd := func(ctx context.Context, args ...string) (string, error) {
		if args[0] != "--host" || args[1] != "unix://"+p.Socket {
			t.Fatal(args)
		}
		args = args[2:]
		is := func(v ...string) bool { return slices.Equal(args, v) }
		switch {
		case is("container", "inspect", "--format", describe, "docs-web-1"), is("container", "inspect", "--format", describe, id):
			return strings.Join([]string{"/docs-web-1", id, status, image, start, "none"}, "|"), nil
		case is("container", "ls", "--all", "--quiet", "--no-trunc", "--filter", "label=com.docker.compose.project=docs", "--filter", "label=com.docker.compose.service=web"):
			if multiple {
				return id + "\n" + id, nil
			}
			return id, nil
		case is("container", "restart", "--timeout", "20", id):
			restarts++
			start = "2026-01-01T01:00:00Z"
			return "", nil
		case is(svc.projectArgs("config", "--no-env-resolution", "--format", "json")...):
			return fmt.Sprintf(`{"services":{"db":{"image":"private"},"web":{"image":"%s","environment":{"key":"private"}}}}`, pin), nil
		case is(svc.args("config", "--hash")...):
			return "web " + config, nil
		case is("image", "inspect", "--format", "{{.Id}}", pin):
			if !cached {
				return "", errors.New("private")
			}
			if drift {
				config = strings.Repeat("f", 64)
			}
			return next, nil
		case is("image", "pull", "--quiet", pin):
			pulls++
			cached = true
			return "", nil
		case is(svc.args("up", "--detach", "--no-deps", "--no-build", "--pull", "never", "--wait", "--wait-timeout", "90")...):
			ups++
			if failUp {
				return "", context.DeadlineExceeded
			}
			id = strings.Repeat("1", 64)
			image = next
			return "", nil
		default:
			t.Fatal("unexpected command", args)
			return "", nil
		}
	}
	run := func(expect string, args ...string) Result {
		t.Helper()
		r := execute(context.Background(), p, args, cmd)
		if r.Status != expect {
			t.Fatalf("%s: expected %s, got %+v", args[0], expect, r)
		}
		return r
	}
	run("observed", "status", "web")
	run("rejected", "status", "web", "--confirm", "web")
	status = "exited"
	run("rejected", "restart", "web")
	status = "running"
	token := run("preview", "restart", "web").Confirm
	run("completed", "restart", "web", "--confirm", token)
	run("rejected", "restart", "web", "--confirm", token)
	multiple = true
	run("rejected", "upgrade", "web")
	multiple = false
	old := pin
	pin = "example/web:latest"
	run("rejected", "upgrade", "web")
	pin = old
	token = run("preview", "upgrade", "web").Confirm
	run("failed", "upgrade", "web", "--confirm", token)
	if pulls != 0 || ups != 0 || restarts != 1 {
		t.Fatal("unexpected mutation")
	}
	svc.AllowPull = true
	p.Upgrade["web"] = svc
	run("rejected", "upgrade", "web", "--confirm", token)
	token = run("preview", "upgrade", "web").Confirm
	drift = true
	run("rejected", "upgrade", "web", "--confirm", token)
	if pulls != 1 || ups != 0 {
		t.Fatal("service changed while pulling")
	}
	drift = false
	token = run("preview", "upgrade", "web").Confirm
	failUp = true
	run("uncertain", "upgrade", "web", "--confirm", token)
	failUp = false
	run("completed", "upgrade", "web", "--confirm", token)
	token = run("preview", "upgrade", "web").Confirm
	run("unchanged", "upgrade", "web", "--confirm", token)
	if ups != 2 || pulls != 1 || restarts != 1 {
		t.Fatal("unexpected retry")
	}
	audit, err := os.ReadFile(filepath.Join(p.State, "audit.jsonl"))
	if err != nil || strings.Contains(string(audit), "private") || strings.Contains(string(audit), token) {
		t.Fatal("unsafe audit")
	}
}
