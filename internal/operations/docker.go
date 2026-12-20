package operations

import (
	"bytes"
	"context"

	"encoding/json"
	"errors"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// All arguments are constructed here. Never invoke a shell, inherit a Docker
// context or allow an operator to append flags to a predefined command.
type command func(context.Context, ...string) (string, error)

type limitedOutput struct{ buf bytes.Buffer }

func (w *limitedOutput) Write(b []byte) (int, error) {
	if w.buf.Len()+len(b) > 1<<20 {
		return 0, errors.New("output limit")
	}
	return w.buf.Write(b)
}

func dockerCommand(ctx context.Context, args ...string) (string, error) {
	c := exec.CommandContext(ctx, "/usr/bin/docker", args...)
	c.Env = []string{"PATH=/usr/bin:/bin", "COMPOSE_REMOVE_ORPHANS=false", "COMPOSE_INTERACTIVE_NO_CLI=1"}
	c.Dir = "/"
	c.WaitDelay = 2 * time.Second
	var out limitedOutput
	c.Stdout = &out
	err := c.Run()
	return strings.TrimSpace(out.buf.String()), err
}

func (p Policy) docker(ctx context.Context, cmd command, args ...string) (string, error) {
	return cmd(ctx, append([]string{"--host", "unix://" + p.Socket}, args...)...)
}

func (s Service) args(args ...string) []string {
	base := []string{"compose", "--project-name", s.Project, "--file", s.File}
	return append(append(base, args...), s.Service)
}

const describe = "{{.Name}}|{{.Id}}|{{.State.Status}}|{{.Image}}|{{.State.StartedAt}}|{{if (index .State \"Health\")}}{{.State.Health.Status}}{{else}}none{{end}}"

var pinned = regexp.MustCompile(`^[a-z0-9][a-z0-9._:/-]*@sha256:[a-f0-9]{64}$`)

func current(ctx context.Context, p Policy, r Result, cmd command) Result {
	target := p.Restart[r.Target]
	if r.Action == "upgrade" {
		s := p.Upgrade[r.Target]
		id, err := p.docker(ctx, cmd, "container", "ls", "--all", "--quiet", "--no-trunc", "--filter", "label=com.docker.compose.project="+s.Project, "--filter", "label=com.docker.compose.service="+s.Service)
		if err != nil || !hexID.MatchString(id) {
			return r.fail("rejected", "requires_one_container")
		}
		target = id
	}
	raw, err := p.docker(ctx, cmd, "container", "inspect", "--format", describe, target)
	v := strings.Split(raw, "|")
	if err != nil || len(v) != 6 || (r.Action != "upgrade" && v[0] != "/"+target) {
		return r.fail("rejected", "inspect_failed")
	}
	v = v[1:]
	if !hexID.MatchString(v[0]) || !strings.HasPrefix(v[2], "sha256:") || !hexID.MatchString(v[2][7:]) || !name.MatchString(v[1]) || !name.MatchString(v[4]) {
		return r.fail("rejected", "inspect_failed")
	}
	if r.Action == "upgrade" && target != v[0] {
		return r.fail("rejected", "instance_changed")
	}
	if _, err = time.Parse(time.RFC3339Nano, v[3]); err != nil {
		return r.fail("rejected", "invalid_start_time")
	}
	r.startTime = v[3]
	r.Container, r.State, r.Image = v[0], v[1]+"/"+v[4], v[2]
	return r
}

func inspect(ctx context.Context, p Policy, r Result, cmd command) Result {
	r = current(ctx, p, r, cmd)
	if r.Status == "rejected" {
		return r
	}
	if r.Action == "status" {
		r.Status = "observed"
		return r
	}
	if !strings.HasPrefix(r.State, "running/") {
		return r.fail("rejected", "not_running")
	}
	binding := []string{r.Action, r.Target, p.Socket, r.Container, r.startTime}
	if r.Action == "upgrade" {
		s := p.Upgrade[r.Target]
		// --images can return dependency images too. Select only the named service.
		raw, err := p.docker(ctx, cmd, s.args("config", "--no-env-resolution", "--format", "json")...)
		var model struct {
			Services map[string]struct {
				Image  string
				Scale  *int
				Deploy struct{ Replicas *int }
			}
		}
		if err != nil || json.Unmarshal([]byte(raw), &model) != nil {
			return r.fail("rejected", "invalid_compose")
		}
		svc := model.Services[s.Service]
		if !pinned.MatchString(svc.Image) {
			return r.fail("rejected", "require_pinned_image")
		}
		if svc.Scale != nil && *svc.Scale != 1 || svc.Deploy.Replicas != nil && *svc.Deploy.Replicas != 1 {
			return r.fail("rejected", "requires_one_container")
		}
		hash, err := p.docker(ctx, cmd, s.args("config", "--hash")...)
		fields := strings.Fields(hash)
		if err != nil || len(fields) != 2 || fields[0] != s.Service || !hexID.MatchString(fields[1]) {
			return r.fail("rejected", "invalid_service_hash")
		}
		r.Desired = svc.Image
		binding = append(binding, s.Project, s.File, s.Service, r.Desired, fields[1], strconv.FormatBool(s.AllowPull))
	}
	r.Confirm = confirmation(binding...)
	return r
}

func change(ctx context.Context, p Policy, r Result, cmd command) Result {
	if r.Action == "restart" {
		_, err := p.docker(ctx, cmd, "container", "restart", "--timeout", "20", r.Container)
		if err != nil {
			return r.fail("uncertain", "restart_unconfirmed")
		}
		wait, cancel := context.WithTimeout(ctx, 90*time.Second)
		defer cancel()
		after := current(wait, p, r, cmd)
		for after.Status != "rejected" && after.Container == r.Container && after.State == "running/starting" {
			select {
			case <-wait.Done():
				return r.fail("uncertain", "health_timeout")
			case <-time.After(2 * time.Second):
				after = current(wait, p, r, cmd)
			}
		}
		if after.Status == "rejected" || after.Container != r.Container || after.startTime == r.startTime || (after.State != "running/none" && after.State != "running/healthy") {
			return r.fail("uncertain", "restart_check_failed")
		}
		after.Status = "completed"
		return after
	}
	s := p.Upgrade[r.Target]
	imageID := func() (string, error) {
		return p.docker(ctx, cmd, "image", "inspect", "--format", "{{.Id}}", r.Desired)
	}
	id, err := imageID()
	if err != nil {
		if !s.AllowPull {
			return r.fail("failed", "image_not_available_locally")
		}
		if _, err = p.docker(ctx, cmd, "image", "pull", "--quiet", r.Desired); err != nil {
			return r.fail("failed", "pull_failed")
		}
		id, err = imageID()
	}
	if err != nil || !strings.HasPrefix(id, "sha256:") || !hexID.MatchString(id[7:]) {
		return r.fail("failed", "image_check_failed")
	}
	before := inspect(ctx, p, r, cmd)
	if before.Status != "preview" || before.Confirm != r.confirmed {
		return r.fail("rejected", "target_changed")
	}
	if id == r.Image {
		r.Status = "unchanged"
		return r
	}
	_, err = p.docker(ctx, cmd, s.args("up", "--detach", "--no-deps", "--no-build", "--pull", "never", "--wait", "--wait-timeout", "90")...)
	if err != nil {
		return r.fail("uncertain", "upgrade_unconfirmed")
	}
	after := current(ctx, p, r, cmd)
	if after.Status == "rejected" || after.Image != id || (after.State != "running/healthy" && after.State != "running/none") {
		return r.fail("uncertain", "upgrade_check_failed")
	}
	after.Status = "completed"
	return after
}
