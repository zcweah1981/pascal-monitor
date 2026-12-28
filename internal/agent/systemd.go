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
	cmd.Env = []string{"LC_ALL=C", "SYSTEMD_COLORS=0"}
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

// Only export a subset of authorized local unit IDs, never unit properties.
func singleRunUnits(units []string) []string {
	if len(units) == 0 {
		return nil
	}
	rows, e := readSystemctl(context.Background(), "show", "--no-pager", "--property=Id,Type", "*.service")
	if e != nil {
		return nil
	}
	return parseSingleRun(rows, units)
}
func parseSingleRun(rows string, units []string) []string {
	var found []string
	for _, block := range strings.Split(rows, "\n\n") {
		id := ""
		one := false
		for _, line := range strings.Split(block, "\n") {
			if v, ok := strings.CutPrefix(line, "Id="); ok {
				id = v
			}
			if line == "Type=oneshot" {
				one = true
			}
		}
		if one && slices.Contains(units, id) {
			found = append(found, id)
		}
	}
	slices.Sort(found)
	return slices.Compact(found)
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
		if _, ok := out[key]; !ok {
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
