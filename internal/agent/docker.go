package agent

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

// Only call the list operation over the explicitly selected local socket.
// The socket's provider must independently enforce its own read-only ACL.
func containerList(socket string) ([]byte, error) {
	return dockerRead(context.Background(), socket, "/containers/json?all=1")
}

func dockerRead(ctx context.Context, socket, path string) ([]byte, error) {
	transport := &http.Transport{
		DisableKeepAlives: true, DisableCompression: true, MaxResponseHeaderBytes: 32 << 10,
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "unix", socket)
		},
	}
	timeout := 4 * time.Second
	if path == "/system/df" {
		timeout = 10 * time.Second
	}
	client := http.Client{Transport: transport, Timeout: timeout,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://localhost"+path, nil)
	if err != nil {
		return nil, invalid
	}
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case http.StatusUnauthorized, http.StatusForbidden:
		return nil, os.ErrPermission
	case http.StatusOK:
		return bounded(res.Body, 4<<20)
	default:
		return nil, invalid
	}
}

func parseContainers(data []byte) ([]discovery.Service, error) {
	var list []struct {
		ID              string `json:"Id"`
		Names           []string
		State           string
		Labels          map[string]string
		NetworkSettings struct{ Networks map[string]json.RawMessage }
	}
	if json.Unmarshal(data, &list) != nil || list == nil {
		return nil, invalid
	}
	services := make([]discovery.Service, 0, len(list))
	const label = "com.docker.compose."
	for _, c := range list {
		if len(c.Names) == 0 {
			return nil, invalid
		}
		v := discovery.Service{Name: strings.TrimPrefix(c.Names[0], "/"), Instance: c.ID}
		switch c.State {
		case "running", "exited":
			v.State = c.State
		case "created", "paused", "restarting", "removing", "dead", "stopped":
			v.State = "stopped"
		default:
			return nil, invalid
		}
		v.OneOff = strings.EqualFold(c.Labels[label+"oneoff"], "true")
		v.Database = c.Labels["pascal.monitor.kind"] == "database"
		v.Test = c.Labels["pascal.monitor.environment"] == "test"
		// Compose run jobs can lack a slot. Never inherit the regular service identity.
		if !v.OneOff {
			project, service := c.Labels[label+"project"], c.Labels[label+"service"]
			slot, err := strconv.Atoi(c.Labels[label+"container-number"])
			if err == nil && slot > 0 && project != "" && service != "" {
				v.Project, v.Service, v.Slot = project, service, slot
			}
		}
		for name := range c.NetworkSettings.Networks {
			v.Networks = append(v.Networks, name)
		}
		slices.Sort(v.Networks)
		services = append(services, v)
	}
	return services, nil
}
