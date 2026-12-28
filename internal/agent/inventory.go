package agent

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

// Report contains only local diagnostics. Only Snapshot is given to the uplink.
type Report struct {
	Snapshot             discovery.Snapshot
	Docker, Caddy, Nginx string
}

func Inventory(host, scope string) (Report, error) {
	r, err := inventory(host, scope, containerList, proxyFile, os.Lstat)
	if err == nil && len(r.Snapshot.Routes) > 0 {
		deadline := time.Now().Add(3 * time.Second)
		resolveAliases(&r.Snapshot, func(path string) ([]byte, error) {
			if time.Now().After(deadline) {
				return nil, invalid
			}
			return dockerRead(context.Background(), "/run/docker.sock", path)
		})
	}
	return r, err
}

type containerInfo struct {
	Names  []string
	Image  string
	State  string
	Mounts []struct {
		Type, Source, Destination string
		RW                        bool
	}
}

func inventory(host, scope string, list, read reader, stat func(string) (os.FileInfo, error)) (Report, error) {
	s := base(host)
	s.Version = 2
	r := Report{Docker: "未授权", Caddy: "未授权", Nginx: "未授权"}
	if !discovery.ValidIdentifier(host) {
		return r, invalid
	}
	var sockets map[string]string
	switch scope {
	case "host":
		r.Snapshot = s
		return r, nil
	case "systemd", "full":
		s.Version = 4
		s.Systemd, s.Units, sockets = nativeInventory()
		if s.OneShot, s.Runs = singleRunUnits(s.Units); len(s.OneShot) > 0 {
			s.Version = 7
		}
		if scope == "systemd" {
			r.Snapshot = s
			return r, nil
		}
		scope = "auto"
	case "docker", "caddy", "nginx", "auto":
	default:
		return r, invalid
	}
	var containers []containerInfo
	raw, err := list("/run/docker.sock")
	if err == nil {
		s.Services, err = parseContainers(raw)
		s.Docker = "ok"
		if err == nil && (s.Validate() != nil || len(s.Services) > 1024 || json.Unmarshal(raw, &containers) != nil) {
			err = invalid
		}
	}
	if err != nil {
		s.Services = []discovery.Service{}
		containers = nil
		s.Docker = "unchecked"
		r.Docker = "列表不可用"
		if errors.Is(err, os.ErrPermission) {
			r.Docker = "权限不足"
			s.Docker = "denied"
		} else if errors.Is(err, os.ErrNotExist) {
			r.Docker = "未发现本地接口"
		}
	} else {
		r.Docker = "可读取"
	}
	// Retain only routes with unique domain evidence, even across proxy types.
	seen := map[string]int{}
	for _, kind := range []string{"caddy", "nginx"} {
		if scope != kind && scope != "auto" {
			continue
		}
		routes, status := detectProxy(kind, containers, read, stat, unitResolver(containers, sockets))
		if kind == "caddy" {
			r.Caddy = status
		} else {
			r.Nginx = status
		}
		if status == "权限不足" && s.Proxy != "ok" {
			s.Proxy = "denied"
		}
		if len(routes) > 0 {
			s.Proxy = "ok"
		}
		for _, route := range routes {
			seen[route.Domain]++
			s.Routes = append(s.Routes, route)
		}
	}
	unique := s.Routes[:0]
	for _, route := range s.Routes {
		if seen[route.Domain] == 1 {
			unique = append(unique, route)
		}
	}
	if len(unique) != len(s.Routes) {
		if len(unique) == 0 {
			s.Proxy = "unchecked"
		}
		if r.Caddy == "可读取" {
			r.Caddy = "重复域名已跳过"
		}
		if r.Nginx == "可读取" {
			r.Nginx = "重复域名已跳过"
		}
	}
	s.Routes = unique
	// Never export an external redirect domain or any part of its path.
	for _, r := range unique {
		for k, b := range r.Bindings {
			if b.Redirect == "" {
				continue
			}
			if !slices.ContainsFunc(unique, func(t discovery.Route) bool { return t.Proxy == r.Proxy && t.Domain == b.Redirect }) {
				r.Bindings[k].Redirect = ""
			} else {
				s.Version = max(3, s.Version)
			}
		}
	}
	slices.SortFunc(s.Routes, func(a, b discovery.Route) int { return cmp.Compare(a.Domain, b.Domain) })
	slices.SortFunc(s.Services, func(a, b discovery.Service) int { return cmp.Compare(a.Name, b.Name) })
	if len(s.Routes) > 1024 || s.Validate() != nil {
		s.Routes = []discovery.Route{}
		s.Proxy = "unchecked"
	}
	r.Snapshot = s
	return r, nil
}

func detectProxy(kind string, containers []containerInfo, read reader, stat func(string) (os.FileInfo, error), unit func(string, string) string) ([]discovery.Route, string) {
	file := "/etc/caddy/Caddyfile"
	if kind == "nginx" {
		file = "/etc/nginx/nginx.conf"
	}
	status := "未检测到"
	var routes []discovery.Route
	budget := 8 << 20
	parse := func(filename, proxy string) {
		if budget <= 0 {
			status = "配置超过限制"
			return
		}
		data, err := read(filename)
		budget -= len(data)
		if err != nil {
			if errors.Is(err, os.ErrPermission) {
				status = "权限不足"
			} else {
				status = "配置不可读"
			}
			return
		}
		var found []discovery.Route
		if kind == "caddy" {
			found, err = parseCaddy(proxy, data, true, unit)
		} else {
			found, err = nginxSites(proxy, data)
		}
		if err != nil || len(found) == 0 {
			status = "已检测，配置待核对"
			return
		}
		if proxy == "" {
			for i := range found {
				found[i].Proxy = "local-" + kind
				if len(found[i].Bindings) != 1 || found[i].Bindings[0].Unit == "" {
					found[i].Bindings = []discovery.Binding{{Unresolved: "external"}}
				}
			}
		}
		routes = append(routes, found...)
		status = "可读取"
	}
	parseConfDir := func(dir, proxy string) {
		info, err := stat(dir)
		if err != nil || !info.IsDir() {
			return
		}
		entries, err := os.ReadDir(dir)
		if err != nil {
			status = "权限不足"
			return
		}
		if len(entries) > 256 {
			status = "配置超过限制"
			return
		}
		for _, entry := range entries {
			if entry.Type().IsRegular() && strings.HasSuffix(entry.Name(), ".conf") {
				parse(path.Join(dir, entry.Name()), proxy)
			}
		}
	}
	if _, err := stat(file); err == nil {
		// A host proxy has no proven Docker network. Never infer a container link.
		parse(file, "")
	} else if errors.Is(err, os.ErrPermission) {
		status = "权限不足"
	} else {
		for _, prefix := range []string{"/usr/bin/", "/usr/sbin/", "/usr/local/bin/"} {
			if _, err := stat(prefix + kind); err == nil {
				status = "已安装，未找到标准配置"
				break
			}
		}
	}
	if kind == "nginx" {
		parseConfDir("/etc/nginx/conf.d", "")
	}
	for _, c := range containers {
		if c.State != "running" || len(c.Names) == 0 {
			continue
		}
		image := strings.Split(path.Base(c.Image), ":")[0]
		if image == kind && status == "未检测到" {
			status = "已检测，未找到只读配置"
		}
		for _, m := range c.Mounts {
			dest := m.Destination
			if m.Type != "bind" || m.RW || !path.IsAbs(m.Source) || path.Clean(m.Source) != m.Source {
				continue
			}
			// The reader sees private temporary directories. Never trust ephemeral
			// bind sources that the resident service cannot reopen.
			if strings.HasPrefix(m.Source, "/tmp/") || strings.HasPrefix(m.Source, "/var/tmp/") {
				continue
			}
			if kind == "nginx" && dest == "/etc/nginx/conf.d" {
				parseConfDir(m.Source, strings.TrimPrefix(c.Names[0], "/"))
				continue
			}
			if dest != file && dest != path.Dir(file) && !(kind == "nginx" && path.Dir(dest) == "/etc/nginx/conf.d" && strings.HasSuffix(dest, ".conf")) {
				continue
			}
			if status == "未检测到" {
				status = "已检测，未找到只读配置"
			}
			src := m.Source
			if dest == path.Dir(file) {
				src = path.Join(src, path.Base(file))
			}
			if kind == "caddy" && path.Base(src) != "Caddyfile" || kind == "nginx" && !strings.HasSuffix(src, ".conf") {
				continue
			}
			parse(src, strings.TrimPrefix(c.Names[0], "/"))
		}
	}
	return routes, status
}

var nginxServer = regexp.MustCompile(`(?s)\bserver\s*\{(?:[^{}]|\{[^{}]*\})*\}`)

func nginxSites(proxy string, data []byte) ([]discovery.Route, error) {
	text := comment.ReplaceAllString(string(data), "")
	var routes []discovery.Route
	for _, block := range nginxServer.FindAllString(text, -1) {
		rows, err := parseRoutes(Config{Format: "nginx", Proxy: proxy}, []byte(block))
		if err != nil {
			continue
		}
		for _, row := range rows {
			routes = append(routes, discovery.Route{Domain: row.Domain, Proxy: proxy, Certificate: row.Certificate, Bindings: []discovery.Binding{{Upstream: row.Upstream}}})
		}
	}
	return routes, nil
}
