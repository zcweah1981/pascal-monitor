package intake

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"database/sql"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

//go:embed web
var assets embed.FS

const cookieName = "__Host-pascal"

type attempts struct {
	sync.Mutex
	start time.Time
	count map[string]int
	total int
}

func (a *attempts) allow(now time.Time, user string) bool {
	a.Lock()
	defer a.Unlock()
	if a.count == nil || now.Sub(a.start) >= time.Minute {
		a.count = map[string]int{}
		a.start = now
		a.total = 0
	}
	if a.total >= 60 || a.count[user] >= 8 {
		return false
	}
	a.total++
	a.count[user]++
	return true
}

func acceptsGzip(header http.Header) bool {
	for _, line := range header.Values("Accept-Encoding") {
		for item := range strings.SplitSeq(line, ",") {
			name, param, weighted := strings.Cut(item, ";")
			if !strings.EqualFold(strings.TrimSpace(name), "gzip") {
				continue
			}
			if !weighted {
				return true
			}
			key, value, _ := strings.Cut(strings.TrimSpace(param), "=")
			q, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
			return strings.EqualFold(key, "q") && err == nil && q > 0 && q <= 1
		}
	}
	return false
}

func consoleRoutes(db *Store, mux *http.ServeMux, ready http.HandlerFunc) {
	var limit attempts
	downloadRoutes(mux)
	versions := map[string]string{}
	for _, f := range []string{"app.js", "app.css"} {
		if raw, e := assets.ReadFile("web/" + f); e == nil {
			versions[f] = fmt.Sprintf("%x", sha256.Sum256(raw))
		}
	}
	for path, file := range map[string]string{"/{$}": "index.html", "/app.js": "app.js", "/app.css": "app.css"} {
		content, err := assets.ReadFile("web/" + file)
		var compressed []byte
		if file != "index.html" && err == nil {
			var buf bytes.Buffer
			z := gzip.NewWriter(&buf)
			if _, e := z.Write(content); e == nil && z.Close() == nil && buf.Len() < len(content) {
				compressed = buf.Bytes()
			}
		}
		tag := fmt.Sprintf(`W/"%x"`, sha256.Sum256(content))
		mux.HandleFunc("GET "+path, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("Referrer-Policy", "no-referrer")
			body := content
			if file == "index.html" {
				w.Header().Set("Vary", "Accept")
				if !strings.Contains(r.Header.Get("Accept"), "text/html") {
					ready(w, r)
					return
				}
				nonce := secret()
				w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'nonce-"+nonce+"'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
				page := strings.Replace(string(content), "__NONCE__", nonce, 1)
				if _, e := r.Cookie(cookieName); e == http.ErrNoCookie {
					page = strings.Replace(page, "<html ", "<html data-guest ", 1)
				}
				for f, v := range versions {
					page = strings.ReplaceAll(page, "/"+f, "/"+f+"?v="+v)
				}
				body = []byte(page)
			}
			if err != nil {
				w.WriteHeader(503)
				return
			}
			if file != "index.html" {
				// The non-cacheable page pins each public bundle by its content digest.
				if v := versions[file]; v != "" && r.URL.RawQuery == "v="+v {
					w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
				} else {
					w.Header().Set("Cache-Control", "private, no-cache")
				}
				w.Header().Set("ETag", tag)
				w.Header().Set("Vary", "Accept-Encoding")
				if r.Header.Get("If-None-Match") == tag {
					w.WriteHeader(http.StatusNotModified)
					return
				}
			}
			if compressed != nil {
				if acceptsGzip(r.Header) {
					w.Header().Set("Content-Encoding", "gzip")
					body = compressed
				}
			}
			w.Header().Set("Content-Type", map[string]string{"index.html": "text/html; charset=utf-8", "app.js": "text/javascript; charset=utf-8", "app.css": "text/css; charset=utf-8"}[file])
			w.Write(body)
		})
	}
	mux.HandleFunc("POST /api/console/v1/{action}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", "application/json")
		origin := r.Header.Get("Origin")
		if r.URL.RawQuery != "" || r.Header.Get("Content-Type") != "application/json" || r.Header.Get("X-Pascal") != "console" ||
			(origin != "" && origin != "https://"+r.Host) || r.Header.Get("Sec-Fetch-Site") == "cross-site" {
			w.WriteHeader(403)
			return
		}
		var in input
		limitBytes := int64(4096)
		if r.PathValue("action") == "preview" || r.PathValue("action") == "desk-save" || r.PathValue("action") == "desk-preview" || r.PathValue("action") == "desk-review" || r.PathValue("action") == "desk-seen" {
			limitBytes = 4 << 20
		} else if r.PathValue("action") == "web-preview" {
			limitBytes = 32 << 10
		} else if r.PathValue("action") == "probe-invite" {
			limitBytes = 16 << 10
		}
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, limitBytes))
		dec.DisallowUnknownFields()
		if dec.Decode(&in) != nil || dec.Decode(new(any)) != io.EOF {
			w.WriteHeader(400)
			return
		}
		session := ""
		if cookie, e := r.Cookie(cookieName); e == nil {
			session = cookie.Value
		}
		setCookie := func(value string, seconds int) {
			http.SetCookie(w, &http.Cookie{Name: cookieName, Value: value, Path: "/", HttpOnly: true, Secure: true, SameSite: http.SameSiteStrictMode, MaxAge: seconds})
		}
		op := r.PathValue("action")
		var err error
		var result overview
		switch op {
		case "login", "password":
			bucket := in.Name
			if op == "password" {
				if len(session) != 64 {
					w.WriteHeader(401)
					return
				}
				bucket = string(digest(session))
			}
			if !limit.allow(db.now(), bucket) {
				w.Header().Set("Retry-After", "60")
				w.WriteHeader(429)
				return
			}
			var token string
			token, err = db.authenticate(op, session, in)
			if err == nil {
				setCookie(token, int(sessionLife.Seconds()))
				if op == "login" {
					if o, e := db.manage("overview", token, input{}); e == nil {
						result = o
					}
				}
			}
		case "logout":
			_, err = db.Exec("DELETE FROM sessions WHERE id=?", digest(session))
			if err == nil {
				setCookie("", -1)
			}
		default:
			result, err = db.manage(op, session, in)
		}
		switch {
		case errors.Is(err, sql.ErrNoRows), errors.Is(err, unauth):
			w.WriteHeader(401)
		case errors.Is(err, invalid):
			w.WriteHeader(403)
		case errors.Is(err, badBody):
			w.WriteHeader(400)
		case errors.Is(err, conflict):
			w.WriteHeader(409)
		case err != nil:
			w.WriteHeader(503)
		default:
			json.NewEncoder(w).Encode(result)
		}
	})
}
