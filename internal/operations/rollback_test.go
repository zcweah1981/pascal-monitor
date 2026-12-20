package operations

import (
	"context"
	"errors"
	"os"
	"slices"
	"strings"
	"testing"
)

func TestRollbackBoundToUpgrade(t *testing.T) {
	p := setup(t)
	ctx := context.Background()
	if r := execute(ctx, p, []string{"rollback", "web"}, nil); r.Reason != "rollback_not_allowed" {
		t.Fatal(r)
	}
	s := p.Upgrade["web"]
	s.AllowRollback = true
	p.Upgrade["web"] = s
	oldID := "sha256:" + strings.Repeat("a", 64)
	nextID := "sha256:" + strings.Repeat("b", 64)
	oldRef := "example/web@sha256:" + strings.Repeat("c", 64)
	nextRef := "example/web@sha256:" + strings.Repeat("d", 64)
	container := strings.Repeat("1", 64)
	newContainer := strings.Repeat("2", 64)
	image := oldID
	health := "healthy"
	missing := false
	ups := 0
	config := strings.Repeat("e", 64)
	var overlay string
	cmd := func(_ context.Context, args ...string) (string, error) {
		args = args[2:]
		is := func(want ...string) bool { return slices.Equal(args, want) }
		switch {
		case args[0] == "container" && args[1] == "ls":
			return container, nil
		case is("container", "inspect", "--format", describe, container):
			return strings.Join([]string{"/docs-web-1", container, "running", image, "2026-01-01T00:00:00Z", health}, "|"), nil
		case is("container", "inspect", "--format", "{{.Config.Image}}", container):
			return oldRef, nil
		case is("image", "inspect", "--format", "{{.Id}}", oldRef):
			if missing {
				return "", errors.New("absent")
			}
			return oldID, nil
		case is("image", "inspect", "--format", "{{.Id}}", nextRef):
			return nextID, nil
		case is(s.projectArgs("config", "--no-env-resolution", "--format", "json")...):
			return `{"services":{"web":{"image":"` + nextRef + `"}}}`, nil
		case is(s.args("config", "--hash")...):
			return "web " + config, nil
		case slices.Contains(args, "up"):
			ups++
			if !slices.Contains(args, "--no-deps") || args[len(args)-1] != "web" || slices.Contains(args, "--build") {
				t.Fatal(args)
			}
			if ups == 1 {
				container, image, health = newContainer, nextID, "unhealthy"
				return "", errors.New("unhealthy")
			}
			if args[5] != "--file" {
				t.Fatal(args)
			}
			overlay = args[6]
			data, err := os.ReadFile(overlay)
			if err != nil || string(data) != `{"services":{"web":{"image":"`+oldRef+`"}}}`+"\n" {
				t.Fatal("unexpected override")
			}
			container, image, health = strings.Repeat("3", 64), oldID, "healthy"
			return "", nil
		default:
			t.Fatal("unexpected command", args)
			return "", nil
		}
	}
	call := func(op string, token ...string) Result {
		args := []string{op, "web"}
		if len(token) > 0 {
			args = append(args, "--confirm", token[0])
		}
		return execute(ctx, p, args, cmd)
	}
	if r := call("rollback"); r.Reason != "no_rollback_point" {
		t.Fatal(r)
	}
	if r := call("upgrade", call("upgrade").Confirm); r.Status != "uncertain" || !r.RollbackReady {
		t.Fatal(r)
	}
	plan := call("rollback")
	if plan.Desired != oldRef || plan.Status != "preview" {
		t.Fatal(plan)
	}
	missing = true
	if r := call("rollback", plan.Confirm); r.Reason != "previous_image_missing" {
		t.Fatal(r)
	}
	missing = false
	original := config
	config = strings.Repeat("f", 64)
	if r := call("rollback", plan.Confirm); r.Reason != "rollback_point_mismatch" {
		t.Fatal(r)
	}
	config = original
	if r := call("rollback", plan.Confirm); r.Status != "completed" || r.Image != oldID || !r.ReconcileCompose {
		t.Fatal(r)
	}
	if _, err := os.Stat(overlay); !os.IsNotExist(err) {
		t.Fatal("override retained")
	}
	if r := call("rollback", plan.Confirm); r.Status != "rejected" || ups != 2 {
		t.Fatal(r)
	}
}
