package webprobe

import (
	"crypto/tls"
	"crypto/x509"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
	"time"
)

func TestPublicDNSRules(t *testing.T) {
	ips := []netip.Addr{netip.MustParseAddr("8.8.8.8"), netip.MustParseAddr("2606:4700:4700::1111"), netip.MustParseAddr("1.1.1.1")}
	for _, c := range []struct{ record, want, alias, outcome string }{
		{"", "", "", "dns-ok"}, {"A", "8.8.8.8", "", "dns-ok"}, {"AAAA", ips[1].String(), "", "dns-ok"}, {"CNAME", "edge.example", "edge.example", "dns-ok"},
		{"CNAME", "", "", "absent"}, {"A", "9.9.9.9", "", "mismatch"}, {"CNAME", "b.example", "a.example", "mismatch"},
	} {
		o := Options{Record: c.record, Expected: c.want}
		if !o.Valid("domain") || dnsResult(o, ips, c.alias).Outcome != c.outcome {
			t.Fatal(c)
		}
	}
	if dnsResult(Options{Record: "AAAA"}, ips[:1], "").Outcome != "absent" {
		t.Fatal("A treated as AAAA")
	}
	for _, bad := range []Options{{Record: "A", Expected: "127.0.0.1"}, {Record: "AAAA", Expected: "1.1.1.1"}, {Record: "CNAME", Expected: "localhost"}, {Port: 99999}, {Method: "POST"}} {
		if bad.Valid("domain") || bad.Valid("site") || bad.Valid("certificate") {
			t.Fatal(bad)
		}
	}
}

func TestPublicMethodAndCertificate(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "HEAD" {
			t.Error(r.Method)
		}
		w.WriteHeader(204)
	}))
	defer server.Close()
	q := Target{"http", "https", strings.TrimPrefix(server.URL, "https://")}
	for _, status := range []int{200, 204} {
		r := checkMethod(t.Context(), q, server.Client(), "/", Assertion{Status: status}, "HEAD")
		if (r.Outcome == "matched") != (status == 204) {
			t.Fatal(r)
		}
	}
	q.Kind = "tls"
	r := checkMethod(t.Context(), q, server.Client(), "/", Assertion{}, "HEAD")
	if r.Certificate == nil || r.Certificate.Protocol == "" || r.TLSExpires == 0 || len(r.Certificate.Names) == 0 {
		t.Fatal(r)
	}
	for _, c := range []struct {
		cause  error
		reason string
	}{
		{x509.HostnameError{}, "不匹配"}, {x509.CertificateInvalidError{Reason: x509.Expired, Cert: &x509.Certificate{NotBefore: time.Now().Add(time.Hour)}}, "尚未生效"}, {x509.CertificateInvalidError{Reason: x509.Expired}, "已过期"},
	} {
		state, msg := tlsFailure(&tls.CertificateVerificationError{Err: c.cause}).Describe(q)
		if state != "bad" || !strings.Contains(msg, c.reason) {
			t.Fatal(msg)
		}
	}
}
