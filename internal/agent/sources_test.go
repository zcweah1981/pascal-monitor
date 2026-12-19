package agent

import (
	"errors"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestSample(t *testing.T) {
	reads := 0
	read := func(path string) ([]byte, error) {
		switch path {
		case "/proc/stat":
			reads++
			if reads == 1 {
				return []byte("cpu 1 1 1 1 1 1 1 1"), nil
			}
			return []byte("cpu 2 1 1 4 1 1 1 1"), nil
		case "/proc/uptime":
			return []byte("12.30 48.00"), nil
		case "/proc/meminfo":
			return []byte("MemTotal: 20 kB\nMemAvailable: 0 kB"), nil
		default:
			t.Fatalf("unexpected path %s", path)
			return nil, nil
		}
	}
	m, issues := sample(read, func() (Capacity, error) { return Capacity{100, 70}, nil }, func(time.Duration) {})
	if len(issues) != 0 || *m.CPUPercent != 25 || *m.UptimeSeconds != 12 || m.Memory.AvailableBytes != 0 || m.Root.AvailableBytes != 70 {
		t.Fatal(m, issues)
	}
	m, issues = sample(func(string) ([]byte, error) { return nil, os.ErrPermission }, func() (Capacity, error) { return Capacity{}, os.ErrPermission }, nil)
	if len(issues) != 4 || m != (Metrics{}) {
		t.Fatal("reported missing values as zero")
	}
}

func TestSocket(t *testing.T) {
	dir := t.TempDir()
	socket := filepath.Join(dir, "list.sock")
	l, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	calls := make(chan string, 8)
	server := http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls <- r.Method + " " + r.RequestURI
		switch len(calls) {
		case 1:
			w.Write([]byte("[]"))
		case 2:
			w.WriteHeader(403)
		case 3:
			http.Redirect(w, r, "/other", 302)
		}
	})}
	go server.Serve(l)
	defer server.Close()
	for _, tc := range []error{nil, os.ErrPermission, invalid} {
		body, err := containerList(socket)
		if !errors.Is(err, tc) || (err == nil && string(body) != "[]") {
			t.Fatal(err)
		}
	}
	if len(calls) != 3 {
		t.Fatal("unexpected retry or redirect")
	}
	for range 3 {
		if <-calls != "GET /containers/json?all=1" {
			t.Fatal("unexpected API")
		}
	}
}

func TestFailClosed(t *testing.T) {
	if _, err := bounded(strings.NewReader("abcd"), 3); err == nil {
		t.Fatal("accepted oversized input")
	}
	if _, err := proxyFile(t.TempDir()); err == nil {
		t.Fatal("accepted directory")
	}
	cfg := Config{Host: "lab", Socket: "docker", Format: "caddy", File: "test", Proxy: "edge", Network: "webnet"}
	for _, bad := range []string{"null", "[{}]", "not json", strings.Replace(containers, "b2", "a1", 1), strings.Replace(containers, "running", "unrecognized", 1)} {
		s, issues := discover(cfg, func(string) ([]byte, error) { return []byte(bad), nil }, func(string) ([]byte, error) {
			return []byte("one.example { reverse_proxy web:80 }\none.example { reverse_proxy other:80 }"), nil
		})
		if len(issues) != 2 || s.Docker != "unchecked" || s.Proxy != "unchecked" || len(s.Services)+len(s.Routes) != 0 {
			t.Fatal(s, issues)
		}
	}
}
