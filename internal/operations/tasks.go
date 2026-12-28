package operations

import (
	"context"
	"regexp"
	"slices"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
)

type ProcessCost struct {
	RSS       int64
	CPU, Span float64
}

type Health struct {
	Sources    *agent.DiskSources       `json:",omitempty"`
	Process    *ProcessCost             `json:",omitempty"`
	At         int64                    `json:",omitempty"`
	Containers map[string]agent.Reading `json:",omitempty"`
	Version    string
	Arch       string
	Seconds    int64
	Metrics    agent.Metrics
	RX, TX     *uint64
}

type Choice struct{ Action, Target string }
type Job struct {
	ID, Lease, Action, Target, Digest, Confirm string
	Expires                                    int64
}
type Receipt struct {
	ID, Lease string
	Result    Result
}
type Pull struct {
	Choices []Choice
	Receipt *Receipt
}

func Hash(v string) bool { return hexID.MatchString(v) }
func (c Choice) Valid() bool {
	if !name.MatchString(c.Target) {
		return false
	}
	switch c.Action {
	case "agent":
		return Hash(c.Target)
	case "restart", "upgrade", "rollback", "backup", "restore":
		return true
	}
	return false
}
func (j Job) Allowed(choices []Choice) bool {
	c := Choice{j.Action, j.Target}
	return c.Valid() && slices.Contains(choices, c) && ((j.Action == "restore" && Hash(j.Digest)) || (j.Action != "restore" && j.Digest == ""))
}

func RemotePolicy(file string) (Policy, []Choice, bool) {
	p, ok := load(file)
	if !ok {
		return p, nil, false
	}
	var options []Choice
	valid := true
	add := func(a, t string) {
		c := Choice{a, t}
		if c.Valid() {
			options = append(options, c)
		} else {
			valid = false
		}
	}
	for k := range p.Restart {
		add("restart", k)
	}
	for k, s := range p.Upgrade {
		add("upgrade", k)
		if s.AllowRollback {
			add("rollback", k)
		}
	}
	for k := range p.Backup {
		add("backup", k)
		if p.Restore[k] {
			add("restore", k)
		}
	}
	if p.AgentSHA256 != "" {
		add("agent", p.AgentSHA256)
	}
	return p, options, valid && len(options) > 0 && len(options) <= 128
}

// Only local policy keys and a verified archive digest can reach the existing engine.
func (p Policy) Maintain(ctx context.Context, j Job) Result {
	args := []string{j.Action, j.Target}
	if j.Action == "restore" {
		args = append(args, j.Digest)
	}
	if j.Confirm != "" {
		args = append(args, "--confirm", j.Confirm)
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Minute)
	defer cancel()
	return execute(ctx, p, args, dockerCommand)
}

var field = regexp.MustCompile("^[A-Za-z0-9_./:@-]{0,384}$")

func (r Result) Safe() bool {
	for _, s := range []string{r.Previous, r.Output, r.Reason, r.Container, r.State, r.Image, r.Desired, r.Digest, r.Action, r.Target} {
		if !field.MatchString(s) {
			return false
		}
	}
	if r.Digest != "" && !Hash(r.Digest) {
		return false
	}
	if i := r.Impact; i != nil {
		for _, list := range [][]string{{i.Scope, i.Project, i.Service, i.Routes}, i.Dependencies, i.Dependents, i.Projects, i.Sites} {
			for _, s := range list {
				if !field.MatchString(s) {
					return false
				}
			}
		}
	}
	return true
}
