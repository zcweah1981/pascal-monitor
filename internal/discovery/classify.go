package discovery

import (
	"cmp"
	"slices"
	"strconv"
	"time"
)

type Preview struct {
	Version     int         `json:"version"`
	Host        string      `json:"host"`
	CollectedAt time.Time   `json:"collectedAt"`
	Docker      string      `json:"docker"`
	Proxy       string      `json:"proxy"`
	Candidates  []Candidate `json:"candidates"`
	Edges       []Edge      `json:"edges"`
}

type Candidate struct {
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

// Match the exact upstream service on a network shared with this proxy.
// Several matching slots are ambiguous even if they share a project.
func (r Route) match(services []Service) (Service, Service, bool) {
	var proxy, target Service
	count := 0
	for _, v := range services {
		if !slices.Contains(v.Networks, r.Network) {
			continue
		}
		if v.Name == r.Proxy {
			proxy = v
		}
		if v.Service == r.Upstream {
			target = v
			count++
		}
	}
	return proxy, target, count == 1 && proxy.Name != "" && proxy.Name != target.Name
}

// Classify produces a preview only. Keys are scoped to the authenticated
// workspace by the caller, never by a workspace supplied in the snapshot.
func Classify(s Snapshot) (Preview, error) {
	if !s.valid() {
		return Preview{}, invalid
	}
	p := Preview{
		Version: s.Version, Host: s.Host, CollectedAt: s.CollectedAt,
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
	proxyTargets := map[string][]string{}
	for _, r := range s.Routes {
		site := Candidate{
			Key: s.Host + "/site/" + r.Domain, Kind: "site", Name: r.Domain,
			Projects: []string{}, Evidence: "route-unresolved", Confidence: "low",
		}
		if proxy, target, ok := r.match(s.Services); ok {
			c := services[proxy.Name]
			proof := "route:" + r.Proxy + "/" + r.Network + "/" + r.Upstream
			site.Projects = []string{target.Project}
			site.Evidence = proof
			site.Confidence = "high"
			site.Excluded = cmp.Or(c.Excluded, services[target.Name].Excluded)
			site.Recommended = site.Excluded == ""
			proxyTargets[proxy.Name] = append(proxyTargets[proxy.Name], target.Project)
			c.Evidence = "proxy-routes"
			c.Confidence = "high"
			c.Recommended = c.Recommended || site.Recommended
			p.Edges = append(p.Edges, Edge{site.Key, c.Key, proof}, Edge{c.Key, target.key(s.Host), proof})
		}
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
