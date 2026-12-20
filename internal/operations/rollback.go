package operations

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
)

// A checkpoint is published only for the replacement instance observed after
// compose up, including a replacement which failed its health check.
type checkpoint struct {
	Scope  string
	OldRef string
	OldID  string
	NewID  string
}

func checkpointPath(p Policy, r Result) string {
	return filepath.Join(p.State, "rollback-"+r.Target+"-"+r.Container+".json")
}

func planRollback(ctx context.Context, p Policy, r Result, cmd command) Result {
	if r.Action == "upgrade" {
		ref, err := p.docker(ctx, cmd, "container", "inspect", "--format", "{{.Config.Image}}", r.Container)
		if err != nil || !pinned.MatchString(ref) {
			return r.fail("rejected", "previous_image_not_pinned")
		}
		old, err := p.docker(ctx, cmd, "image", "inspect", "--format", "{{.Id}}", ref)
		if err != nil || old != r.Image {
			return r.fail("rejected", "previous_image_missing")
		}
		r.Previous = ref
		return r
	}
	file := checkpointPath(p, r)
	if !plainPath(file, false) {
		return r.fail("rejected", "no_rollback_point")
	}
	var c checkpoint
	data, err := os.ReadFile(file)
	if err != nil || json.Unmarshal(data, &c) != nil || c.Scope != r.rollbackScope || c.NewID != r.Image || !pinned.MatchString(c.OldRef) {
		return r.fail("rejected", "rollback_point_mismatch")
	}
	old, err := p.docker(ctx, cmd, "image", "inspect", "--format", "{{.Id}}", c.OldRef)
	if err != nil || old != c.OldID || old == r.Image {
		return r.fail("rejected", "previous_image_missing")
	}
	r.Previous, r.Desired = r.Desired, c.OldRef
	r.ReconcileCompose = true
	return r
}

func stagedJSON(state string, value any) (string, error) {
	f, err := os.CreateTemp(state, ".pending-*.json")
	if err != nil {
		return "", err
	}
	if err = json.NewEncoder(f).Encode(value); err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		os.Remove(f.Name())
		return "", err
	}
	return f.Name(), nil
}

func replaceService(ctx context.Context, p Policy, r Result, cmd command, id string) Result {
	s := p.Upgrade[r.Target]
	args := []string{"up", "--detach", "--no-deps", "--no-build", "--pull", "never", "--wait", "--wait-timeout", "90"}
	var point string
	if r.Action == "rollback" {
		// Reconstruct only the image override. Never pass a stored document to Compose.
		overlay := map[string]any{"services": map[string]any{s.Service: map[string]string{"image": r.Desired}}}
		file, err := stagedJSON(p.State, overlay)
		if err != nil {
			return r.fail("failed", "override_unavailable")
		}
		defer os.Remove(file)
		args = append([]string{"--file", file}, args...)
	} else if s.AllowRollback {
		var err error
		point, err = stagedJSON(p.State, checkpoint{r.rollbackScope, r.Previous, r.Image, id})
		if err != nil {
			return r.fail("failed", "checkpoint_unavailable")
		}
		defer os.Remove(point)
	}
	_, err := p.docker(ctx, cmd, s.args(args...)...)
	after := current(ctx, p, r, cmd)
	if after.Status == "rejected" || after.Image != id || after.Container == r.Container {
		return r.fail("uncertain", r.Action+"_unconfirmed")
	}
	if point != "" && os.Link(point, checkpointPath(p, after)) != nil {
		return after.fail("uncertain", "checkpoint_unavailable")
	}
	after.RollbackReady = point != ""
	if err != nil || (after.State != "running/healthy" && after.State != "running/none") {
		return after.fail("uncertain", r.Action+"_check_failed")
	}
	after.Status = "completed"
	return after
}
