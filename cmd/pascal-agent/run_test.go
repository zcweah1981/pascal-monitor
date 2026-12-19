package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

func TestCommand(t *testing.T) {
	for _, tc := range []struct {
		args []string
		code int
	}{
		{nil, 1}, {[]string{"-help"}, 0}, {[]string{"-host", "bad/secret"}, 1},
		{[]string{"-host", "lab", "-proxy", "edge"}, 1}, {[]string{"-host", "lab", "-docker-socket", "relative"}, 1},
		{[]string{"-unknown-secret"}, 1},
	} {
		var out, diag bytes.Buffer
		if run(tc.args, &out, &diag, nil) != tc.code || out.Len() > 0 || strings.Contains(diag.String(), "secret") {
			t.Fatal(diag.String())
		}
	}
	var out, diag bytes.Buffer
	sample := func() (agent.Metrics, []string) { return agent.Metrics{}, []string{"cpu"} }
	code := run([]string{"-host", "lab"}, &out, &diag, sample)
	var r report
	if code != 2 || json.Unmarshal(out.Bytes(), &r) != nil || len(r.Preview.Candidates) != 1 || r.Preview.Proxy != "unchecked" || diag.String() != "cpu\n" {
		t.Fatal(code, out.String(), diag.String())
	}
}

func TestSnapshot(t *testing.T) {
	file := filepath.Join(t.TempDir(), "secret-file")
	args := []string{"-host", "lab", "-snapshot", "-format", "nginx", "-config", file, "-proxy", "edge", "-network", "webnet"}
	for _, test := range []struct {
		data   string
		status string
		code   int
	}{
		{"", "unchecked", 2},
		{"# secret\n", "ok", 0},
		{"server { listen 443 ssl; server_name docs.example; location / { proxy_pass http://web:80; } }", "ok", 0},
		{"include secret;", "unchecked", 2},
	} {
		if test.data != "" {
			if err := os.WriteFile(file, []byte(test.data), 0600); err != nil {
				t.Fatal(err)
			}
		}
		var out, diag bytes.Buffer
		code := run(args, &out, &diag, nil)
		if code != test.code || strings.Contains(diag.String()+out.String(), "secret") {
			t.Fatal(code, diag.String())
		}
		s, err := discovery.Decode(&out)
		if err != nil || s.Proxy != test.status {
			t.Fatal(s, err)
		}
	}
}
