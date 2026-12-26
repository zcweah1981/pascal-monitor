package agent

import (
	"regexp"
	"strconv"
	"strings"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

var upstreamAddress = regexp.MustCompile(`^(?:https?://)?([a-zA-Z0-9_.-]+)(?::([0-9]+))?$`)

func upstream(args []string, conditional bool) (discovery.Binding, error) {
	if len(args) > 0 && (strings.HasPrefix(args[0], "@") || strings.HasPrefix(args[0], "/")) {
		conditional = true
		args = args[1:]
	}
	if len(args) != 1 {
		return discovery.Binding{}, invalid
	}
	if strings.HasPrefix(args[0], "unix//") && len(args[0]) > len("unix//") {
		return discovery.Binding{Conditional: conditional, Unresolved: "unix"}, nil
	}
	parts := upstreamAddress.FindStringSubmatch(args[0])
	if parts == nil {
		return discovery.Binding{}, invalid
	}
	if parts[2] != "" {
		port, err := strconv.ParseUint(parts[2], 10, 16)
		if err != nil || port == 0 {
			return discovery.Binding{}, invalid
		}
	}
	b := discovery.Binding{Conditional: conditional}
	if strings.Contains(parts[1], ".") || parts[1] == "localhost" {
		b.Unresolved = "external"
	} else {
		b.Upstream = parts[1]
	}
	return b, nil
}

// Parse the supported Caddyfile subset in memory. Never evaluate imports,
// match expressions, authentication records, environment variables or TLS data.
// Only snippets containing non-routing settings may be referenced.
func caddySites(proxy string, data []byte) ([]discovery.Route, error) {
	return parseCaddy(proxy, data, false, nil)
}
func parseCaddy(proxy string, data []byte, redirects bool, unit func(string, string) string) ([]discovery.Route, error) {
	routes := []discovery.Route{}
	snippets := map[string]bool{}
	var site discovery.Route
	var snippet, plainHTTP bool
	depth := 0
	handleDepth := 0
	matched := false
	for _, line := range strings.Split(string(data), "\n") {
		line, _, _ = strings.Cut(line, "#")
		fields := strings.Fields(line)
		if len(fields) == 0 {
			continue
		}
		if fields[0] == "}" {
			if len(fields) != 1 || depth == 0 {
				return nil, invalid
			}
			if depth == handleDepth {
				handleDepth = 0
				matched = false
			}
			depth--
			if depth == 0 && !plainHTTP && len(site.Bindings) > 0 {
				routes = append(routes, site)
			}
			continue
		}
		opens := fields[len(fields)-1] == "{"
		if opens {
			fields = fields[:len(fields)-1]
		}
		if depth == 0 {
			if !opens || len(fields) > 1 {
				return nil, invalid
			}
			site = discovery.Route{Proxy: proxy}
			snippet, plainHTTP = false, false
			if len(fields) == 1 {
				key := fields[0]
				if strings.HasPrefix(key, "(") && strings.HasSuffix(key, ")") {
					key = key[1 : len(key)-1]
					if !discovery.ValidIdentifier(key) || snippets[key] {
						return nil, invalid
					}
					snippet = true
					snippets[key] = true
				} else {
					// An HTTP listener redirecting to the HTTPS site is not a second TLS route.
					plainHTTP = strings.HasPrefix(key, "http://") || strings.HasSuffix(key, ":80") || key == ":443"
					key = strings.TrimPrefix(strings.TrimPrefix(key, "http://"), "https://")
					if key == ":80" || key == ":443" {
						key = "catchall.invalid"
					}
					site.Domain = strings.ToLower(strings.TrimSuffix(key, ":80"))
					if !discovery.ValidDomain(site.Domain) {
						return nil, invalid
					}
				}
			}
			depth++
			continue
		}
		if len(fields) == 0 {
			return nil, invalid
		}
		op, args := fields[0], fields[1:]
		if snippet && depth == 1 && op != "tls" && op != "encode" {
			return nil, invalid
		}
		switch op {
		case "import":
			if depth != 1 || site.Domain == "" || len(args) != 1 || opens || !snippets[args[0]] {
				return nil, invalid
			}
		case "handle", "handle_path":
			if !opens || depth != 1 || len(args) > 1 {
				return nil, invalid
			}
			handleDepth = depth + 1
			matched = len(args) != 0 || op == "handle_path"
		case "reverse_proxy":
			if plainHTTP {
				return nil, invalid
			}
			if site.Domain == "" || (depth != 1 && depth != handleDepth) {
				return nil, invalid
			}
			b, err := upstream(args, matched)
			if err != nil {
				return nil, err
			}
			if b.Unresolved == "unix" && !b.Conditional && unit != nil {
				b.Unit = unit(proxy, strings.TrimPrefix(args[0], "unix/"))
			}
			site.Bindings = append(site.Bindings, b)
		case "redir":
			if site.Domain == "" || len(args) == 0 || (depth != 1 && depth != handleDepth) {
				return nil, invalid
			}
			conditional := matched || strings.HasPrefix(args[0], "@") || (len(args) > 1 && strings.HasPrefix(args[0], "/"))
			b := discovery.Binding{Conditional: conditional, Unresolved: "redirect"}
			if redirects && !conditional && strings.HasPrefix(args[0], "https://") {
				host, _, _ := strings.Cut(strings.TrimSuffix(strings.TrimPrefix(args[0], "https://"), "{uri}"), "/")
				host = strings.ToLower(host)
				if discovery.ValidDomain(host) && host != site.Domain {
					b.Redirect = host
				}
			}
			site.Bindings = append(site.Bindings, b)
		case "route", "invoke", "php_fastcgi":
			return nil, invalid
		}
		if opens {
			depth++
		}
	}
	if depth != 0 {
		return nil, invalid
	}
	return routes, nil
}
