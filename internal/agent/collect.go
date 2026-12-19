// Package agent collects one local sample and a discovery snapshot, without persistence.
package agent

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

type Config struct {
	Host, Socket                 string
	Format, File, Proxy, Network string
	DockerListFD, ConfigFD       int
}

type reader func(string) ([]byte, error)

func (c Config) Valid() bool {
	if !discovery.ValidIdentifier(c.Host) || c.Socket != "" && !filepath.IsAbs(c.Socket) {
		return false
	}
	for _, fd := range []int{c.DockerListFD, c.ConfigFD} {
		if fd != 0 && fd < 3 {
			return false
		}
	}
	if c.DockerListFD != 0 && (c.Socket != "" || c.DockerListFD == c.ConfigFD) {
		return false
	}
	if c.ConfigFD != 0 && c.File != "" {
		return false
	}
	if c.Format == "" && c.File == "" && c.ConfigFD == 0 && c.Proxy == "" && c.Network == "" {
		return true
	}
	if (c.Format != "nginx" && c.Format != "caddy") || c.ConfigFD == 0 && !filepath.IsAbs(c.File) {
		return false
	}
	return discovery.ValidIdentifier(c.Proxy) && (discovery.ValidIdentifier(c.Network) || c.Format == "caddy" && c.Network == "")
}

func base(host string) discovery.Snapshot {
	return discovery.Snapshot{
		Version: 1, Host: host, CollectedAt: time.Now().UTC(),
		Docker: "unchecked", Proxy: "unchecked",
		Services: []discovery.Service{}, Routes: []discovery.Route{},
	}
}

// Discover requires a validated configuration. Errors never contain source paths or payloads.
func Discover(cfg Config) (discovery.Snapshot, []string) {
	docker, proxy := containerList, proxyFile
	if cfg.DockerListFD != 0 {
		docker = inherited(cfg.DockerListFD, 4<<20)
	}
	if cfg.ConfigFD != 0 {
		proxy = inherited(cfg.ConfigFD, 1<<20)
	}
	return discover(cfg, docker, proxy)
}

// A local launcher can hand down bounded regular files without granting
// the agent access to the Docker control socket or a configuration directory.
func inherited(fd int, limit int64) reader {
	return func(string) ([]byte, error) {
		f := os.NewFile(uintptr(fd), "inherited")
		if f == nil {
			return nil, invalid
		}
		defer f.Close()
		st, err := f.Stat()
		if err != nil || !st.Mode().IsRegular() {
			return nil, invalid
		}
		return bounded(f, limit)
	}
}

func discover(cfg Config, docker, proxy reader) (discovery.Snapshot, []string) {
	s := base(cfg.Host)
	var issues []string
	status := func(module string, err error) string {
		if err == nil {
			return "ok"
		}
		if errors.Is(err, os.ErrPermission) {
			issues = append(issues, module+":denied")
			return "denied"
		}
		issues = append(issues, module+":unavailable")
		return "unchecked"
	}
	if cfg.Socket != "" || cfg.DockerListFD != 0 {
		data, err := docker(cfg.Socket)
		if err == nil {
			s.Services, err = parseContainers(data)
			s.Docker = "ok"
			if err == nil {
				err = s.Validate()
			}
		}
		s.Docker = status("docker", err)
		if err != nil {
			s.Services = []discovery.Service{}
		}
	}
	if cfg.File != "" || cfg.ConfigFD != 0 {
		if cfg.Format == "caddy" && cfg.Network == "" {
			s.Version = 2
		}
		data, err := proxy(cfg.File)
		if err == nil {
			s.Routes, err = parseRoutes(cfg, data)
			s.Proxy = "ok"
			if err == nil {
				err = s.Validate()
			}
		}
		s.Proxy = status("proxy", err)
		if err != nil {
			s.Routes = []discovery.Route{}
		}
	}
	return s, issues
}

func bounded(r io.Reader, max int64) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(r, max+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > max {
		return nil, invalid
	}
	return data, nil
}
