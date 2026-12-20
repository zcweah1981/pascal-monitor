package intake

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

type probe struct {
	space, key, kind, scheme, domain string
	since                            int64
}

var reserved = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("100.64.0.0/10"), netip.MustParsePrefix("192.0.0.0/24"), netip.MustParsePrefix("192.0.2.0/24"), netip.MustParsePrefix("192.88.99.0/24"), netip.MustParsePrefix("198.18.0.0/15"), netip.MustParsePrefix("198.51.100.0/24"), netip.MustParsePrefix("203.0.113.0/24"), netip.MustParsePrefix("240.0.0.0/4"), netip.MustParsePrefix("2001::/23"), netip.MustParsePrefix("2001:db8::/32"), netip.MustParsePrefix("2002::/16"), netip.MustParsePrefix("3fff::/20"),
}

func publicIP(ip netip.Addr) bool {
	ip = ip.Unmap()
	if !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.Zone() != "" {
		return false
	}
	if ip.Is6() && ip.As16()[0]&0xe0 != 0x20 {
		return false
	}
	for _, r := range reserved {
		if r.Contains(ip) {
			return false
		}
	}
	return true
}

func measure(ctx context.Context, q probe) point {
	p := point{At: time.Now().Unix(), State: "bad", Text: "DNS 解析失败"}
	if !discovery.ValidDomain(q.domain) || net.ParseIP(q.domain) != nil || strings.HasSuffix(q.domain, ".local") || strings.HasSuffix(q.domain, ".internal") {
		p.Text = "目标不受支持"
		return p
	}
	ctx, cancel := context.WithTimeout(ctx, 9*time.Second)
	defer cancel()
	ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", q.domain+".")
	if err != nil || len(ips) == 0 {
		return p
	}
	ip := ips[0].Unmap()
	for _, a := range ips {
		if !publicIP(a) {
			p.Text = "已阻止非公网地址"
			return p
		}
		if a.Unmap().Is4() {
			ip = a.Unmap()
		}
	}
	if q.kind == "dns" {
		p.State = "ok"
		p.Text = "DNS 正常"
		return p
	}
	// Pin the checked address. No proxy, redirects, custom ports or second lookup.
	tr := &http.Transport{DisableKeepAlives: true, DisableCompression: true, MaxResponseHeaderBytes: 32 << 10, TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS12, ServerName: q.domain},
		DialContext: func(c context.Context, network, address string) (net.Conn, error) {
			_, port, e := net.SplitHostPort(address)
			if e != nil {
				return nil, e
			}
			return (&net.Dialer{}).DialContext(c, "tcp", net.JoinHostPort(ip.String(), port))
		}}
	client := &http.Client{Transport: tr, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return webCheck(ctx, q, client, p.At)
}
func webCheck(ctx context.Context, q probe, client *http.Client, at int64) point {
	p := point{At: at, State: "bad", Text: "连接或证书校验失败"}
	req, e := http.NewRequestWithContext(ctx, "GET", q.scheme+"://"+q.domain+"/", nil)
	if e != nil {
		return p
	}
	req.Header.Set("User-Agent", "PascalMonitor/1")
	start := time.Now()
	resp, e := client.Do(req)
	if e != nil {
		return p
	}
	defer resp.Body.Close()
	ms := int(time.Since(start).Milliseconds())
	p.MS = &ms
	p.Code = resp.StatusCode
	p.Text = fmt.Sprintf("%d · %d ms", p.Code, ms)
	if resp.TLS != nil && len(resp.TLS.PeerCertificates) > 0 {
		days := int(time.Until(resp.TLS.PeerCertificates[0].NotAfter).Hours() / 24)
		p.Days = &days

	}
	if q.kind == "tls" && p.Days != nil {
		p.Text = fmt.Sprintf("剩余 %d 天", *p.Days)
		p.State = "ok"
	} else if p.Code >= 200 && p.Code < 400 {
		p.State = "ok"
	}
	return p
}
func (db *Store) runProbes(ctx context.Context) error {
	now := db.now().Unix()
	rows, e := db.Query(`SELECT c.space,c.resource,c.kind,coalesce(p.scheme,'https'),r.node,c.since
 FROM checks c JOIN resources r ON r.space=c.space AND r.key=c.resource LEFT JOIN protocols p ON p.space=c.space AND p.resource=c.resource
 WHERE c.kind IN ('http','tls','dns') AND c.since<=? AND NOT EXISTS(SELECT 1 FROM samples s WHERE s.space=c.space AND s.resource=c.resource AND s.received>=c.since AND s.at>?-c.seconds)
 ORDER BY coalesce((SELECT max(at) FROM samples s WHERE s.space=c.space AND s.resource=c.resource),0) LIMIT 16`, now, now)
	if e != nil {
		return e
	}
	defer rows.Close()
	var jobs []probe
	for rows.Next() {
		var q probe
		var raw []byte
		var n discovery.Candidate
		if e = rows.Scan(&q.space, &q.key, &q.kind, &q.scheme, &raw, &q.since); e != nil {
			return e
		}
		if e = json.Unmarshal(raw, &n); e != nil {
			return e
		}
		q.domain = n.Name
		jobs = append(jobs, q)
	}
	if e = rows.Err(); e != nil {
		return e
	}
	var wg sync.WaitGroup
	defer wg.Wait()
	slots := make(chan struct{}, 4)
	for _, q := range jobs {
		if ctx.Err() != nil {
			break
		}
		slots <- struct{}{}
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer func() { <-slots }()
			p := measure(ctx, q)
			if ctx.Err() != nil {
				return
			}
			tx, e := db.Begin()
			if e != nil {
				return
			}
			defer tx.Rollback()
			var since int64
			if tx.QueryRow("SELECT since FROM checks WHERE space=? AND resource=? AND kind=?", q.space, q.key, q.kind).Scan(&since) != nil || since != q.since {
				return
			}
			if db.record(tx, q.space, q.key, p, db.now().Unix()) == nil {
				tx.Commit()
			}
		}()
	}
	return nil
}

// Only the serving process runs monitors. Bootstrap and other CLI calls never probe.
func (db *Store) StartMonitoring(dir string) (func(), error) {
	if err := db.loadKey(dir); err != nil {
		return nil, err
	}
	if err := db.loadChannels(dir); err != nil {
		return nil, err
	}
	if _, err := db.Exec("UPDATE deliveries SET status='uncertain' WHERE status='sending'"); err != nil {
		return nil, err
	}
	if e := db.checkOffline(db.now().Unix()); e != nil {
		return nil, e
	}
	db.checked.Store(db.now().Unix())
	ctx, cancel := context.WithCancel(context.Background())
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for ctx.Err() == nil {
			db.backupError.Store(db.daily(ctx) != nil)
			select {
			case <-ctx.Done():
				return
			case <-time.After(15 * time.Minute):
			}
		}
	}()
	for _, work := range []func(){
		func() {
			if db.checkOffline(db.now().Unix()) == nil {
				db.checked.Store(db.now().Unix())
			}
		},
		func() { db.runProbes(ctx) },
		func() { db.registerDomains(ctx) },
		func() { db.deliver(ctx) },
	} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for ctx.Err() == nil {
				work()
				select {
				case <-ctx.Done():
					return
				case <-time.After(5 * time.Second):
				}
			}
		}()
	}
	return func() { cancel(); wg.Wait() }, nil
}
