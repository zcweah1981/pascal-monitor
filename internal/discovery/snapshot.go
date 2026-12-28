// Package discovery validates sanitized, host-scoped discovery snapshots.
package discovery

import (
	"encoding/json"
	"errors"
	"io"
	"regexp"
	"slices"
	"strings"
	"time"
)

// TaskRun records only the latest systemd outcome. Never accept free-form output.
type TaskRun struct {
	Trigger int64  `json:"trigger,omitempty"`
	Next    int64  `json:"next,omitempty"`
	Started int64  `json:"started,omitempty"`
	Timeout int64  `json:"timeout,omitempty"`
	State   string `json:"state"`
	Ended   int64  `json:"ended,omitempty"`
}

func (r TaskRun) Valid(now int64) bool {
	if r.Trigger < 0 || r.Trigger > now+20 || r.Next < 0 || r.Next > 253402300799 || r.Started < 0 || r.Started > now+20 || r.Timeout < 0 || r.Timeout > 365*86400 || (r.Started != 0 || r.Timeout != 0) && r.State != "running" {
		return false
	}
	switch r.State {
	case "success", "failed":
		return r.Ended > 0 && r.Ended <= now+20
	case "running", "unknown":
		return r.Ended == 0
	}
	return false
}

type Snapshot struct {
	Runs        map[string]TaskRun `json:"runs,omitempty"`
	OneShot     []string           `json:"oneShot,omitempty"`
	Systemd     string             `json:"systemd,omitempty"`
	Units       []string           `json:"units,omitempty"`
	Version     int                `json:"version"`
	Host        string             `json:"host"`
	CollectedAt time.Time          `json:"collectedAt"`
	Docker      string             `json:"docker"`
	Proxy       string             `json:"proxy"`
	Services    []Service          `json:"services"`
	Routes      []Route            `json:"routes"`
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

// V1 names a single service and network. V2 records literal upstreams per
// domain without inferring which shared network carried the traffic.
type Route struct {
	Domain      string    `json:"domain"`
	Proxy       string    `json:"proxy"`
	Upstream    string    `json:"upstream,omitempty"`
	Network     string    `json:"network,omitempty"`
	Bindings    []Binding `json:"bindings,omitempty"`
	Certificate bool      `json:"certificate,omitempty"`
}

type Binding struct {
	Unit        string `json:"unit,omitempty"`
	Redirect    string `json:"redirect,omitempty"`
	Upstream    string `json:"upstream,omitempty"`
	Conditional bool   `json:"conditional,omitempty"`
	Unresolved  string `json:"unresolved,omitempty"`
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

func ValidDomain(value string) bool { return len(value) <= 253 && domain.MatchString(value) }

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

func ValidUnit(name string) bool {
	return ValidIdentifier(name) && strings.HasSuffix(name, ".service") && len(name) > 8
}
func (s Snapshot) valid() bool {
	if s.Version < 4 && (s.Systemd != "" || s.Units != nil) || s.Version >= 4 && (!moduleValid(s.Systemd, len(s.Units)) || len(s.Units) > 256) {
		return false
	}
	units := map[string]bool{}
	for _, name := range s.Units {
		if !ValidUnit(name) || units[name] {
			return false
		}
		units[name] = true
	}
	if s.Version < 5 && s.OneShot != nil || s.Version < 6 && s.Runs != nil {
		return false
	}
	single := map[string]bool{}
	for _, name := range s.OneShot {
		if !units[name] || single[name] {
			return false
		}
		single[name] = true
	}
	if s.Version >= 6 && len(s.Runs) != len(single) {
		return false
	}
	for name, r := range s.Runs {
		if s.Version < 7 && (r.Trigger != 0 || r.Next != 0 || r.Started != 0 || r.Timeout != 0) || !single[name] || !r.Valid(s.CollectedAt.Unix()) {
			return false
		}
	}
	if s.Version < 1 || s.Version > 7 || !identifier.MatchString(s.Host) || s.CollectedAt.IsZero() ||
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
		if seen[r.Domain] || !ValidDomain(r.Domain) || !identifier.MatchString(r.Proxy) {
			return false
		}
		seen[r.Domain] = true
		if s.Version == 1 {
			if r.Bindings != nil || !identifier.MatchString(r.Upstream) || !identifier.MatchString(r.Network) {
				return false
			}
			continue
		}
		if r.Network != "" || r.Upstream != "" || len(r.Bindings) == 0 {
			return false
		}
		defaultSeen := false
		for _, b := range r.Bindings {
			if b.Redirect != "" && (s.Version < 3 || b.Conditional || b.Unresolved != "redirect" || b.Redirect == r.Domain || !slices.ContainsFunc(s.Routes, func(t Route) bool { return t.Domain == b.Redirect && t.Proxy == r.Proxy })) {
				return false
			}
			if b.Unit != "" && (b.Unresolved != "unix" || !units[b.Unit] || s.Version < 4) {
				return false
			}
			if b.Unresolved != "" {
				if b.Upstream != "" || (b.Unresolved != "external" && b.Unresolved != "unix" && b.Unresolved != "redirect") {
					return false
				}
			} else if !identifier.MatchString(b.Upstream) {
				return false
			}
			if !b.Conditional {
				if defaultSeen {
					return false
				}
				defaultSeen = true
			}
		}
	}
	return true
}
