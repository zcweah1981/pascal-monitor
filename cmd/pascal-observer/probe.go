package main

import (
	"context"
	"crypto/tls"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/business"
)

// Addresses and health paths only come from the private host configuration.
var healthPath = regexp.MustCompile("^/([a-zA-Z0-9_-]+/)*(health|healthz|ready|readyz|live|livez|readiness|liveness)/?$")

func (t target) probe(ctx context.Context) business.Sample {
	start := time.Now()
	failed := business.Sample{Failure: "connect"}
	var result business.Sample
	if t.Source == "health_tcp" {
		conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", t.Address)
		if err != nil {
			return failed
		}
		conn.Close()
	} else {
		u := url.URL{Scheme: "https", Host: t.Address, Path: t.Path}
		if t.Plaintext {
			u.Scheme = "http"
		}
		req, err := http.NewRequestWithContext(ctx, "GET", u.String(), nil)
		if err != nil {
			return failed
		}
		transport := http.Transport{DisableKeepAlives: true, DisableCompression: true, MaxResponseHeaderBytes: 16384, TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS12}}
		res, err := transport.RoundTrip(req)
		if err != nil {
			return failed
		}
		res.Body.Close()
		status := int64(res.StatusCode)
		result.Status = &status
	}
	ms := time.Since(start).Milliseconds()
	result.MS = &ms
	return result
}
