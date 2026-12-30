package webprobe

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Options are for local public checks only. Never forward them to remote reporters.
type Options struct {
	Record   string `json:"record,omitempty"`
	Expected string `json:"expected,omitempty"`
	Port     int    `json:"port,omitempty"`
	Method   string `json:"method,omitempty"`
}

func (o Options) Valid(kind string) bool {
	if o == (Options{}) {
		return true
	}
	switch kind {
	case "site":
		return o == (Options{Method: "HEAD"})
	case "certificate":
		return o.Port > 0 && o.Port <= 65535 && o == (Options{Port: o.Port})
	case "domain":
		if o.Method != "" || o.Port != 0 {
			return false
		}
		switch o.Record {
		case "A", "AAAA":
			ip, e := netip.ParseAddr(o.Expected)
			return o.Expected == "" || e == nil && ip.Zone() == "" && PublicIP(ip) && !ip.Is4In6() && ip.Is4() == (o.Record == "A")
		case "CNAME":
			return o.Expected == "" || (Target{"dns", "https", o.Expected}).Valid()
		}
	}
	return false
}

type Certificate struct {
	Issuer, Protocol, Fingerprint string
	Names                         []string
	More                          int `json:",omitempty"`
	From                          int64
}

func certificate(s *tls.ConnectionState) *Certificate {
	leaf := s.PeerCertificates[0]
	names := leaf.DNSNames[:min(16, len(leaf.DNSNames))]
	return &Certificate{Issuer: leaf.Issuer.CommonName, Protocol: tls.VersionName(s.Version), Fingerprint: fmt.Sprintf("%x", sha256.Sum256(leaf.Raw)), Names: names, More: len(leaf.DNSNames) - len(names), From: leaf.NotBefore.Unix()}
}

func dnsResult(o Options, ips []netip.Addr, alias string) Result {
	var values []string
	if o.Record == "CNAME" {
		if alias != "" {
			values = append(values, alias)
		}
	} else {
		for _, ip := range ips {
			if o.Record == "" || (o.Record == "A") == ip.Unmap().Is4() {
				values = append(values, ip.Unmap().String())
			}
		}
	}
	slices.Sort(values)
	values = slices.Compact(values)
	r := Result{Outcome: "dns-ok", Answers: values[:min(len(values), 16)], Extra: len(values) - min(len(values), 16)}
	if len(values) == 0 {
		r.Outcome = "absent"
	} else if o.Expected != "" && !slices.Contains(values, o.Expected) {
		r.Outcome = "mismatch"
	}
	return r
}

func tlsOnly(ctx context.Context, host string, ip netip.Addr, port int) Result {
	start := time.Now()
	d := tls.Dialer{Config: &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}}
	c, e := d.DialContext(ctx, "tcp", net.JoinHostPort(ip.String(), strconv.Itoa(port)))
	if e != nil {
		var cert *tls.CertificateVerificationError
		if errors.As(e, &cert) {
			return tlsFailure(cert)
		}
		if errors.Is(e, context.DeadlineExceeded) {
			return Result{Outcome: "timeout"}
		}
		return Result{Outcome: "connect"}
	}
	defer c.Close()
	s := c.(*tls.Conn).ConnectionState()
	ms := int(time.Since(start).Milliseconds())
	expiry := s.PeerCertificates[0].NotAfter
	days := int(time.Until(expiry).Hours() / 24)
	return Result{Outcome: "http", MS: &ms, Days: &days, TLSExpires: expiry.Unix(), Certificate: certificate(&s)}
}

func tlsFailure(cert *tls.CertificateVerificationError) Result {
	var mismatch x509.HostnameError
	var invalid x509.CertificateInvalidError
	switch {
	case errors.As(cert, &mismatch):
		return Result{Outcome: "tls", Reason: "证书与域名不匹配"}
	case errors.As(cert, &invalid) && invalid.Reason == x509.Expired:
		if invalid.Cert != nil && time.Now().Before(invalid.Cert.NotBefore) {
			return Result{Outcome: "tls", Reason: "证书尚未生效"}
		}
		return Result{Outcome: "tls", Reason: "证书已过期"}
	}
	return Result{Outcome: "tls"}
}

func lookupAlias(ctx context.Context, domain string) (string, error) {
	alias, err := net.DefaultResolver.LookupCNAME(ctx, domain+".")
	alias = strings.ToLower(strings.TrimSuffix(alias, "."))
	if alias == domain {
		alias = ""
	}
	return alias, err
}
