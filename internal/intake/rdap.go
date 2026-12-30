package intake

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"golang.org/x/net/publicsuffix"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"
)

type registration struct {
	Source                          string
	ManualExpires, AutomaticExpires int64
	Conflict                        bool
	Domain                          string
	Checked, Expires                int64
	State, Text                     string
}

func providerDomain(host string) bool {
	host = strings.ToLower(strings.TrimSuffix(host, "."))
	for _, suffix := range []string{".supabase.co", ".vercel.app", ".up.railway.app", ".pages.dev", ".workers.dev"} {
		if strings.HasSuffix(host, suffix) {
			return true
		}
	}
	return false
}

func registeredName(host string) string {
	if providerDomain(host) {
		return ""
	}
	host = strings.ToLower(host)
	_, ok := publicsuffix.PublicSuffix(host)
	if !ok {
		return ""
	}
	name, e := publicsuffix.EffectiveTLDPlusOne(host)
	if e != nil {
		return ""
	}
	return name
}
func rdapGet(ctx context.Context, c *http.Client, endpoint string, dst any) error {
	req, e := http.NewRequestWithContext(ctx, "GET", endpoint, nil)
	if e != nil {
		return invalid
	}
	req.Header.Set("Accept", "application/rdap+json, application/json")
	resp, e := c.Do(req)
	if e != nil {
		return e
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return invalid
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(dst)
}
func lookupExpiry(ctx context.Context, c *http.Client, base, domain string, meta ...*publicDetails) int64 {
	u, e := url.Parse(base)
	if domain == "" || e != nil || u.Scheme != "https" || u.Hostname() == "" || u.Port() != "" || u.User != nil || u.RawQuery != "" {
		return 0
	}
	var out struct {
		LDHName  string
		Entities []struct {
			Roles      []string
			VCardArray []json.RawMessage
		}
		Events []struct{ EventAction, EventDate string }
	}
	if rdapGet(ctx, c, strings.TrimRight(base, "/")+"/domain/"+domain, &out) != nil || !strings.EqualFold(out.LDHName, domain) {
		return 0
	}
	if len(meta) > 0 {
		for _, ent := range out.Entities {
			if !slices.Contains(ent.Roles, "registrar") || len(ent.VCardArray) != 2 {
				continue
			}
			var props [][]json.RawMessage
			if json.Unmarshal(ent.VCardArray[1], &props) != nil {
				continue
			}
			for _, item := range props {
				var label string
				if len(item) == 4 && string(item[0]) == `"fn"` && json.Unmarshal(item[3], &label) == nil && len(label) <= 160 && !strings.ContainsAny(label, "@\n\r") {
					meta[0].Registrar = strings.TrimSpace(label)
				}
			}
		}
		for _, event := range out.Events {
			if event.EventAction == "registration" {
				if t, e := time.Parse(time.RFC3339, event.EventDate); e == nil {
					meta[0].Registered = t.Unix()
				}
			}
		}
	}
	for _, ev := range out.Events {
		if ev.EventAction == "expiration" {
			if t, e := time.Parse(time.RFC3339, ev.EventDate); e == nil {
				return t.Unix()
			}
		}
	}
	return 0
}
func (r *registration) resolve(now int64, p policy) {
	if name := registeredName(r.Domain); name != "" {
		r.Domain = name
	}
	if providerDomain(r.Domain) && p.manualExpiry == 0 {
		r.Source, r.State, r.Text = "provider", "managed", "供应商管理 · 仅检查 DNS，不提醒注册续费"
		r.Expires = 0
		return
	}
	r.ManualExpires = p.manualExpiry
	if r.Checked > 0 && r.Checked <= now && now-r.Checked <= 2*86400 && r.Expires > 0 {
		r.AutomaticExpires = r.Expires
		r.Source = "rdap"
	} else {
		r.Expires = 0
	}
	if p.manualExpiry > 0 {
		r.Conflict = r.AutomaticExpires > 0 && r.AutomaticExpires/86400 != p.manualExpiry/86400
		if r.AutomaticExpires == 0 || p.manualExpiry/86400 < r.AutomaticExpires/86400 {
			r.Expires = p.manualExpiry
			r.Source = "manual"
		}
	}
	r.describe(now, p.Domain)
	if r.Source == "manual" {
		r.Text += "（手填）"
	}
}

func (r *registration) describe(now int64, days int) {
	r.State = "unknown"
	r.Text = "注册到期时间未知"
	if r.Source != "manual" && (r.Checked <= 0 || r.Checked > now || now-r.Checked > 2*86400) {
		r.Text = "注册查询时间无效或已过期"
		return
	}
	if r.Expires <= 0 {
		return
	}
	left := (r.Expires - now) / 86400
	r.State = "ok"
	r.Text = fmt.Sprintf("域名剩余 %d 天", left)
	if left < int64(days) {
		r.State = "bad"
	}
	if r.Expires <= now {
		r.Text = "域名已到期"
	} else if left == 0 {
		r.Text = "域名将在 24 小时内到期"
	}
}

const registrationQuery = `SELECT c.resource,coalesce(json_extract(CAST(n.node AS TEXT),'$.name'),r.domain,''),coalesce(r.checked,0),coalesce(r.expires,0)
 FROM checks c JOIN resources n ON n.space=c.space AND n.key=c.resource
 LEFT JOIN registrations r ON r.space=c.space AND r.resource=c.resource AND r.checked>=c.since
 WHERE c.space=? AND c.kind='dns'`

func (db *Store) evaluateDomains(tx *sql.Tx, space string, p policy, now int64) error {
	type entry struct {
		key string
		registration
	}
	var records []entry
	err := scanRows(tx, registrationQuery, func(row *sql.Rows) error {
		var v entry
		if e := row.Scan(&v.key, &v.Domain, &v.Checked, &v.Expires); e != nil {
			return e
		}
		records = append(records, v)
		return nil
	}, space)
	if err != nil {
		return err
	}
	for _, r := range records {
		pol, e := resolveResource(tx, space, r.key, p)
		if e != nil {
			return e
		}
		r.resolve(now, pol)
		if r.State != "unknown" {
			if e := db.incident(tx, space, r.key, "expiry", r.State == "bad", r.Domain+" · "+r.Text, now); e != nil {
				return e
			}
		}
	}
	return nil
}
func readRegistrations(tx *sql.Tx, space string, index map[string]*resource, now int64) error {
	// Load overrides before opening the result set. A PostgreSQL transaction
	// cannot start a second query while it is consuming registration rows.
	policies, e := loadLevels(tx, space)
	if e != nil {
		return e
	}
	e = scanRows(tx, registrationQuery, func(row *sql.Rows) error {
		var key string
		var r registration
		if e := row.Scan(&key, &r.Domain, &r.Checked, &r.Expires); e != nil {
			return e
		}
		n := index[key]
		pol := policies.resolve(key, n.Projects)
		if r.Checked == 0 && pol.manualExpiry == 0 && !providerDomain(r.Domain) {
			return nil
		}
		r.resolve(now, pol)
		n.Registration = &r
		return nil
	}, space)
	if e != nil {
		return e
	}
	// DNS evidence remains independent for comparisons with external probes.
	for _, n := range index {
		if n.DNS == nil || n.DNS.State != "ok" {
			continue
		}
		switch r := n.Registration; {
		case r == nil:
			n.Latest.State, n.Latest.Text = "unknown", "DNS 正常，等待注册到期查询"
		case r.State == "unknown":
			n.Latest.State, n.Latest.Text = "unknown", "DNS 正常，"+r.Text
		case r.State == "bad":
			n.Latest.State, n.Latest.Text = "bad", r.Text
		}
	}
	return nil
}

// A single worker shares the public IANA bootstrap between checks. No contact
// records, registrar payloads or subdomain labels are sent to the console.
func (db *Store) registerDomains(ctx context.Context) {
	now := db.now().Unix()
	var space, key, host string
	var since int64
	if db.QueryRow(`SELECT c.space,c.resource,json_extract(n.node,'$.name'),c.since FROM checks c JOIN resources n ON c.space=n.space AND c.resource=n.key LEFT JOIN registrations r ON c.space=r.space AND c.resource=r.resource WHERE c.kind='dns' AND (r.checked IS NULL OR r.checked<c.since OR r.checked<=?-CASE WHEN r.expires>0 THEN 86400 ELSE 3600 END) ORDER BY r.checked NULLS FIRST LIMIT 1`, now).Scan(&space, &key, &host, &since) != nil {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 18*time.Second)
	defer cancel()
	c := publicClient()
	name := registeredName(host)
	var meta publicDetails
	reg := registration{Domain: name, Checked: now}
	if name != "" {
		if db.rdapRefresh <= now {
			var data struct{ Services [][][]string }
			db.rdapRefresh = now + 600
			if rdapGet(ctx, c, "https://data.iana.org/rdap/dns.json", &data) == nil {
				db.registries = map[string]string{}
				for _, pair := range data.Services {
					if len(pair) == 2 && len(pair[1]) > 0 {
						for _, tld := range pair[0] {
							db.registries[tld] = pair[1][0]
						}
					}
				}
				db.rdapRefresh = now + 86400
			}
		}
		tld := name[strings.LastIndex(name, ".")+1:]
		base := db.registries[tld]
		if base == "" && tld == "com" {
			base = "https://rdap.verisign.com/com/v1/"
		}
		reg.Expires = lookupExpiry(ctx, c, base, name, &meta)
	}
	tx, e := db.Begin()
	if e != nil {
		return
	}
	defer tx.Rollback()
	var current int64
	if tx.QueryRow("SELECT since FROM checks WHERE space=? AND resource=? AND kind='dns'", space, key).Scan(&current) != nil || current != since {
		return
	}
	if _, e = tx.Exec("INSERT INTO registrations VALUES(?,?,?,?,?) ON CONFLICT(space,resource) DO UPDATE SET domain=excluded.domain,checked=excluded.checked,expires=excluded.expires", space, key, name, now, reg.Expires); e != nil {
		return
	}
	if reg.Expires > 0 || meta.Registered != 0 || meta.Registrar != "" {
		if err := updatePublic(tx, space, key, func(m *publicDetails) { m.Registrar = meta.Registrar; m.Registered = meta.Registered }); err != nil {
			return
		}
	}
	p, e := effective(tx, space, key)
	if e != nil {
		return
	}
	if reg.Domain == "" {
		reg.Domain = host
	}
	reg.resolve(now, p)
	if reg.State != "unknown" && db.incident(tx, space, key, "expiry", reg.State == "bad", reg.Domain+" · "+reg.Text, now) != nil {
		return
	}
	tx.Commit()
}

// Crossing several thresholds during maintenance produces one current reminder.
func expiryDue(expires, last, now int64) bool {
	if last == 0 {
		return true
	}
	for _, days := range []int64{7, 3, 1, 0} {
		at := expires - days*86400
		if last < at && at <= now {
			return true
		}
	}
	return false
}

func certificateReminder(tx *sql.Tx, space, key string, p policy, last, now int64) (string, error) {
	var since int64
	var name string
	err := tx.QueryRow(`SELECT c.since,json_extract(CAST(n.node AS TEXT),'$.name') FROM checks c JOIN resources n ON n.space=c.space AND n.key=c.resource WHERE c.space=? AND c.resource=? AND c.kind='tls'`, space, key).Scan(&since, &name)
	if err == sql.ErrNoRows {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	v, err := lastPoint(tx, space, key, since)
	if err != nil || v.TLSExpires <= 0 || v.At > now || now-v.At > 2*86400 || !expiryDue(v.TLSExpires, last, now) {
		return "", err
	}
	pol, err := resolveResource(tx, space, key, p)
	left := v.TLSExpires - now
	if err != nil || left >= int64(pol.TLS)*86400 {
		return "", err
	}
	return fmt.Sprintf("%s · 证书到期时间 %s UTC", name, time.Unix(v.TLSExpires, 0).UTC().Format("2006-01-02 15:04")), nil
}

func domainReminder(tx *sql.Tx, space, key string, p policy, last, now int64) (string, error) {
	var r registration
	var resource string
	err := tx.QueryRow(registrationQuery+" AND c.resource=?", space, key).Scan(&resource, &r.Domain, &r.Checked, &r.Expires)
	if err == sql.ErrNoRows {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	pol, err := resolveResource(tx, space, key, p)
	if err != nil {
		return "", err
	}
	r.resolve(now, pol)
	if p.DomainMilestones && !expiryDue(r.Expires, last, now) {
		return "", nil
	}
	if r.State != "bad" {
		return "", nil
	}
	return r.Domain + " · " + r.Text, nil
}
