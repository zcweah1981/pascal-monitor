package agent

import (
	"context"
	"net"
	"net/http"
	"net/netip"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/business"
)

type Endpoint struct {
	Kind string
	Port int
	Path string `json:",omitempty"`
}
type ProbeResult struct {
	Endpoint
	State string
	Code  int `json:",omitempty"`
	MS    int `json:",omitempty"`
}

func (e Endpoint) Valid() bool {
	if e.Port < 1 || e.Port > 65535 {
		return false
	}
	if e.Kind == "http" {
		switch e.Path {
		case "/health", "/healthz", "/ready", "/readyz", "/live", "/livez", "/readiness", "/liveness", "/api/health", "/misc/ping":
			return true
		}
		return false
	}
	return e.Path == "" && (e.Kind == "tcp" || e.Kind == "udp")
}

func (r Reading) validProbes() bool {
	if len(r.Options) == 0 && len(r.Results) == 0 {
		return true
	}
	if len(r.Options) > 8 || len(r.Results) > 3 || !instanceID.MatchString(r.Instance) {
		return false
	}
	for i, e := range r.Options {
		if !e.Valid() || slices.Contains(r.Options[:i], e) {
			return false
		}
	}
	seen := map[string]bool{}
	for _, v := range r.Results {
		if !v.Endpoint.Valid() || seen[v.Kind] || v.MS < 0 || v.MS > 60000 {
			return false
		}
		seen[v.Kind] = true
		if v.State == "unknown" {
			if v.Code != 0 || v.MS != 0 {
				return false
			}
			continue
		}
		if !slices.Contains(r.Options, v.Endpoint) || v.State != "ok" && v.State != "bad" {
			return false
		}
		if v.Kind == "http" {
			if v.Code != 0 && (v.Code < 100 || v.Code > 599) || (v.Code >= 200 && v.Code < 300) != (v.State == "ok") {
				return false
			}
		} else if v.Code != 0 || v.Kind == "udp" && v.MS != 0 {
			return false
		}
	}
	return true
}

// LocalReading crosses only the private reader socket. Never upload it.
type LocalReading struct {
	Reading
	IP  string       `json:",omitempty"`
	UDP map[int]bool `json:",omitempty"`
}
type endpointInfo struct {
	RestartCount *uint64
	State        struct {
		Pid    int
		Health struct{ Status string }
	}
	HostConfig struct{ NetworkMode string }
	Config     struct {
		Image        string
		Labels       map[string]string
		ExposedPorts map[string]struct{}
	}
	NetworkSettings struct {
		Networks map[string]struct{ IPAddress string }
		Ports    map[string][]struct{ HostPort string }
	}
}

func (r *LocalReading) discover(info endpointInfo) {
	mode := info.HostConfig.NetworkMode
	if mode == "host" || mode == "none" || strings.HasPrefix(mode, "container:") {
		return
	}
	var ips []string
	for _, n := range info.NetworkSettings.Networks {
		if ip, e := netip.ParseAddr(n.IPAddress); e == nil && ip.Is4() && ip.IsPrivate() {
			ips = append(ips, ip.String())
		}
	}
	if len(ips) == 0 {
		return
	}
	slices.Sort(ips)
	r.IP = ips[0]
	cfg := info.Config
	if cfg.ExposedPorts == nil {
		cfg.ExposedPorts = map[string]struct{}{}
	}
	for key := range info.NetworkSettings.Ports {
		cfg.ExposedPorts[key] = struct{}{}
	}
	// Recognised images are suggestions only. Local labels override defaults.
	hint := cfg.Labels["pascal.monitor.health"]
	if hint == "" {
		image, _, _ := strings.Cut(cfg.Image, "@")
		image, _, _ = strings.Cut(image[strings.LastIndex(image, "/")+1:], ":")
		// Rebuilt and digest-pinned images can retain upstream OCI metadata.
		// Match exact repository and title together, never the container name.
		source := strings.TrimSuffix(strings.TrimSuffix(cfg.Labels["org.opencontainers.image.source"], "/"), ".git")
		if source == "https://github.com/searxng/searxng" && strings.EqualFold(cfg.Labels["org.opencontainers.image.title"], "searxng") {
			image = "searxng"
		}
		switch image {
		case "pgadmin4":
			hint = "80/misc/ping"
		case "9router":
			hint = "20128/api/health"
		case "cli-proxy-api":
			hint = "8317/healthz"
		case "searxng":
			hint = "8080/healthz"
		}
	}
	port, path, _ := strings.Cut(hint, "/")
	var keys []string
	for key := range cfg.ExposedPorts {
		keys = append(keys, key)
	}
	slices.Sort(keys)
	if len(keys) > 8 {
		return
	} // Do not guess when an image declares a port range.
	for _, key := range keys {
		n, k, _ := strings.Cut(key, "/")
		p, err := strconv.Atoi(n)
		e := Endpoint{k, p, ""}
		if err != nil || strconv.Itoa(p) != n || !e.Valid() {
			continue
		}
		r.Options = append(r.Options, e)
		if k == "tcp" && n == port {
			h := Endpoint{"http", p, "/" + path}
			if h.Valid() && len(keys) < 8 {
				r.Options = append(r.Options, h)
			}
		}
		if k == "udp" && info.State.Pid > 0 {
			if b, err := business.UDPBinding("/proc/"+strconv.Itoa(info.State.Pid)+"/net", p); err == nil {
				if r.UDP == nil {
					r.UDP = map[int]bool{}
				}
				r.UDP[p] = *b
			}
		}
	}
}

func (r LocalReading) check(ctx context.Context, e Endpoint) ProbeResult {
	v := ProbeResult{Endpoint: e, State: "unknown"}
	if !slices.Contains(r.Options, e) || r.IP == "" || ctx.Err() != nil {
		return v
	}
	if e.Kind == "udp" {
		if b, ok := r.UDP[e.Port]; ok {
			v.State = "bad"
			if b {
				v.State = "ok"
			}
		}
		return v
	}
	start := time.Now()
	dst := net.JoinHostPort(r.IP, strconv.Itoa(e.Port))
	parent := ctx
	ctx, cancel := context.WithTimeout(ctx, 1200*time.Millisecond)
	defer cancel()
	v.State = "bad"
	if e.Kind == "tcp" {
		if conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", dst); err == nil {
			conn.Close()
			v.State = "ok"
		}
	} else {
		tr := &http.Transport{DisableKeepAlives: true, DisableCompression: true, MaxResponseHeaderBytes: 16384}
		req, err := http.NewRequestWithContext(ctx, "GET", "http://"+dst+e.Path, nil)
		if err == nil {
			if resp, err := tr.RoundTrip(req); err == nil {
				resp.Body.Close()
				v.Code = resp.StatusCode
				if v.Code >= 200 && v.Code < 300 {
					v.State = "ok"
				}
			}
		}
	}
	if parent.Err() != nil {
		return ProbeResult{Endpoint: e, State: "unknown"}
	}
	v.MS = int(min(time.Since(start).Milliseconds(), 60000))
	return v
}

// Only the unprivileged resident performs network I/O. Plans specify no address.
func Complete(ctx context.Context, local map[string]LocalReading, plans map[string][]Endpoint) map[string]Reading {
	out := make(map[string]Reading, len(local))
	var wg sync.WaitGroup
	var mu sync.Mutex
	gate := make(chan struct{}, 8)
	for key, r := range local {
		if plans == nil {
			r.Options = nil
		}
		out[key] = r.Reading
	}
	for key, r := range local {
		if len(plans[key]) == 0 || len(plans[key]) > 3 || r.Instance == "" {
			continue
		}
		wg.Add(1)
		gate <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-gate }()
			for _, e := range plans[key] {
				if e.Valid() {
					r.Results = append(r.Results, r.check(ctx, e))
				}
			}
			mu.Lock()
			out[key] = r.Reading
			mu.Unlock()
		}()
	}
	wg.Wait()
	return out
}
