package agent

import (
	"context"
	"os"
	"os/exec"
	"path"
	"slices"
	"strings"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

// Only fixed read-only queries. Never pass a configured path or unit as an argument.
func systemList(ctx context.Context, sockets bool) (string, error) {
	args := []string{"list-units", "--type=service", "--plain", "--all", "--no-legend", "--no-pager"}
	if sockets {
		args = []string{"list-sockets", "--all", "--no-legend", "--no-pager"}
	}
	return readSystemctl(ctx, args...)
}
func readSystemctl(ctx context.Context, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "/usr/bin/systemctl", args...)
	cmd.Env = []string{"LC_ALL=C", "SYSTEMD_COLORS=0", "TZ=UTC"}
	stdout, e := cmd.StdoutPipe()
	if e != nil {
		return "", e
	}
	if e = cmd.Start(); e != nil {
		return "", e
	}
	b, e := bounded(stdout, 1<<20)
	if e != nil {
		cancel()
	}
	if cmd.Wait() != nil || e != nil {
		return "", invalid
	}
	return string(b), nil
}
func localServices(rows string, allowed func(string) bool) []string {
	var units []string
	for _, line := range strings.Split(rows, "\n") {
		f := strings.Fields(line)
		if len(f) >= 4 && f[1] == "loaded" && discovery.ValidUnit(f[0]) && allowed(f[0]) {
			units = append(units, f[0])
		}
	}
	slices.Sort(units)
	return slices.Compact(units)
}

// Only export authorized IDs and normalized outcomes, never raw unit properties.
func singleRunUnits(units []string) ([]string, map[string]discovery.TaskRun) {
	if len(units) == 0 {
		return nil, nil
	}
	// Without --all the wildcard silently omits completed inactive services.
	rows, e := readSystemctl(context.Background(), "show", "--all", "--no-pager", "--property=Id,Type,ActiveState,Result,ExecMainStartTimestamp,TimeoutStartUSec,ExecMainExitTimestamp", "*.service")
	if e != nil {
		return nil, nil
	}
	found, runs := parseSingleRun(rows, units)
	if len(found) > 0 {
		timers, err := readSystemctl(context.Background(), "show", "--all", "--no-pager", "--property=Unit,ActiveState,LastTriggerUSec,NextElapseUSecRealtime", "*.timer")
		if err == nil {
			addTimers(runs, timers)
		}
	}
	return found, runs
}
func parseSingleRun(rows string, units []string) ([]string, map[string]discovery.TaskRun) {
	var found []string
	runs := map[string]discovery.TaskRun{}
	for _, block := range strings.Split(rows, "\n\n") {
		fields := map[string]string{}
		for _, line := range strings.Split(block, "\n") {
			k, v, ok := strings.Cut(line, "=")
			if ok {
				fields[k] = v
			}
		}
		id := fields["Id"]
		if fields["Type"] != "oneshot" || !slices.Contains(units, id) {
			continue
		}
		found = append(found, id)
		run := discovery.TaskRun{State: "unknown"}
		end, err := time.Parse("Mon 2006-01-02 15:04:05 UTC", fields["ExecMainExitTimestamp"])
		switch fields["ActiveState"] {
		case "activating", "reloading", "deactivating":
			run.State = "running"
			run.Started = unitTime(fields["ExecMainStartTimestamp"])
			limit := strings.ReplaceAll(strings.ReplaceAll(fields["TimeoutStartUSec"], "min", "m"), " ", "")
			if d, e := time.ParseDuration(limit); e == nil && d > 0 && d <= 365*24*time.Hour {
				run.Timeout = int64(d / time.Second)
			}
		case "active", "inactive", "failed":
			if err == nil && fields["Result"] != "" {
				run.State, run.Ended = "failed", end.Unix()
				if fields["Result"] == "success" && fields["ActiveState"] != "failed" {
					run.State = "success"
				}
			}
		}
		runs[id] = run
	}
	if len(found) == 0 {
		return nil, nil
	}
	slices.Sort(found)
	return slices.Compact(found), runs
}
func unitTime(value string) int64 {
	t, e := time.Parse("Mon 2006-01-02 15:04:05 UTC", value)
	if e != nil || t.Unix() <= 0 {
		return 0
	}
	return t.Unix()
}

// Only join an active timer by systemd's explicit service reference.
func addTimers(runs map[string]discovery.TaskRun, rows string) {
	for _, block := range strings.Split(rows, "\n\n") {
		fields := map[string]string{}
		for _, line := range strings.Split(block, "\n") {
			k, v, _ := strings.Cut(line, "=")
			fields[k] = v
		}
		name := fields["Unit"]
		r, ok := runs[name]
		if !ok || fields["ActiveState"] != "active" {
			continue
		}
		r.Trigger = max(r.Trigger, unitTime(fields["LastTriggerUSec"]))
		if next := unitTime(fields["NextElapseUSecRealtime"]); next > 0 && (r.Next == 0 || next < r.Next) {
			r.Next = next
		}
		runs[name] = r
	}
}

func nativeInventory() (string, []string, map[string]string) {
	rows, err := systemList(context.Background(), false)
	if err != nil {
		return "unchecked", nil, nil
	}
	sockets := map[string]string{}
	activated := map[string]bool{}
	if list, e := systemList(context.Background(), true); e == nil {
		for _, line := range strings.Split(list, "\n") {
			f := strings.Fields(line)
			if len(f) != 3 || !path.IsAbs(f[0]) || path.Clean(f[0]) != f[0] || !discovery.ValidIdentifier(f[1]) || !strings.HasSuffix(f[1], ".socket") || !discovery.ValidUnit(f[2]) {
				continue
			}
			info, e := os.Lstat(f[0])
			if e != nil || info.Mode()&os.ModeSocket == 0 {
				continue
			}
			if _, ok := sockets[f[0]]; ok {
				sockets[f[0]] = ""
				continue
			}
			if st, e := os.Lstat("/etc/systemd/system/" + f[1]); e == nil && st.Mode().IsRegular() {
				sockets[f[0]] = f[2]
				activated[f[2]] = true
			}
		}
	}
	units := localServices(rows, func(name string) bool {
		st, e := os.Lstat("/etc/systemd/system/" + name)
		return activated[name] || e == nil && st.Mode().IsRegular()
	})
	for _, name := range sockets {
		if name != "" {
			units = append(units, name)
		}
	}
	slices.Sort(units)
	units = slices.Compact(units)
	if len(units) > 256 {
		return "unchecked", nil, nil
	}
	return "ok", units, sockets
}

func unitResolver(cs []containerInfo, sockets map[string]string) func(string, string) string {
	return func(proxy, file string) string {
		if !path.IsAbs(file) || path.Clean(file) != file {
			return ""
		}
		if proxy == "" {
			return sockets[file]
		}
		for _, c := range cs {
			if len(c.Names) == 0 || strings.TrimPrefix(c.Names[0], "/") != proxy {
				continue
			}
			best, unit := 0, ""
			for _, m := range c.Mounts {
				d := m.Destination
				if len(d) <= best || !path.IsAbs(d) || file != d && !strings.HasPrefix(file, d+"/") {
					continue
				}
				best, unit = len(d), ""
				if m.Type == "bind" && path.IsAbs(m.Source) && path.Clean(m.Source) == m.Source {
					unit = sockets[path.Join(m.Source, strings.TrimPrefix(file, d))]
				}
			}
			return unit
		}
		return ""
	}
}

func unitReadings(ctx context.Context, s discovery.Snapshot, watch []string) map[string]Reading {
	out := map[string]Reading{}
	prefix := s.Host + "/systemd/"
	for _, k := range watch {
		if strings.HasPrefix(k, prefix) {
			out[k] = Reading{State: "unknown"}
			if run, ok := s.Runs[strings.TrimPrefix(k, prefix)]; ok && s.Systemd == "ok" {
				out[k] = Reading{State: "task", Run: &run}
			}
		}
	}
	if len(out) == 0 || s.Systemd != "ok" {
		return out
	}
	rows, e := systemList(ctx, false)
	if e != nil {
		return out
	}
	for _, line := range strings.Split(rows, "\n") {
		f := strings.Fields(line)
		if len(f) < 4 || f[1] != "loaded" || !slices.Contains(s.Units, f[0]) {
			continue
		}
		key := prefix + f[0]
		if v, ok := out[key]; !ok || v.Run != nil {
			continue
		}
		switch f[2] {
		case "active":
			out[key] = Reading{State: "active"}
		case "inactive":
			if !slices.Contains(s.OneShot, f[0]) {
				out[key] = Reading{State: f[2]}
			}
		case "failed":
			out[key] = Reading{State: f[2]}
		}
	}
	return out
}
