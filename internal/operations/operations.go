// Package operations runs explicit, host-local maintenance actions.
// No discovery input, network request or shell string can authorize a change.
package operations

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"
)

type Policy struct {
	AgentSHA256 string             `json:"agentSHA256,omitempty"`
	Snapshot    string             `json:"snapshot"`
	Restore     map[string]bool    `json:"restore"`
	Version     int                `json:"version"`
	State       string             `json:"state"`
	Socket      string             `json:"socket"`
	Restart     map[string]string  `json:"restart"`
	Upgrade     map[string]Service `json:"upgrade"`
	Backup      map[string]string  `json:"backup"`
}

type Service struct {
	Project       string `json:"project"`
	File          string `json:"file"`
	Service       string `json:"service"`
	AllowRollback bool   `json:"allowRollback"`
	AllowPull     bool   `json:"allowPull"`
}

type Result struct {
	ReconcileCompose bool   `json:"reconcileCompose,omitempty"`
	RollbackReady    bool   `json:"rollbackReady,omitempty"`
	Previous         string `json:"previous,omitempty"`
	rollbackScope    string
	Impact           *Impact `json:"impact,omitempty"`
	Output           string  `json:"output,omitempty"`
	startTime        string
	confirmed        string
	Action           string `json:"action,omitempty"`
	Target           string `json:"target,omitempty"`
	Status           string `json:"status"`
	Reason           string `json:"reason,omitempty"`
	Confirm          string `json:"confirm,omitempty"`
	Container        string `json:"container,omitempty"`
	State            string `json:"state,omitempty"`
	Image            string `json:"image,omitempty"`
	Desired          string `json:"desired,omitempty"`
	Digest           string `json:"digest,omitempty"`
	Files            int    `json:"files,omitempty"`
	Bytes            int64  `json:"bytes,omitempty"`
}

var name = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$`)
var hexID = regexp.MustCompile(`^[a-f0-9]{64}$`)

func plainPath(path string, dir bool) bool {
	if !filepath.IsAbs(path) || filepath.Clean(path) != path || filepath.Dir(path) == path {
		return false
	}
	real, err := filepath.EvalSymlinks(path)
	if err != nil || real != path {
		return false
	}
	info, err := os.Stat(path)
	return err == nil && (dir && info.IsDir() || !dir && info.Mode().IsRegular())
}

func load(path string) (Policy, bool) {
	var p Policy
	if !plainPath(path, false) {
		return p, false
	}
	f, err := os.Open(path)
	if err != nil {
		return p, false
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || st.Size() > 65536 || runtime.GOOS == "linux" && st.Mode().Perm()&0027 != 0 {
		return p, false
	}
	d := json.NewDecoder(f)
	d.DisallowUnknownFields()
	if d.Decode(&p) != nil || d.Decode(new(any)) != io.EOF || p.Version != 1 || !plainPath(p.State, true) {
		return p, false
	}
	dir, err := os.Stat(p.State)
	return p, err == nil && (runtime.GOOS != "linux" || dir.Mode().Perm()&0077 == 0)
}

// A dedicated test build can use an isolated policy without installing it.
var policyPath = "/etc/pascal-monitor/operations.json"

func Run(ctx context.Context, args []string, out io.Writer) int {
	p, ok := load(policyPath)
	r := Result{Status: "rejected", Reason: "policy_unavailable"}
	if ok {
		ctx, cancel := context.WithTimeout(ctx, 15*time.Minute)
		defer cancel()
		r = execute(ctx, p, args, dockerCommand)
	}
	if json.NewEncoder(out).Encode(r) != nil {
		return 1
	}
	switch r.Status {
	case "preview", "completed", "verified", "unchanged", "observed":
		return 0
	case "uncertain":
		return 2
	default:
		return 1
	}
}

func (r Result) fail(status, reason string) Result {
	r.Confirm = ""
	r.Status, r.Reason = status, reason
	return r
}

func confirmation(fields ...string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(strings.Join(fields, "\x00"))))
}

func execute(ctx context.Context, p Policy, args []string, cmd command) Result {
	if len(args) < 2 || !name.MatchString(args[1]) {
		return Result{Status: "rejected", Reason: "invalid_request"}
	}
	action, target := args[0], args[1]
	r := Result{Target: target}
	switch action {
	case "backup", "verify", "restore":
		src := p.Backup[target]
		if src == "" || overlap(src, p.State) || action == "backup" && !plainPath(src, true) {
			return r.fail("rejected", "directory_not_allowed")
		}
	case "restart", "status":
		if !name.MatchString(p.Restart[target]) {
			return r.fail("rejected", "container_not_allowed")
		}
	case "upgrade", "rollback":
		service := p.Upgrade[target]
		if action == "rollback" && !service.AllowRollback {
			return r.fail("rejected", "rollback_not_allowed")
		}
		if !name.MatchString(service.Project) || !name.MatchString(service.Service) || !plainPath(service.File, false) {
			return r.fail("rejected", "service_not_allowed")
		}
	default:
		return r.fail("rejected", "unknown_action")
	}
	r.Action = action
	if action == "verify" {
		if len(args) != 3 || !hexID.MatchString(args[2]) {
			return r.fail("rejected", "invalid_digest")
		}
		r.Digest = args[2]
		if !matches(ctx, archiveName(p.State, r.Target, r.Digest), r.Digest) {
			return r.fail("failed", "invalid_archive")
		}
		r.Status = "verified"
		return r
	}
	if action == "restore" {
		if !p.Restore[target] || len(args) < 3 || !hexID.MatchString(args[2]) {
			return r.fail("rejected", "restore_not_allowed")
		}
		r.Digest = args[2]
		args = append([]string{action, target}, args[3:]...)
	}
	apply := len(args) == 4 && args[2] == "--confirm" && args[3] != "" && action != "status"
	if len(args) != 2 && !apply {
		return r.fail("rejected", "invalid_arguments")
	}
	if apply {
		lock := filepath.Join(p.State, "active.lock")
		if os.Mkdir(lock, 0700) != nil {
			return r.fail("rejected", "busy_or_unwritable")
		}
		defer os.Remove(lock)
	}
	r.Status = "preview"
	if action == "restore" {
		r.Impact = &Impact{Scope: "isolated_directory"}
		if !readArchive(ctx, p, &r, nil) {
			return r.fail("rejected", "invalid_archive")
		}
		r.Confirm = confirmation(action, target, r.Digest, p.State, p.Backup[target])
	} else if action == "backup" {
		r.Impact = &Impact{Scope: "read_only_source"}
		r.Confirm = confirmation(action, target, p.Backup[target], p.State)
	} else {
		if !filepath.IsAbs(p.Socket) || filepath.Clean(p.Socket) != p.Socket {
			return r.fail("rejected", "missing_local_socket")
		}
		r = inspect(ctx, p, r, cmd)
		if r.Status != "preview" {
			return r
		}
	}
	if !apply {
		return r
	}
	if r.Confirm != args[3] {
		return r.fail("rejected", "stale_confirmation")
	}
	r.confirmed, r.Confirm = r.Confirm, ""
	path := filepath.Join(p.State, "audit.jsonl")
	if st, err := os.Lstat(path); err == nil && !st.Mode().IsRegular() {
		return r.fail("rejected", "audit_unavailable")
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0600)
	if err != nil {
		return r.fail("rejected", "audit_unavailable")
	}
	defer f.Close()
	event := func(entry Result) bool {
		return json.NewEncoder(f).Encode(struct {
			At   time.Time `json:"at"`
			User int       `json:"uid"`
			Result
		}{time.Now().UTC(), os.Getuid(), entry}) == nil && f.Sync() == nil
	}
	if !event(r.fail("started", "")) {
		return r.fail("rejected", "audit_unavailable")
	}
	if action == "restore" {
		r = restore(ctx, p, r)
	} else if action == "backup" {
		r = backup(ctx, p, r)
	} else {
		r = change(ctx, p, r, cmd)
	}
	if !event(r) {
		return r.fail("uncertain", "audit_incomplete")
	}
	return r
}

func overlap(a, b string) bool {
	sep := string(filepath.Separator)
	return a == b || strings.HasPrefix(a, b+sep) || strings.HasPrefix(b, a+sep)
}
