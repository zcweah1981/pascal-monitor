package discovery

import (
	"cmp"
	"slices"
	"strconv"
	"strings"
	"time"
)

type Preview struct {
	Runs        map[string]TaskRun `json:"runs,omitempty"`
	Systemd     string             `json:"systemd,omitempty"`
	Version     int                `json:"version"`
	Host        string             `json:"host"`
	CollectedAt time.Time          `json:"collectedAt"`
	Docker      string             `json:"docker"`
	Proxy       string             `json:"proxy"`
	Candidates  []Candidate        `json:"candidates"`
	Edges       []Edge             `json:"edges"`
}

type Candidate struct {
	FirstSeen   bool     `json:"firstSeen,omitempty"`
	Key         string   `json:"key"`
	Kind        string   `json:"kind"`
	Name        string   `json:"name"`
	Instance    string   `json:"instance,omitempty"`
	Projects    []string `json:"projects"`
	Evidence    string   `json:"evidence"`
	Confidence  string   `json:"confidence"`
	Recommended bool     `json:"recommended"`
	Excluded    string   `json:"excluded,omitempty"`
}

type Edge struct {
	From     string `json:"from"`
	To       string `json:"to"`
	Evidence string `json:"evidence"`
}

func (v Service) key(host string) string {
	if v.Project == "" {
		return host + "/instance/" + v.Instance
	}
	return host + "/compose/" + v.Project + "/" + v.Service + "/" + strconv.Itoa(v.Slot)
}

func (v Service) exclusion() string {
	switch {
	case v.OneOff:
		return "one-off"
	case v.Test:
		return "test"
	case v.State != "running":
		return v.State
	default:
		return ""
	}
}

// A name collision across shared networks is ambiguous. A single container
// sharing multiple networks remains one target, with every network in evidence.
func (r Route) match(b Binding, services []Service) (Service, Service, string, bool) {
	if b.Unresolved != "" {
		return Service{}, Service{}, "", false
	}
	var proxy, target Service
	for _, v := range services {
		if v.Name == r.Proxy {
			proxy = v
			break
		}
	}
	var networks []string
	for _, v := range services {
		if v.Service != b.Upstream && !(r.Network == "" && v.Name == b.Upstream) {
			continue
		}
		var shared []string
		for _, n := range v.Networks {
			if (r.Network == "" || r.Network == n) && slices.Contains(proxy.Networks, n) {
				shared = append(shared, n)
			}
		}
		if len(shared) == 0 {
			continue
		}
		if target.Name != "" || v.Name == proxy.Name || v.Project == "" {
			return Service{}, Service{}, "", false
		}
		networks, target = shared, v
	}
	if target.Name == "" {
		return Service{}, Service{}, "", false
	}
	slices.Sort(networks)
	proof := "route:" + r.Proxy + "/" + strings.Join(slices.Compact(networks), ",") + "/" + b.Upstream
	if r.Network == "" {
		scope := "default"
		if b.Conditional {
			scope = "conditional"
		}
		proof += "/" + r.Domain + "/" + scope
	}
	return proxy, target, proof, true
}

// Classify produces a preview only. Keys are scoped to the authenticated
// workspace by the caller, never by a workspace supplied in the snapshot.
func Classify(s Snapshot) (Preview, error) {
	if !s.valid() {
		return Preview{}, invalid
	}
	p := Preview{
		Runs: s.Runs, Systemd: s.Systemd, Version: s.Version, Host: s.Host, CollectedAt: s.CollectedAt,
		Docker: s.Docker, Proxy: s.Proxy, Edges: []Edge{},
	}
	host := Candidate{
		Key: s.Host + "/host", Kind: "host", Name: s.Host, Projects: []string{},
		Evidence: "host", Confidence: "high", Recommended: true,
	}
	services := map[string]*Candidate{}
	for _, v := range s.Services {
		c := &Candidate{
			Key: v.key(s.Host), Name: v.Name, Instance: v.Instance, Kind: "container",
			Projects: []string{}, Evidence: "no-compose-labels", Confidence: "low", Excluded: v.exclusion(),
		}
		if v.Database {
			c.Kind = "database"
		}
		if v.Project != "" {
			c.Projects = []string{v.Project}
			c.Evidence = "compose:" + v.Project + "/" + v.Service
			c.Confidence = "high"
			c.Recommended = c.Excluded == ""
		}
		services[v.Name] = c
	}
	for _, unit := range s.Units {
		title := strings.TrimSuffix(unit, ".service")
		evidence := "systemd-local"
		if slices.Contains(s.OneShot, unit) {
			evidence = "systemd-oneshot"
			if s.Version >= 6 {
				evidence = "systemd-task"
			}
		}
		p.Candidates = append(p.Candidates, Candidate{Key: s.Host + "/systemd/" + unit, Kind: "systemd", Name: unit, Projects: []string{title}, Evidence: evidence, Confidence: "low"})
		host.Projects = append(host.Projects, title)
	}
	proxyTargets := map[string][]string{}
	for _, r := range s.Routes {
		site := Candidate{
			Key: s.Host + "/site/" + r.Domain, Kind: "site", Name: r.Domain,
			Projects: []string{}, Evidence: "route-unresolved", Confidence: "low",
		}
		bindings := r.Bindings
		if s.Version == 1 {
			bindings = []Binding{{Upstream: r.Upstream}}
		}
		for _, binding := range bindings {
			if binding.Unresolved != "" && site.Evidence == "route-unresolved" && len(bindings) == 1 {
				site.Evidence = "route-unresolved:" + binding.Unresolved
			}
			if binding.Unit != "" {
				title := strings.TrimSuffix(binding.Unit, ".service")
				site.Projects = append(site.Projects, title)
				scope := "default"
				if binding.Conditional {
					scope = "conditional"
					if site.Evidence == "route-unresolved" || site.Evidence == "conditional-only" || site.Evidence == "route-unresolved:unix" {
						site.Evidence = "systemd-conditional"
					}
				} else {
					site.Evidence = "systemd-socket"
				}
				key := s.Host + "/systemd/" + binding.Unit
				proof := "route:" + r.Proxy + "/@unix/" + binding.Unit + "/" + r.Domain + "/" + scope
				if proxy := services[r.Proxy]; proxy != nil {
					proxyTargets[r.Proxy] = append(proxyTargets[r.Proxy], title)
					p.Edges = append(p.Edges, Edge{site.Key, proxy.Key, proof}, Edge{proxy.Key, key, proof})
				} else {
					p.Edges = append(p.Edges, Edge{site.Key, key, proof})
				}
				continue
			}
			proxy, target, proof, ok := r.match(binding, s.Services)
			if !ok {
				continue
			}
			c := services[proxy.Name]
			site.Projects = append(site.Projects, target.Project)
			excluded := cmp.Or(c.Excluded, services[target.Name].Excluded)
			if !binding.Conditional {
				site.Evidence = proof
				site.Confidence = "high"
				site.Excluded = excluded
				site.Recommended = excluded == ""
			} else if site.Evidence == "route-unresolved" {
				site.Evidence = "conditional-only"
			}
			proxyTargets[proxy.Name] = append(proxyTargets[proxy.Name], target.Project)
			c.Evidence = "proxy-routes"
			c.Confidence = "high"
			c.Recommended = c.Recommended || excluded == ""
			p.Edges = append(p.Edges, Edge{site.Key, c.Key, proof}, Edge{c.Key, target.key(s.Host), proof})
		}
		slices.Sort(site.Projects)
		site.Projects = slices.Compact(site.Projects)
		dns := site
		dns.Kind, dns.Key = "domain", s.Host+"/domain/"+r.Domain
		p.Candidates = append(p.Candidates, dns, site)
		p.Edges = append(p.Edges, Edge{dns.Key, site.Key, "route-domain"})
		if r.Certificate {
			tls := site
			tls.Kind, tls.Key = "certificate", s.Host+"/certificate/"+r.Domain
			tls.Evidence = "tls+" + site.Evidence
			p.Candidates = append(p.Candidates, tls)
			p.Edges = append(p.Edges, Edge{dns.Key, tls.Key, "tls-domain"}, Edge{tls.Key, site.Key, "tls-site"})
		}
	}
	// A direct same-proxy redirect suggests ownership, never a forwarding edge.
	if s.Version >= 3 {
		bySite := map[string]Candidate{}
		for _, n := range p.Candidates {
			if n.Kind == "site" {
				bySite[n.Name] = n
			}
		}
		for _, r := range s.Routes {
			if len(r.Bindings) != 1 || r.Bindings[0].Redirect == "" {
				continue
			}
			target := bySite[r.Bindings[0].Redirect]
			if len(target.Projects) != 1 || !target.Recommended {
				continue
			}
			for i, n := range p.Candidates {
				if n.Name == r.Domain && (n.Kind == "domain" || n.Kind == "site" || n.Kind == "certificate") {
					p.Candidates[i].Projects = slices.Clone(target.Projects)
					p.Candidates[i].Evidence = "redirect-to:" + target.Name
				}
			}
		}
	}
	for _, c := range services {
		targets := proxyTargets[c.Name]
		slices.Sort(targets)
		targets = slices.Compact(targets)
		// A proxy proven to serve several projects is shared infrastructure.
		// Its deployment stack remains in the key, not a new customer project.
		if len(targets) > 1 {
			c.Projects = targets
		} else {
			c.Projects = append(c.Projects, targets...)
		}
		host.Projects = append(host.Projects, c.Projects...)
		p.Candidates = append(p.Candidates, *c)
	}
	p.Candidates = append(p.Candidates, host)
	for i := range p.Candidates {
		c := &p.Candidates[i]
		slices.Sort(c.Projects)
		c.Projects = slices.Compact(c.Projects)
	}
	slices.SortFunc(p.Candidates, func(a, b Candidate) int { return cmp.Compare(a.Key, b.Key) })
	slices.SortFunc(p.Edges, func(a, b Edge) int {
		return cmp.Or(cmp.Compare(a.From, b.From), cmp.Compare(a.To, b.To), cmp.Compare(a.Evidence, b.Evidence))
	})
	p.Edges = slices.Compact(p.Edges)
	return p, nil
}
