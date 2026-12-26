package agent

import (
	"encoding/hex"
	"encoding/json"
	"github.com/zcweah1981/pascal-monitor/internal/discovery"
	"slices"
)

// Resolve only missing names. Keep aliases and all other inspect fields local.
// Never emit a partial match when an eligible peer cannot be checked.
func resolveAliases(s *discovery.Snapshot, read reader) {
	type endpoint struct{ Aliases []string }
	type metadata struct {
		NetworkSettings struct{ Networks map[string]endpoint }
	}
	cache := map[string]metadata{}
	for _, r := range s.Routes {
		var networks []string
		for _, v := range s.Services {
			if v.Name == r.Proxy {
				networks = v.Networks
			}
		}
	bindings:
		for k, b := range r.Bindings {
			if b.Upstream == "" {
				continue
			}
			for _, v := range s.Services {
				if v.Service == b.Upstream || v.Name == b.Upstream {
					continue bindings
				}
			}
			target := ""
			for _, v := range s.Services {
				if v.State != "running" {
					continue
				}
				for _, n := range networks {
					if !slices.Contains(v.Networks, n) {
						continue
					}
					data, ok := cache[v.Instance]
					if !ok {
						if _, e := hex.DecodeString(v.Instance); e != nil || len(v.Instance) != 64 || len(cache) >= 64 {
							return
						}
						raw, e := read("/containers/" + v.Instance + "/json")
						if e != nil || json.Unmarshal(raw, &data) != nil {
							return
						}
						cache[v.Instance] = data
					}
					ep, exists := data.NetworkSettings.Networks[n]
					if !exists {
						return
					}
					if slices.Contains(ep.Aliases, b.Upstream) {
						if v.Name == r.Proxy || target != "" && target != v.Name || v.Project == "" {
							continue bindings
						}
						target = v.Name
					}
				}
			}
			if target != "" {
				r.Bindings[k].Upstream = target
			}
		}
	}
}
