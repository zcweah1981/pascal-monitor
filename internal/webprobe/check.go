// Package webprobe contains the bounded checks used by both vantage points.
// It has no access to device discovery, host operations or the control database.
package webprobe

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

// Assertion is evaluated only by the console, never sent to external probes.
type Assertion struct {
	Status   int
	Contains string
}

func (a Assertion) redirect() bool {
	return a.Status == 301 || a.Status == 302 || a.Status == 307 || a.Status == 308
}
func (a Assertion) Valid() bool {
	if a.redirect() {
		if path, ok := strings.CutPrefix(a.Contains, "path:"); ok {
			return path != "" && len(a.Contains) <= 128 && ValidPath(path)
		}
		if a.Status == 302 {
			return false
		}
		first, next, chain := strings.Cut(a.Contains, " 307 ")
		if len(a.Contains) > 128 || first == "" || chain && (next == "" || !ValidPath(next)) {
			return false
		}
		if strings.HasPrefix(first, "/") {
			return ValidPath(first)
		}
		u, e := url.Parse(first)
		return e == nil && u.User == nil && first == "https://"+u.Host+u.EscapedPath() && u.Path == u.EscapedPath() && u.Path != "" && ValidPath(u.Path) && (Target{"http", "https", u.Host}).Valid()
	}
	return (a.Status == 0 || a.Status >= 200 && a.Status <= 599 && (a.Status < 300 || a.Status == 304 || a.Status >= 400)) && utf8.RuneCountInString(a.Contains) <= 128 && !strings.ContainsAny(a.Contains, "\x00\r\n") && (a.Contains == "" || strings.TrimSpace(a.Contains) != "")
}

type Target struct {
	Kind, Scheme, Domain string
}

func (q Target) Valid() bool {
	if !discovery.ValidDomain(q.Domain) || strings.Trim(q.Domain[strings.LastIndexByte(q.Domain, '.')+1:], "0123456789") == "" {
		return false
	}
	for _, suffix := range []string{".local", ".internal", ".localhost", ".onion", ".home.arpa"} {
		if strings.HasSuffix(q.Domain, suffix) {
			return false
		}
	}
	return q.Kind == "http" && (q.Scheme == "https" || q.Scheme == "http") || (q.Kind == "tls" || q.Kind == "dns") && q.Scheme == "https"
}

// A reporter cannot supply a URL, an event text, a status verdict or a timestamp.
type Result struct {
	Answers        []string     `json:"-"`
	Extra          int          `json:"-"`
	Reason         string       `json:"-"`
	Certificate    *Certificate `json:"-"`
	Outcome        string
	Code           int
	MS, Days       *int
	GatewayRef     string `json:"-"`
	ResponseVia    string `json:"-"` // local hint only, never retain header values
	probeID        string
	calls          map[string]int
	redirectStatus int
	TLSExpires     int64 `json:"-"` // local TLS evidence only, never accepted from a reporter
}

// Match only caller-supplied public endpoints. A correlation digest is a
// service report, not authentication or permission to probe a destination.
func (r Result) HasCalls() bool { return len(r.calls) > 0 }

func (r Result) CallStatus(source, target string) int {
	if !r.HasCalls() {
		return 0
	}
	sum := sha256.Sum256([]byte(r.probeID + "\n" + source + "\n" + target))
	return r.calls[hex.EncodeToString(sum[:])]
}

func responseVia(h http.Header) string {
	via := ""
	for key, provider := range map[string]string{"X-Vercel-Id": "vercel", "X-Railway-Request-Id": "railway", "Cf-Ray": "cloudflare"} {
		if h.Get(key) == "" {
			continue
		}
		if via != "" {
			return ""
		}
		via = provider
	}
	return via
}

func (r Result) Valid(q Target) bool {
	if r.Outcome == "http" {
		if q.Kind == "dns" || r.Code < 100 || r.Code > 599 || r.MS == nil || *r.MS < 0 || *r.MS > 10000 {
			return false
		}
		if q.Scheme == "https" {
			return r.Days != nil && *r.Days >= 0 && *r.Days <= 365000
		}
		return r.Days == nil
	}
	if r.Code != 0 || r.MS != nil || r.Days != nil {
		return false
	}
	return r.Outcome == "timeout" && q.Kind != "dns" || r.Outcome == "tls" && q.Kind != "dns" && q.Scheme == "https" || r.Outcome == "dns" || r.Outcome == "blocked" || r.Outcome == "dns-ok" && q.Kind == "dns" || r.Outcome == "connect" && q.Kind != "dns"
}

func (r Result) Describe(q Target) (string, string) {
	switch r.Outcome {
	case "dns":
		return "bad", "DNS 解析失败"
	case "absent":
		return "bad", "未找到指定类型的 DNS 记录"
	case "mismatch":
		return "bad", "DNS 解析结果与预期不符"
	case "dns-ok":
		return "ok", "DNS 正常"
	case "blocked":
		if r.redirectStatus != 0 {
			return "unknown", fmt.Sprintf("HTTP %d · 未跟随跳转，请核对最终网址或设置跳转断言", r.redirectStatus)
		}
		return "unknown", "已阻止非公网地址或跳转"
	case "connect":
		return "bad", "连接失败"
	case "tls":
		if r.Reason != "" {
			return "bad", r.Reason
		}
		return "bad", "TLS 证书校验失败"
	case "timeout":
		return "bad", "请求超时"
	case "read":
		return "bad", fmt.Sprintf("HTTP %d · 读取响应失败", r.Code)
	case "content":
		return "bad", fmt.Sprintf("HTTP %d · 内容断言失败", r.Code)
	case "status":
		return "bad", fmt.Sprintf("HTTP %d · 状态码不符", r.Code)
	case "location":
		return "bad", fmt.Sprintf("HTTP %d · 跳转目标或状态码不符", r.Code)
	case "final":
		return "bad", fmt.Sprintf("HTTP %d · 目标未返回 2xx", r.Code)
	case "entry":
		return "ok", fmt.Sprintf("HTTP %d · 同站跳转符合预期 · %d ms", r.Code, *r.MS)
	case "redirect":
		return "ok", fmt.Sprintf("HTTP %d · 目标返回 2xx · %d ms", r.Code, *r.MS)
	case "matched":
		return "ok", fmt.Sprintf("HTTP %d · 断言通过 · %d ms", r.Code, *r.MS)
	case "http":
		if q.Kind == "tls" && r.Days != nil {
			return "ok", fmt.Sprintf("剩余 %d 天", *r.Days)
		}
		if r.MS != nil {
			state := "bad"
			if r.Code >= 200 && r.Code < 400 {
				state = "ok"
			}
			return state, fmt.Sprintf("%d · %d ms", r.Code, *r.MS)
		}
	}
	return "unknown", "目标不受支持"
}

var reserved = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("100.64.0.0/10"), netip.MustParsePrefix("192.0.0.0/24"), netip.MustParsePrefix("192.0.2.0/24"), netip.MustParsePrefix("192.88.99.0/24"), netip.MustParsePrefix("198.18.0.0/15"), netip.MustParsePrefix("198.51.100.0/24"), netip.MustParsePrefix("203.0.113.0/24"), netip.MustParsePrefix("240.0.0.0/4"), netip.MustParsePrefix("2001::/23"), netip.MustParsePrefix("2001:db8::/32"), netip.MustParsePrefix("2002::/16"), netip.MustParsePrefix("3fff::/20"),
}

func PublicIP(ip netip.Addr) bool {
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

func Measure(ctx context.Context, q Target) Result {
	return MeasurePath(ctx, q, "/")
}

func MeasurePath(ctx context.Context, q Target, path string) Result {
	return MeasureWith(ctx, q, path, Assertion{})
}
func MeasureWith(ctx context.Context, q Target, path string, a Assertion) Result {
	return MeasureOptions(ctx, q, path, a, Options{})
}
func MeasureOptions(ctx context.Context, q Target, path string, a Assertion, o Options) Result {
	if !o.Valid(map[string]string{"http": "site", "dns": "domain", "tls": "certificate"}[q.Kind]) || !q.Valid() || !strings.HasPrefix(path, "/") || strings.HasPrefix(path, "//") || strings.ContainsAny(path, "?#\\") {
		return Result{Outcome: "unsupported"}
	}
	ctx, cancel := context.WithTimeout(ctx, 9*time.Second)
	defer cancel()
	ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", q.Domain+".")
	if err != nil || len(ips) == 0 {
		return Result{Outcome: "dns"}
	}
	ip := ips[0].Unmap()
	for _, a := range ips {
		if !PublicIP(a) {
			return Result{Outcome: "blocked"}
		}
		if a.Unmap().Is4() {
			ip = a.Unmap()
		}
	}
	if q.Kind == "dns" {
		alias := ""
		if o.Record == "CNAME" {
			alias, err = lookupAlias(ctx, q.Domain)
			if err != nil {
				return Result{Outcome: "dns"}
			}
		}
		return dnsResult(o, ips, alias)
	}
	if q.Kind == "tls" && o.Port != 0 {
		return tlsOnly(ctx, q.Domain, ip, o.Port)
	}
	// Pin the checked address. No proxy, redirects, custom ports or second lookup.
	tr := &http.Transport{DisableKeepAlives: true, DisableCompression: true, MaxResponseHeaderBytes: 32 << 10, TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS12, ServerName: q.Domain},
		DialContext: func(c context.Context, network, address string) (net.Conn, error) {
			_, port, e := net.SplitHostPort(address)
			if e != nil {
				return nil, e
			}
			return (&net.Dialer{}).DialContext(c, "tcp", net.JoinHostPort(ip.String(), port))
		}}
	client := &http.Client{Transport: tr, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return checkMethod(ctx, q, client, path, a, o.Method)
}
func webCheck(ctx context.Context, q Target, client *http.Client, path string) Result {
	return checkResponse(ctx, q, client, path, Assertion{})
}
func checkResponse(ctx context.Context, q Target, client *http.Client, path string, a Assertion) Result {
	return checkMethod(ctx, q, client, path, a, "GET")
}
func checkMethod(ctx context.Context, q Target, client *http.Client, path string, a Assertion, method string) Result {
	p := Result{Outcome: "connect"}
	req, e := http.NewRequestWithContext(ctx, method, q.Scheme+"://"+q.Domain+path, nil)
	if e != nil {
		return p
	}
	req.Header.Set("User-Agent", "PascalMonitor/1")
	// A plain site root checks the page. Explicit API assertions retain
	// their original content negotiation, as does the readiness endpoint.
	if q.Kind == "http" && (path == "/" || path == "") && req.Method == "GET" && a == (Assertion{}) {
		req.Header.Set("Accept", "text/html, */*;q=0.8")
	}
	if q.Kind == "http" && q.Scheme == "https" && !a.redirect() {
		var id [16]byte
		rand.Read(id[:])
		p.probeID = hex.EncodeToString(id[:])
		req.Header.Set("Pascal-Probe", p.probeID)
	}
	start := time.Now()
	resp, e := client.Do(req)
	if e != nil {
		var cert *tls.CertificateVerificationError
		if errors.As(e, &cert) {
			p = tlsFailure(cert)
		} else if errors.Is(e, context.DeadlineExceeded) {
			p.Outcome = "timeout"
		}
		return p
	}
	defer resp.Body.Close()
	ms := int(time.Since(start).Milliseconds())
	p.MS = &ms
	if resp.TLS != nil && len(resp.TLS.PeerCertificates) > 0 {
		expiry := resp.TLS.PeerCertificates[0].NotAfter
		days := int(time.Until(expiry).Hours() / 24)
		p.Days = &days
		p.TLSExpires = expiry.Unix()
		if q.Kind == "tls" {
			p.Certificate = certificate(resp.TLS)
		}
	}
	if q.Kind == "http" && q.Scheme == "https" && resp.TLS != nil {
		p.ResponseVia = responseVia(resp.Header)
		// A gateway hint is not proof of an application call.
		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			h := resp.Header
			ref := h.Get("Sb-Project-Ref")
			if len(ref) == 20 && strings.Trim(ref, "abcdefghijklmnopqrstuvwxyz") == "" && len(h.Values("Sb-Project-Ref")) == 1 &&
				len(h.Values("Sb-Request-Id")) == 1 && h.Get("Sb-Request-Id") != "" && h.Get("Sb-Gateway-Version") != "" {
				// Supabase forwards its Cloudflare ray through Vercel rewrites.
				// Require the Vercel cache marker as independent corroboration.
				if h.Get("Cf-Ray") != "" && h.Get("X-Vercel-Id") != "" && h.Get("X-Vercel-Cache") != "" && h.Get("X-Railway-Request-Id") == "" {
					p.ResponseVia = "vercel"
				}
				if p.ResponseVia != "" {
					p.GatewayRef = ref
				}
			}
		}
		if p.probeID != "" && resp.Header.Get("Pascal-Call") != "" {
			values := strings.Split(strings.Join(resp.Header.Values("Pascal-Call"), ","), ",")
			if len(values) <= 8 {
				p.calls = make(map[string]int)
				for _, v := range values {
					key, code, _ := strings.Cut(strings.TrimSpace(v), " ")
					status, err := strconv.Atoi(code)
					if err != nil || len(key) != 64 || len(code) != 3 || status < 200 || status > 599 {
						continue
					}
					if _, dup := p.calls[key]; dup {
						status = 0
					}
					p.calls[key] = status
				}
			}
		}
	}
	if q.Kind == "http" && a.redirect() {
		p.Code, p.Outcome = resp.StatusCode, "location"
		locations := resp.Header.Values("Location")
		// Protected entries can verify an exact relative path without following
		// redirects or retaining query parameters.
		if expected, ok := strings.CutPrefix(a.Contains, "path:"); ok {
			if q.Scheme == "https" && a.Valid() && len(locations) == 1 && p.Code == a.Status {
				actual, _, _ := strings.Cut(locations[0], "?")
				if actual == expected {
					p.Outcome = "entry"
				}
			}
			return p
		}
		first, next, chain := strings.Cut(a.Contains, " 307 ")
		if !a.Valid() || p.Code != a.Status || len(locations) != 1 || locations[0] != first {
			return p
		}
		// Only probe the configured destination, with a fresh public DNS check in the same deadline.
		u, _ := url.Parse(first)
		if u.Host == "" {
			if q.Scheme != "https" {
				return p
			}
			u.Host = q.Domain
		}
		var rule Assertion
		if chain {
			rule = Assertion{Status: 307, Contains: next}
		}
		final := MeasureWith(ctx, Target{"http", "https", u.Host}, u.Path, rule)
		ms = int(time.Since(start).Milliseconds())
		p.Outcome = "final"
		if final.Outcome == "redirect" || final.Outcome == "http" && final.Code >= 200 && final.Code < 300 {
			p.Outcome = "redirect"
		}
		return p
	}
	if q.Kind == "http" && resp.StatusCode >= 300 && resp.StatusCode < 400 && resp.StatusCode != 304 {
		return Result{Outcome: "blocked", redirectStatus: resp.StatusCode, ResponseVia: p.ResponseVia}
	}
	p.Code = resp.StatusCode
	p.Outcome = "http"
	if q.Kind == "http" && a != (Assertion{}) {
		p.Outcome = "matched"
		if a.Status != 0 && p.Code != a.Status || a.Status == 0 && (p.Code < 200 || p.Code >= 400) {
			p.Outcome = "status"
		} else if a.Contains != "" {
			body, err := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
			ms = int(time.Since(start).Milliseconds())
			switch {
			case errors.Is(err, context.DeadlineExceeded):
				p.Outcome = "timeout"
			case err != nil:
				p.Outcome = "read"
			case !bytes.Contains(body, []byte(a.Contains)):
				p.Outcome = "content"
			}
		}
	}
	return p
}
