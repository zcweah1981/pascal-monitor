package agent

import (
	"os"
	"regexp"
	"strconv"
	"strings"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

func proxyFile(path string) ([]byte, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, invalid
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	opened, err := f.Stat()
	if err != nil || !os.SameFile(info, opened) {
		return nil, invalid
	}
	return bounded(f, 1<<20)
}

// Only recognize complete, literal HTTPS root blocks. Never load includes,
// expand placeholders, query a proxy admin API, or read referenced TLS files.
var caddyBlock = regexp.MustCompile(`^\s*(?:https://)?([A-Za-z0-9.-]+)\s*\{\s*(?:reverse_proxy)\s+(?:https?://)?([A-Za-z0-9_-]+):([0-9]+)\s*\}`)

// Only allow literal transport settings that leave the single upstream unchanged.
const nginxForwarding = `(?:(?:proxy_http_version\s+1\.[01]|proxy_set_header\s+(?:Host\s+\$host|X-Real-IP\s+\$remote_addr|X-Forwarded-For\s+\$proxy_add_x_forwarded_for|X-Forwarded-Proto\s+\$scheme))\s*;\s*)*`

var nginxBlock = regexp.MustCompile(`^\s*server\s*\{\s*listen\s+443\s+ssl\s*;\s*server_name\s+([A-Za-z0-9.-]+)\s*;\s*(ssl_certificate\s+/[A-Za-z0-9_./-]+\s*;\s*ssl_certificate_key\s+/[A-Za-z0-9_./-]+\s*;\s*)?location\s+/\s*\{\s*` + nginxForwarding + `proxy_pass\s+https?://([A-Za-z0-9_-]+):([0-9]+)/?\s*;\s*` + nginxForwarding + `\}\s*\}`)
var comment = regexp.MustCompile(`(?m)#[^\n]*`)

func parseRoutes(cfg Config, data []byte) ([]discovery.Route, error) {
	if cfg.Format == "caddy" && cfg.Network == "" {
		return caddySites(cfg.Proxy, data)
	}
	pattern := caddyBlock
	if cfg.Format == "nginx" {
		pattern = nginxBlock
	} else if cfg.Format != "caddy" {
		return nil, invalid
	}
	rest := strings.TrimSpace(comment.ReplaceAllString(string(data), ""))
	rows := []discovery.Route{}
	for rest != "" {
		match := pattern.FindStringSubmatch(rest)
		if match == nil {
			return nil, invalid
		}
		port, err := strconv.ParseUint(match[len(match)-1], 10, 16)
		if err != nil || port == 0 {
			return nil, invalid
		}
		rows = append(rows, discovery.Route{Domain: strings.ToLower(match[1]), Proxy: cfg.Proxy, Upstream: match[len(match)-2], Network: cfg.Network, Certificate: cfg.Format == "nginx" && match[2] != ""})
		rest = strings.TrimSpace(rest[len(match[0]):])
	}
	return rows, nil
}
