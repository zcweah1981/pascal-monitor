package operations

import (
	"encoding/json"
	"os"
	"slices"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

type composeService struct {
	Image     string
	Scale     *int
	Deploy    struct{ Replicas *int }
	DependsOn map[string]json.RawMessage `json:"depends_on"`
}

// Dependents may be interrupted. Dependencies are never selected for recreation.
type Impact struct {
	Scope        string   `json:"scope"`
	Project      string   `json:"project,omitempty"`
	Service      string   `json:"service,omitempty"`
	Dependencies []string `json:"dependencies,omitempty"`
	Dependents   []string `json:"dependents,omitempty"`
	Projects     []string `json:"projects,omitempty"`
	Sites        []string `json:"sites,omitempty"`
	Routes       string   `json:"routes,omitempty"`
}

func composeImpact(model map[string]composeService, s Service) *Impact {
	i := &Impact{Scope: "single_service", Project: s.Project, Service: s.Service, Projects: []string{s.Project}}
	forward, reverse := map[string][]string{}, map[string][]string{}
	for id, v := range model {
		for dep := range v.DependsOn {
			forward[id] = append(forward[id], dep)
			reverse[dep] = append(reverse[dep], id)
		}
	}
	walk := func(graph map[string][]string) []string {
		seen := map[string]bool{s.Service: true}
		queue := []string{s.Service}
		for n := 0; n < len(queue); n++ {
			for _, id := range graph[queue[n]] {
				if !seen[id] {
					seen[id] = true
					queue = append(queue, id)
				}
			}
		}
		slices.Sort(queue[1:])
		return queue[1:]
	}
	i.Dependencies, i.Dependents = walk(forward), walk(reverse)
	return i
}

func (i *Impact) routes(file, instance string, s Service) {
	i.Routes = "unknown"
	if file == "" || !plainPath(file, false) {
		return
	}
	f, err := os.Open(file)
	if err != nil {
		return
	}
	defer f.Close()
	if st, err := f.Stat(); err != nil || st.Size() > 4<<20 {
		return
	}
	snap, err := discovery.Decode(f)
	if err != nil || snap.Docker != "ok" {
		return
	}
	if age := time.Since(snap.CollectedAt); age < 0 || age > 5*time.Minute {
		i.Routes = "stale"
		return
	}
	matched := false
	affected := map[string]bool{instance: true}
	for _, v := range snap.Services {
		if v.Instance == instance && (s.Service == "" || v.Project == s.Project && v.Service == s.Service) {
			matched = true
		}
		if v.Project == s.Project && slices.Contains(i.Dependents, v.Service) {
			affected[v.Instance] = true
		}
	}
	if !matched {
		i.Routes = "unmatched"
		return
	}
	view, err := discovery.Classify(snap)
	if err != nil {
		return
	}
	keys := map[string]bool{}
	sites := map[string]string{}
	for _, c := range view.Candidates {
		if affected[c.Instance] {
			keys[c.Key] = true
			i.Projects = append(i.Projects, c.Projects...)
		}
		if c.Kind == "site" {
			sites[c.Key] = c.Name
		}
	}
	slices.Sort(i.Projects)
	i.Projects = slices.Compact(i.Projects)
	if snap.Proxy != "ok" {
		return
	}
	// A shared proxy alone does not prove that a site reaches this target.
	// Join both halves of each route by the classifier's evidence.
	evidence := map[string]bool{}
	for _, e := range view.Edges {
		if keys[e.To] {
			evidence[e.Evidence] = true
		}
	}
	for _, e := range view.Edges {
		if site := sites[e.From]; site != "" && evidence[e.Evidence] {
			i.Sites = append(i.Sites, site)
		}
	}
	slices.Sort(i.Sites)
	i.Sites = slices.Compact(i.Sites)
	i.Routes = "snapshot"
}
