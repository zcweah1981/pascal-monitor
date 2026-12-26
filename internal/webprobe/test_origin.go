//go:build pascal_integration

package webprobe

import (
	"context"
	"net/http/httptest"
	"strings"
)

// MeasureTestOrigin exercises response handling against a test-owned TLS
// server. Production builds only expose the public-address probe.
func MeasureTestOrigin(ctx context.Context, origin *httptest.Server, path string, a Assertion) Result {
	q := Target{Kind: "http", Scheme: "https", Domain: strings.TrimPrefix(origin.URL, "https://")}
	return checkResponse(ctx, q, origin.Client(), path, a)
}
