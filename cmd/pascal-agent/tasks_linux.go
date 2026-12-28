package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/operations"
	"github.com/zcweah1981/pascal-monitor/internal/uplink"
)

func version(path string) string {
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	h := sha256.New()
	if _, err = io.Copy(h, f); err != nil {
		return ""
	}
	return hex.EncodeToString(h.Sum(nil))
}

func traffic() (*uint64, *uint64) {
	raw, err := os.ReadFile("/proc/net/dev")
	if err != nil {
		return nil, nil
	}
	var rx, tx uint64
	found := false
	for _, line := range strings.Split(string(raw), "\n") {
		n, s, ok := strings.Cut(line, ":")
		if !ok || strings.TrimSpace(n) == "lo" {
			continue
		}
		fields := strings.Fields(s)
		if len(fields) < 16 {
			return nil, nil
		}
		a, e := strconv.ParseUint(fields[0], 10, 64)
		b, f := strconv.ParseUint(fields[8], 10, 64)
		if e != nil || f != nil {
			return nil, nil
		}
		rx += a
		tx += b
		found = true
	}
	if !found {
		return nil, nil
	}
	return &rx, &tx
}

type processMeter struct {
	at  time.Time
	cpu time.Duration
}

func (m *processMeter) read() *operations.ProcessCost {
	var ru syscall.Rusage
	if syscall.Getrusage(syscall.RUSAGE_SELF, &ru) != nil {
		return nil
	}
	cpu := time.Duration(ru.Utime.Nano() + ru.Stime.Nano())
	now := time.Now()
	span := now.Sub(m.at).Seconds()
	delta := cpu - m.cpu
	m.at, m.cpu = now, cpu
	if span < 1 || span > 3600 || delta < 0 {
		return nil
	}
	raw, err := os.ReadFile("/proc/self/statm")
	f := strings.Fields(string(raw))
	if err != nil || len(f) < 2 {
		return nil
	}
	pages, err := strconv.ParseInt(f[1], 10, 64)
	if err != nil || pages <= 0 {
		return nil
	}
	return &operations.ProcessCost{RSS: pages * int64(os.Getpagesize()), CPU: 100 * delta.Seconds() / span, Span: span}
}

func reportHealth(ctx context.Context, c *uplink.Client, path string, watch []string) {
	start := time.Now()
	h := operations.Health{Arch: runtime.GOARCH, Version: version("/proc/self/exe")}
	var meter processMeter
	support := false
	interval := 30
	var next, nextDisk int64
	disk := make(chan agent.DiskUsage, 1)
	for ctx.Err() == nil {
		h.At = time.Now().Unix()
		next = h.At + int64(interval)
		h.Metrics, _ = agent.Sample()
		h.RX, h.TX = traffic()
		h.Seconds = int64(time.Since(start).Seconds())
		h.Containers = nil
		if len(watch) > 0 && len(watch) <= 1024 {
			conn, err := net.DialTimeout("unix", path, 2*time.Second)
			if err == nil {
				conn.SetDeadline(time.Now().Add(12 * time.Second))
				if json.NewEncoder(conn).Encode(watch) == nil {
					var local map[string]agent.LocalReading
					if json.NewDecoder(io.LimitReader(conn, 2<<20)).Decode(&local) == nil {
						probeCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
						h.Containers = agent.Complete(probeCtx, local, c.PortPlans)
						cancel()
					}
				}
				conn.Close()
			}
			if h.Containers == nil {
				h.Containers = make(map[string]agent.Reading, len(watch))
			}
			for _, key := range watch {
				if _, ok := h.Containers[key]; !ok {
					h.Containers[key] = agent.Reading{State: "unknown"}
				}
			}
		}
		cost := meter.read()
		h.Process = nil
		if support {
			h.Process = cost
		}
		select {
		case u := <-disk:
			if u.At > 0 {
				d := &agent.DiskSources{Current: u}
				if c.Sources != nil && c.Sources.Current.At >= u.At-7*3600 {
					d.Previous = &c.Sources.Current
				}
				c.Sources = d
			}
		default:
		}
		if c.Sources != nil && !c.Sources.Valid(h.At) {
			c.Sources = nil
		}
		keys, n, enabled, err := c.Health(ctx, h)
		if err == nil && c.DiskSupported && h.At >= nextDisk {
			nextDisk = h.At + 6*3600
			go readDisk(path, disk)
		}
		support = err == nil && enabled
		if err == nil {
			if n >= 15 && n <= 300 && n != interval {
				interval = n
				next = h.At + int64(interval)
			}
			prime := len(watch) == 0 && len(keys) > 0
			watch = keys
			// A restart between ticks can produce a valid but deduplicated
			// sample. Align the next tick to the last accepted reading.
			if c.ResumeAt > h.At && c.ResumeAt < next {
				next = c.ResumeAt
			}
			// On startup the server supplies the watch list in the first reply.
			// Read those targets now rather than leaving a full interval unobserved.
			if prime {
				// Start the cadence at the first watched sample. A slow initial
				// reply would otherwise put the next tick inside the dedup window.
				continue
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Until(time.Unix(next, 100000000))):
		}
	}
}

var unavailable = errors.New("local maintenance unavailable")

type approval struct {
	Job   operations.Job
	Proof string
}

func saveRecord(path string, v any) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".receipt-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if json.NewEncoder(f).Encode(v) != nil || f.Sync() != nil {
		f.Close()
		return unavailable
	}
	if f.Close() != nil || os.Rename(f.Name(), path) != nil {
		return unavailable
	}
	d, err := os.Open(filepath.Dir(path))
	if err != nil {
		return err
	}
	defer d.Close()
	return d.Sync()
}

// A separate opt-in unit obtains one lease per invocation. Never repeat a change
// on a missing acknowledgement, even across a process or machine restart.
func taskOnce(ctx context.Context, check bool) error {
	exe, err := os.Executable()
	if err != nil || os.Geteuid() != 0 {
		return unavailable
	}
	base := filepath.Dir(exe)
	priv := base + "/private/"
	c, err := uplink.Load(priv + "device.json")
	if err != nil {
		return unavailable
	}
	id := fmt.Sprintf("%x", sha256.Sum256([]byte(c.Host())))
	if base != "/opt/pascal-"+id[:16] || exe != base+"/pascal-agent" {
		return unavailable
	}
	lock, err := os.Open(base)
	if err != nil {
		return err
	}
	defer lock.Close()
	if !check && syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil {
		return nil
	}
	pending := priv + "pending"
	send := func(r operations.Receipt) error {
		var ack struct{ OK bool }
		if c.Tasks(ctx, operations.Pull{Receipt: &r}, &ack) != nil || !ack.OK {
			return unavailable
		}
		return os.Remove(pending)
	}
	if b, e := os.ReadFile(pending); e == nil {
		if check {
			return unavailable
		}
		var r operations.Receipt
		if json.Unmarshal(b, &r) != nil {
			return unavailable
		}
		return send(r)
	} else if !os.IsNotExist(e) {
		return unavailable
	}
	file := base + "-tasks.json"
	st, err := os.Lstat(file)
	if err != nil || !st.Mode().IsRegular() || st.Mode().Perm() != 0600 || st.Sys().(*syscall.Stat_t).Uid != 0 {
		return unavailable
	}
	policy, choices, ok := operations.RemotePolicy(file)
	if !ok {
		return unavailable
	}
	dir, err := os.Stat(policy.State)
	if err != nil || dir.Sys().(*syscall.Stat_t).Uid != 0 || dir.Mode().Perm() != 0700 {
		return unavailable
	}
	if check {
		fmt.Println("已核对本机维护策略")
		return nil
	}
	var j operations.Job
	if err = c.Tasks(ctx, operations.Pull{Choices: choices}, &j); err != nil || j.ID == "" {
		return err
	}
	now := time.Now().Unix()
	if !operations.Hash(j.ID) || !operations.Hash(j.Lease) || !j.Allowed(choices) || j.Expires < now || j.Expires > now+150 {
		return unavailable
	}
	r := operations.Receipt{ID: j.ID, Lease: j.Lease}
	approvalFile := priv + "approval"
	apply := j.Confirm != ""
	if apply {
		b, e := os.ReadFile(approvalFile)
		var a approval
		if e != nil || json.Unmarshal(b, &a) != nil || a.Job.ID != j.ID || a.Job.Action != j.Action || a.Job.Target != j.Target || a.Job.Digest != j.Digest || a.Job.Confirm != j.Confirm || a.Job.Expires < now || !operations.Hash(a.Proof) {
			r.Result = operations.Result{Status: "rejected", Reason: "stale_confirmation"}
			return send(r)
		}
		j.Confirm = a.Proof
		r.Result = operations.Result{Status: "uncertain", Reason: "interrupted"}
		if os.Remove(approvalFile) != nil || saveRecord(pending, r) != nil {
			return unavailable
		}
	}
	if j.Action == "agent" {
		r.Result = updateAgent(ctx, c, exe, j)
	} else {
		r.Result = policy.Maintain(ctx, j)
	}
	if !apply && r.Result.Status == "preview" {
		a := approval{Job: j, Proof: r.Result.Confirm}
		var nonce [32]byte
		rand.Read(nonce[:])
		a.Job.Confirm = hex.EncodeToString(nonce[:])
		a.Job.Expires = now + 240
		if saveRecord(approvalFile, a) != nil {
			return unavailable
		}
		r.Result.Confirm = a.Job.Confirm
	}
	b, _ := json.Marshal(r)
	if !r.Result.Safe() || len(b) > 60000 {
		r.Result = operations.Result{Status: "rejected", Reason: "report_limit"}
		if apply {
			r.Result.Status = "uncertain"
		}
	}
	if saveRecord(pending, r) != nil {
		return unavailable
	}
	return send(r)
}

// The target hash comes from the root-owned local policy. No URL, service
// name, executable path or shell command is supplied by the server.
func updateAgent(ctx context.Context, c *uplink.Client, exe string, j operations.Job) operations.Result {
	current := version(exe)
	r := operations.Result{Status: "rejected", Reason: "version_changed", Image: current, Desired: j.Target}
	if !operations.Hash(current) || current != version("/proc/self/exe") {
		return r
	}
	if current == j.Target {
		r.Status = "unchanged"
		r.Reason = ""
		return r
	}
	proof := fmt.Sprintf("%x", sha256.Sum256([]byte(current+j.Target)))
	if j.Confirm == "" {
		r.Status = "preview"
		r.Confirm = proof
		r.Reason = ""
		return r
	}
	if j.Confirm != proof {
		return r
	}
	base := filepath.Dir(exe)
	r.Reason = "package_failed"
	f, err := os.CreateTemp(base, ".agent-")
	if err != nil {
		return r
	}
	defer os.Remove(f.Name())
	err = c.Package(ctx, f)
	if err != nil || f.Sync() != nil || f.Chmod(0755) != nil {
		f.Close()
		return r
	}
	if f.Close() != nil || version(f.Name()) != j.Target {
		return r
	}
	backup := base + "/private/previous"
	if os.Link(exe, backup) != nil {
		return r
	}
	if os.Rename(f.Name(), exe) != nil {
		os.Remove(backup)
		return r
	}
	restart := func() bool {
		t, stop := context.WithTimeout(context.Background(), 80*time.Second)
		defer stop()
		return exec.CommandContext(t, "/usr/bin/systemctl", "restart", filepath.Base(base)+".service").Run() == nil
	}
	if restart() {
		os.Remove(backup)
		r.Status = "completed"
		r.Reason = ""
		return r
	}
	r.Status = "uncertain"
	r.Reason = "startup_failed"
	if os.Rename(backup, exe) == nil && restart() {
		r.Status = "failed"
		r.Reason = "previous_restored"
	}
	return r
}
