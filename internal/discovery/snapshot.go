// Package discovery validates sanitized, host-scoped discovery snapshots.
package discovery

import (
	"encoding/json"
	"errors"
	"io"
	"regexp"
	"time"
)

type Snapshot struct {
	Version     int       `json:"version"`
	Host        string    `json:"host"`
	CollectedAt time.Time `json:"collectedAt"`
	Docker      string    `json:"docker"`
	Proxy       string    `json:"proxy"`
	Services    []Service `json:"services"`
	Routes      []Route   `json:"routes"`
}

type Service struct {
	Name     string   `json:"name"`
	Instance string   `json:"instance"`
	Project  string   `json:"project,omitempty"`
	Service  string   `json:"service,omitempty"`
	Slot     int      `json:"slot,omitempty"`
	Networks []string `json:"networks,omitempty"`
	State    string   `json:"state"`
	Database bool     `json:"database,omitempty"`
	Test     bool     `json:"test,omitempty"`
	OneOff   bool     `json:"oneOff,omitempty"`
}

// Route describes one HTTPS root per domain. Certificate requires separate TLS evidence.
type Route struct {
	Domain      string `json:"domain"`
	Proxy       string `json:"proxy"`
	Upstream    string `json:"upstream"`
	Network     string `json:"network"`
	Certificate bool   `json:"certificate,omitempty"`
}

var invalid = errors.New("无效的发现快照，请检查版本、字段和模块状态")

// Decode rejects unexpected fields without echoing input into diagnostics.
func Decode(r io.Reader) (Snapshot, error) {
	d := json.NewDecoder(r)
	d.DisallowUnknownFields()
	var s Snapshot
	if d.Decode(&s) != nil || d.Decode(new(any)) != io.EOF || !s.valid() {
		return Snapshot{}, invalid
	}
	return s, nil
}

var identifier = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$`)

// ValidIdentifier applies the same v1 grammar before a collector opens a source.
func ValidIdentifier(value string) bool { return identifier.MatchString(value) }

var domain = regexp.MustCompile(`^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`)

func moduleValid(status string, count int) bool {
	return status == "ok" || (status == "denied" || status == "unchecked") && count == 0
}

// Validate applies the same input checks to collector output as to JSON input.
func (s Snapshot) Validate() error {
	if !s.valid() {
		return invalid
	}
	return nil
}

func (s Snapshot) valid() bool {
	if s.Version != 1 || !identifier.MatchString(s.Host) || s.CollectedAt.IsZero() ||
		!moduleValid(s.Docker, len(s.Services)) || !moduleValid(s.Proxy, len(s.Routes)) {
		return false
	}
	names, instances, keys := map[string]bool{}, map[string]bool{}, map[string]bool{}
	for _, v := range s.Services {
		if !identifier.MatchString(v.Name) || !identifier.MatchString(v.Instance) || names[v.Name] || instances[v.Instance] ||
			(v.State != "running" && v.State != "stopped" && v.State != "exited") {
			return false
		}
		names[v.Name], instances[v.Instance] = true, true
		if v.Project != "" || v.Service != "" || v.Slot != 0 {
			if !identifier.MatchString(v.Project) || !identifier.MatchString(v.Service) || v.Slot < 1 {
				return false
			}
		}
		key := v.key(s.Host)
		if keys[key] {
			return false
		}
		keys[key] = true
		for _, n := range v.Networks {
			if !identifier.MatchString(n) {
				return false
			}
		}
	}
	seen := map[string]bool{}
	for _, r := range s.Routes {
		if seen[r.Domain] || len(r.Domain) > 253 || !domain.MatchString(r.Domain) || !identifier.MatchString(r.Proxy) ||
			!identifier.MatchString(r.Upstream) || !identifier.MatchString(r.Network) {
			return false
		}
		seen[r.Domain] = true
	}
	return true
}
