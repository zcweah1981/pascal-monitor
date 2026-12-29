package hosting

import (
	"context"
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"
)

func TestDigitalOceanDNS(t *testing.T) {
	for _, s := range []string{"../api/token", "user@foo.com", "foo.com?bad", "localhost", "127.0.0.1"} {
		if (Access{"digitalocean", s, "fixture-only"}).Valid() {
			t.Fatal("unsafe scope")
		}
	}
	c := Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		if r.Method != "GET" || r.URL.Host != "api.digitalocean.com" || r.Header.Get("Authorization") != "Bearer fixture-only" {
			t.Fatal("request")
		}
		var body string
		switch r.URL.RequestURI() {
		case "/v2/domains/shop.example":
			body = `{"domain":{"name":"shop.example"}}`
		case "/v2/domains/shop.example/records?per_page=200":
			body = `{"domain_records":[{"name":"@","type":"A","data":"192.0.2.1"},{"name":"@","type":"AAAA"},
				{"name":"www","type":"CNAME"},{"name":"api","type":"A","data":"192.0.2.1"},
				{"name":"*","type":"A","data":"192.0.2.1"},{"name":"key","type":"TXT","data":"private"}]}`
		default:
			t.Fatal("unexpected endpoint")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	a := c.Open(context.Background(), Access{"digitalocean", "shop.example", "fixture-only"})
	list, e := a.List()
	if e != nil || len(list) != 1 {
		t.Fatal(e)
	}
	s, e := a.Snapshot(list[0])
	if e != nil || s.State != "DNS" || !slices.Equal(s.Domains, []string{"shop.example", "www.shop.example", "api.shop.example"}) {
		t.Fatal(e, s)
	}
}
