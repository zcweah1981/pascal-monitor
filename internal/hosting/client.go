package hosting

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"github.com/zcweah1981/pascal-monitor/internal/webprobe"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"
)

// Access never appears in a response. Only fixed provider queries are supported.
type Access struct{ Provider, Scope, Token string }
type Choice struct{ ID, Name, Env, Label, Project string }
type Snapshot struct {
	TokenExpires      int64  `json:",omitempty"`
	ScopeLabel        string `json:",omitempty"`
	Connection, Alias string `json:",omitempty"`
	Choice
	Deployment, State, Created string
	Domains                    []string
	Health                     *Health `json:",omitempty"`
}
type Client struct{ Transport http.RoundTripper }
type api struct {
	profiles map[string]profile
	Access
	client *http.Client
	ctx    context.Context
}

// Project and account IDs are path segments, never URLs.
var projectRef = regexp.MustCompile("^[a-z]{20}$")
var publicTable = regexp.MustCompile("^[A-Za-z_][A-Za-z0-9_]{0,62}$")
var id = regexp.MustCompile("^[A-Za-z0-9_-]{1,128}$")
var token = regexp.MustCompile("^[!-~]{8,}$")
var Denied = errors.New("denied")
var Limited = errors.New("limited")
var Missing = errors.New("missing")
var Timeout = errors.New("provider timeout")
var Unavailable = errors.New("unavailable")

func (a Access) railwayProject() bool {
	return a.Provider == "railway" && strings.HasPrefix(a.Scope, "project:")
}

func (a Access) Valid() bool {
	if a.Provider == "digitalocean" {
		return (webprobe.Target{Kind: "dns", Scheme: "https", Domain: a.Scope}).Valid() && len(a.Token) <= 2048 && token.MatchString(a.Token)
	}
	if a.railwayProject() {
		return id.MatchString(strings.TrimPrefix(a.Scope, "project:")) && len(a.Token) <= 2048 && token.MatchString(a.Token)
	}
	if a.Provider == "supabase_public" {
		ref, table, specified := strings.Cut(a.Scope, "/")
		return projectRef.MatchString(ref) && (!specified || publicTable.MatchString(table)) &&
			len(a.Token) <= 256 && strings.HasPrefix(a.Token, "sb_publishable_") && token.MatchString(a.Token)
	}
	if a.Provider == "database" {
		return a.Scope == "" && a.Token == ""
	}
	return slices.Contains([]string{"vercel", "railway", "pages", "workers", "dns", "supabase"}, a.Provider) && len(a.Token) <= 2048 && token.MatchString(a.Token) && (id.MatchString(a.Scope) || (a.Provider == "vercel" || a.Provider == "railway" || a.Provider == "supabase") && a.Scope == "")
}
func (c Client) Open(ctx context.Context, a Access) *api {
	return &api{nil, a, &http.Client{Transport: c.Transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}, ctx}
}
func (p *api) read(path string, query any, out any) error {
	if !p.Valid() {
		return Denied
	}
	method, base := "GET", "https://api.cloudflare.com/client/v4"
	var body io.Reader
	switch p.Provider {
	case "digitalocean":
		base = "https://api.digitalocean.com/v2"
	case "supabase":
		base = "https://api.supabase.com"
	case "vercel":
		base = "https://api.vercel.com"
		if p.Scope != "" {
			sep := "?"
			if strings.Contains(path, "?") {
				sep = "&"
			}
			path += sep + "teamId=" + p.Scope
		}
	case "railway":
		method, base = "POST", "https://backboard.railway.com/graphql/v2"
		b, _ := json.Marshal(query)
		body = bytes.NewReader(b)
	}
	req, e := http.NewRequestWithContext(p.ctx, method, base+path, body)
	if e != nil {
		return Unavailable
	}
	req.Header.Set("User-Agent", "PascalMonitor/1")
	if p.railwayProject() {
		req.Header.Set("Project-Access-Token", p.Token)
	} else {
		req.Header.Set("Authorization", "Bearer "+p.Token)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, e := p.client.Do(req)
	if errors.Is(e, context.DeadlineExceeded) {
		return Timeout
	}
	if e != nil {
		return Unavailable
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case 401, 403:
		return Denied
	case 429:
		return Limited
	case 404:
		return Missing
	case 200:
	default:
		return Unavailable
	}
	b, e := io.ReadAll(io.LimitReader(resp.Body, 4<<20+1))
	if errors.Is(e, context.DeadlineExceeded) {
		return Timeout
	}
	if e != nil || len(b) > 4<<20 {
		return Unavailable
	}
	if p.Provider != "vercel" && p.Provider != "supabase" && p.Provider != "digitalocean" {
		var envelope struct {
			Success bool
			Errors  []struct {
				Message    string
				Extensions struct{ Code string }
			}
			Data, Result json.RawMessage
		}
		if json.Unmarshal(b, &envelope) != nil {
			return Unavailable
		}
		if p.Provider == "railway" {
			if len(envelope.Errors) > 0 {
				first := envelope.Errors[0]
				// Railway returns HTTP 200 even for a revoked environment token.
				if p.railwayProject() && first.Extensions.Code == "INTERNAL_SERVER_ERROR" && first.Message == "Project Token not found" {
					return Denied
				}
				switch first.Extensions.Code {
				case "UNAUTHENTICATED", "FORBIDDEN":
					return Denied
				case "RATE_LIMITED", "TOO_MANY_REQUESTS":
					return Limited
				}
				return Unavailable
			}
			b = envelope.Data
		} else {
			if !envelope.Success {
				return Unavailable
			}
			b = envelope.Result
		}
	}
	if string(b) == "null" || json.Unmarshal(b, out) != nil {
		return Unavailable
	}
	return nil
}
func (p *api) account() string { return "/accounts/" + p.Scope }
func (p *api) railwayEnvironment() (string, error) {
	var data struct {
		ProjectToken struct{ ProjectID, EnvironmentID string }
	}
	if err := p.read("", map[string]string{"query": "query{projectToken{projectId environmentId}}"}, &data); err != nil {
		return "", err
	}
	if !id.MatchString(data.ProjectToken.EnvironmentID) || "project:"+data.ProjectToken.ProjectID != p.Scope {
		return "", Denied
	}
	return data.ProjectToken.EnvironmentID, nil
}

func (p *api) List() ([]Choice, error) {
	var list []Choice
	add := func(key, name, env, label string) {
		if id.MatchString(key) && id.MatchString(env) && name != "" && label != "" {
			list = append(list, Choice{key, name, env, label, p.Scope})
		}
	}
	switch p.Provider {
	case "supabase_public":
		if !p.Valid() {
			return nil, Denied
		}
		ref, table, _ := strings.Cut(p.Scope, "/")
		label := "仅 Auth"
		if table != "" {
			label = "Auth + REST · " + table
		}
		add(ref, ref+".supabase.co", "public", label)
	case "database":
		for key, r := range p.profiles {
			add(key, r.Name, r.Engine, r.Engine)
		}
		slices.SortFunc(list, func(a, b Choice) int { return strings.Compare(a.ID, b.ID) })
	case "supabase":
		var rows []struct{ Ref, Name string }
		if e := p.read("/v1/projects", nil, &rows); e != nil {
			return nil, e
		}
		for _, r := range rows {
			if projectRef.MatchString(r.Ref) && (p.Scope == "" || p.Scope == r.Ref) {
				add(r.Ref, r.Name, "services", "平台健康")
			}
		}
	case "vercel", "pages":
		var rows []struct{ ID, Name string }
		if p.Provider == "vercel" {
			var v struct{ Projects []struct{ ID, Name string } }
			if e := p.read("/v10/projects?limit=100", nil, &v); e != nil {
				return nil, e
			}
			rows = v.Projects
		} else if e := p.read(p.account()+"/pages/projects?per_page=100", nil, &rows); e != nil {
			return nil, e
		}
		for _, r := range rows {
			add(r.ID, r.Name, "production", "生产")
			add(r.ID, r.Name, "preview", "预览")
		}
	case "workers":
		var rows []struct{ ID string }
		if e := p.read(p.account()+"/workers/scripts", nil, &rows); e != nil {
			return nil, e
		}
		for _, r := range rows {
			add(r.ID, r.ID, "production", "当前流量")
		}
	case "digitalocean":
		var zone struct{ Domain struct{ Name string } }
		if e := p.read("/domains/"+p.Scope, nil, &zone); e != nil {
			return nil, e
		}
		if zone.Domain.Name != p.Scope {
			return nil, Missing
		}
		add("zone", p.Scope, "dns", "DNS 记录")
	case "dns":
		var zone struct{ ID, Name string }
		if e := p.read("/zones/"+p.Scope, nil, &zone); e != nil {
			return nil, e
		}
		if zone.ID != p.Scope {
			return nil, Missing
		}
		add(zone.ID, zone.Name, "dns", "DNS 记录")
	case "railway":
		type nodes struct {
			Edges []struct{ Node struct{ ID, Name string } }
		}
		type project struct {
			ID, Name               string
			Services, Environments nodes
		}
		if p.railwayProject() {
			env, err := p.railwayEnvironment()
			if err != nil {
				return nil, err
			}
			var data struct {
				Project     project
				Environment struct{ ID, Name string }
			}
			pid := strings.TrimPrefix(p.Scope, "project:")
			q := map[string]any{"query": "query($p:String!,$e:String!){project(id:$p){id name services{edges{node{id name}}}} environment(id:$e){id name}}", "variables": map[string]string{"p": pid, "e": env}}
			if err = p.read("", q, &data); err != nil {
				return nil, err
			}
			if data.Project.ID != pid || data.Environment.ID != env {
				return nil, Missing
			}
			for _, s := range data.Project.Services.Edges {
				if id.MatchString(s.Node.ID) {
					list = append(list, Choice{s.Node.ID, data.Project.Name + " / " + s.Node.Name, env, data.Environment.Name, pid})
				}
			}
			break
		}
		var data struct {
			Projects struct{ Edges []struct{ Node project } }
		}
		q := map[string]string{"query": "query{projects{edges{node{id name services{edges{node{id name}}} environments{edges{node{id name}}}}}}}"}
		if e := p.read("", q, &data); e != nil {
			return nil, e
		}
		for _, edge := range data.Projects.Edges {
			pr := edge.Node
			if !id.MatchString(pr.ID) || p.Scope != "" && p.Scope != pr.ID {
				continue
			}
			for _, s := range pr.Services.Edges {
				for _, env := range pr.Environments.Edges {
					if !id.MatchString(s.Node.ID) || !id.MatchString(env.Node.ID) {
						continue
					}
					list = append(list, Choice{s.Node.ID, pr.Name + " / " + s.Node.Name, env.Node.ID, env.Node.Name, pr.ID})
				}
			}
		}
	}
	if len(list) > 500 {
		return nil, Limited
	}
	return list, nil
}

func (s *Snapshot) add(names ...string) {
	for _, n := range names {
		n = strings.ToLower(strings.TrimSuffix(n, "."))
		if (webprobe.Target{Kind: "dns", Scheme: "https", Domain: n}).Valid() && !slices.Contains(s.Domains, n) && len(s.Domains) < 100 {
			s.Domains = append(s.Domains, n)
		}
	}
}

// Optional expiry evidence only. A token may grant zone reads but no
// user-token metadata. Missing evidence must never fail the project check.
func (p *api) TokenExpiry() int64 {
	if p.Provider != "dns" && p.Provider != "pages" && p.Provider != "workers" {
		return 0
	}
	var data struct {
		Status  string
		Expires string `json:"expires_on"`
	}
	child := *p
	ctx, cancel := context.WithTimeout(p.ctx, 2*time.Second)
	defer cancel()
	child.ctx = ctx
	if child.read("/user/tokens/verify", nil, &data) != nil || data.Status != "active" {
		return 0
	}
	t, e := time.Parse(time.RFC3339, data.Expires)
	if e != nil || t.Unix() <= 0 {
		return 0
	}
	return t.Unix()
}

func (p *api) Snapshot(c Choice) (Snapshot, error) {
	s := Snapshot{Choice: c, State: "unknown"}
	if p.Provider == "vercel" && p.Scope != "" {
		s.ScopeLabel = "团队 · " + p.Scope
	}
	if p.Provider == "railway" && p.railwayProject() {
		s.ScopeLabel = "单环境 · " + c.Label
	}
	if !id.MatchString(c.ID) || !id.MatchString(c.Env) {
		return s, Missing
	}
	switch p.Provider {
	case "supabase_public":
		ref, table, _ := strings.Cut(p.Scope, "/")
		if !p.Valid() || ref != c.ID || c.Env != "public" || c.Project != p.Scope {
			return s, Denied
		}
		status := func(method, path string) int {
			req, e := http.NewRequestWithContext(p.ctx, method, "https://"+ref+".supabase.co"+path, nil)
			if e != nil {
				return 0
			}
			req.Header.Set("apikey", p.Token)
			req.Header.Set("User-Agent", "PascalMonitor/1")
			resp, e := p.client.Do(req)
			if e != nil {
				return 0
			}
			resp.Body.Close()
			return resp.StatusCode
		}
		h := &Health{AuthCode: status("GET", "/auth/v1/health")}
		if h.AuthCode == http.StatusTooManyRequests {
			return s, Limited
		}
		// The REST root serves a privileged OpenAPI document. Never probe it
		// with a publishable key or guess a relation for older bindings.
		if table == "" {
			switch h.AuthCode {
			case 0:
				return s, Unavailable
			case 401, 403:
				return s, Denied
			case 200:
				s.State = "AUTH_ONLY"
			default:
				s.State = "DEGRADED"
			}
			s.Health = h
			return s, nil
		}
		h.RestCode = status("HEAD", "/rest/v1/"+table+"?limit=0")
		if h.RestCode == http.StatusTooManyRequests {
			return s, Limited
		}
		s.Health = h
		s.State = "HEALTHY"
		if h.AuthCode != 200 || h.RestCode != 200 {
			s.State = "DEGRADED"
		}
		if h.AuthCode == 200 && (h.RestCode == 401 || h.RestCode == 403) {
			s.State = "RESTRICTED"
		}
		if h.AuthCode == 0 && h.RestCode == 0 {
			return s, Unavailable
		}
		if (h.AuthCode == 401 || h.AuthCode == 403) && (h.RestCode == 401 || h.RestCode == 403) {
			return s, Denied
		}
		return s, nil
	case "database":
		r, ok := p.profiles[c.ID]
		if !ok || r.Engine != c.Env {
			return s, Missing
		}
		h := r.check(p.ctx)
		s.Health = &h
		s.State = "DEGRADED"
		if h.Query == "OK" {
			s.State = "HEALTHY"
		}
		return s, nil
	case "supabase":
		if !projectRef.MatchString(c.ID) || p.Scope != "" && c.ID != p.Scope {
			return s, Missing
		}
		var services []struct{ Name, Status string }
		if e := p.read("/v1/projects/"+c.ID+"/health?services=rest&services=db", nil, &services); e != nil {
			return s, e
		}
		h := &Health{}
		for _, v := range services {
			if !slices.Contains([]string{"ACTIVE_HEALTHY", "COMING_UP", "UNHEALTHY"}, v.Status) {
				continue
			}
			if v.Name == "rest" {
				h.API = v.Status
			} else if v.Name == "db" {
				h.Database = v.Status
			}
		}
		s.Health = h
		if h.API == "UNHEALTHY" || h.Database == "UNHEALTHY" {
			s.State = "DEGRADED"
		} else if h.API == "ACTIVE_HEALTHY" && h.Database == "ACTIVE_HEALTHY" {
			s.State = "HEALTHY"
		}
		return s, nil
	case "vercel":
		var r struct {
			Deployments []struct {
				UID, URL, State, ReadyState, Target, CustomEnvironmentID string
				Created                                                  json.Number
			}
		}
		path := "/v7/deployments?limit=100&projectId=" + c.ID
		if c.Env == "production" {
			path += "&target=production"
		}
		if e := p.read(path, nil, &r); e != nil {
			return s, e
		}
		for _, d := range r.Deployments {
			if d.CustomEnvironmentID != "" || !(d.Target == c.Env || c.Env == "preview" && d.Target == "") {
				continue
			}
			s.Deployment, s.State = d.UID, d.ReadyState
			if s.State == "" {
				s.State = d.State
			}
			if ms, e := d.Created.Int64(); e == nil && ms > 0 {
				s.Created = time.UnixMilli(ms).UTC().Format(time.RFC3339)
			}
			s.add(d.URL)
			break
		}
		if c.Env == "production" {
			var r struct {
				Domains []struct {
					Name, GitBranch, CustomEnvironmentID string
					Verified                             bool
				}
			}
			if e := p.read("/v9/projects/"+c.ID+"/domains?limit=100", nil, &r); e != nil {
				return s, e
			}
			for _, v := range r.Domains {
				if v.Verified && v.GitBranch == "" && v.CustomEnvironmentID == "" {
					s.add(v.Name)
				}
			}
		}
	case "railway":
		if p.railwayProject() {
			env, err := p.railwayEnvironment()
			if err != nil {
				return s, err
			}
			if c.Env != env || "project:"+c.Project != p.Scope {
				return s, Denied
			}
		}
		type domain struct{ Domain string }
		var r struct {
			ServiceInstance *struct {
				LatestDeployment *struct{ ID, Status, CreatedAt string }
			}
			Domains struct{ ServiceDomains, CustomDomains []domain }
		}
		q := map[string]any{"query": "query($p:String!,$s:String!,$e:String!){serviceInstance(serviceId:$s,environmentId:$e){latestDeployment{id status createdAt}} domains(projectId:$p,serviceId:$s,environmentId:$e){serviceDomains{domain} customDomains{domain}}}", "variables": map[string]string{"p": c.Project, "s": c.ID, "e": c.Env}}
		if e := p.read("", q, &r); e != nil {
			return s, e
		}
		if r.ServiceInstance == nil {
			return s, Missing
		}
		if d := r.ServiceInstance.LatestDeployment; d != nil {
			s.Deployment, s.State, s.Created = d.ID, d.Status, d.CreatedAt
		}
		for _, d := range append(r.Domains.ServiceDomains, r.Domains.CustomDomains...) {
			s.add(d.Domain)
		}
	case "pages":
		if !id.MatchString(c.Name) {
			return s, Missing
		}
		path := p.account() + "/pages/projects/" + c.Name
		var project struct {
			ID      string
			Domains []string
		}
		if e := p.read(path, nil, &project); e != nil {
			return s, e
		}
		if project.ID != c.ID {
			return s, Missing
		}
		if c.Env == "production" {
			s.add(project.Domains...)
		}
		var rows []struct {
			ID, Environment, URL string
			Aliases              []string
			Created              string                  `json:"created_on"`
			Stage                struct{ Status string } `json:"latest_stage"`
		}
		if e := p.read(path+"/deployments?env="+c.Env+"&per_page=1", nil, &rows); e != nil {
			return s, e
		}
		if len(rows) > 0 && rows[0].Environment == c.Env {
			d := rows[0]
			s.Deployment, s.State, s.Created = d.ID, d.Stage.Status, d.Created
			for _, raw := range append(d.Aliases, d.URL) {
				if u, e := url.Parse(raw); e == nil && u.Scheme == "https" {
					s.add(u.Hostname())
				} else {
					s.add(raw)
				}
			}
		}
	case "workers":
		var r struct {
			Deployments []struct {
				ID      string
				Created string `json:"created_on"`
			}
		}
		if e := p.read(p.account()+"/workers/scripts/"+c.ID+"/deployments", nil, &r); e != nil {
			return s, e
		}
		if len(r.Deployments) > 0 {
			d := r.Deployments[0]
			s.Deployment, s.Created, s.State = d.ID, d.Created, "ACTIVE"
		}
		var domains []struct{ Service, Environment, Hostname string }
		if e := p.read(p.account()+"/workers/domains?service="+c.ID, nil, &domains); e != nil {
			return s, e
		}
		for _, d := range domains {
			if d.Service == c.ID && d.Environment == "production" {
				s.add(d.Hostname)
			}
		}
	case "digitalocean":
		if c.ID != "zone" || c.Env != "dns" || c.Project != p.Scope {
			return s, Missing
		}
		var rr struct {
			Records []struct{ Type, Name string } `json:"domain_records"`
		}
		if e := p.read("/domains/"+p.Scope+"/records?per_page=200", nil, &rr); e != nil {
			return s, e
		}
		for _, d := range rr.Records {
			if !slices.Contains([]string{"A", "AAAA", "CNAME"}, d.Type) {
				continue
			}
			if d.Name == "@" {
				s.add(p.Scope)
			} else {
				s.add(d.Name + "." + p.Scope)
			}
		}
		s.State = "DNS"
	case "dns":
		if c.ID != p.Scope {
			return s, Missing
		}
		var records []struct{ Type, Name string }
		if e := p.read("/zones/"+c.ID+"/dns_records?per_page=100", nil, &records); e != nil {
			return s, e
		}
		for _, d := range records {
			if slices.Contains([]string{"A", "AAAA", "CNAME"}, d.Type) {
				s.add(d.Name)
			}
		}
		s.State = "DNS"
	}
	if s.State == "" || s.Deployment == "" && s.State != "DNS" {
		s.State = "unknown"
	}
	return s, nil
}
