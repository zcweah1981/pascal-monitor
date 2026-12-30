package intake

import (
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

func (db *Store) Handler() http.Handler {
	mux := http.NewServeMux()
	ready := func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		var version int64
		reader := db.DB
		if db.readyReader != nil {
			reader = db.readyReader
		}
		if err := reader.QueryRowContext(r.Context(), "SELECT generation FROM spaces LIMIT 1").Scan(&version); (err != nil && err != sql.ErrNoRows) || db.staleMonitor() {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		io.WriteString(w, `{"service":"Pascal Monitor","status":"ready"}`)
	}
	mux.HandleFunc("GET /ready", ready)
	consoleRoutes(db, mux, ready)
	for _, action := range []string{"pair", "heartbeat", "snapshots", "disconnect", "health", "health-history", "tasks", "probe-pair", "probe-pull", "probe-report", "receipt", "relay"} {
		mux.HandleFunc("POST /api/pascal/v1/"+action, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("Content-Type", "application/json")
			if r.URL.RawQuery != "" || len(r.Header.Values("Authorization")) != 1 {
				w.WriteHeader(401)
				return
			}
			token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
			if !ok || len(token) != 64 {
				w.WriteHeader(401)
				return
			}
			limit := int64(4 << 20)
			if action == "relay" || action == "receipt" || strings.HasPrefix(action, "probe-") {
				limit = 4096
			}
			r.Body = http.MaxBytesReader(w, r.Body, limit)
			result, err := db.handle(action, token, r.Body)
			switch {
			case errors.Is(err, sql.ErrNoRows):
				w.WriteHeader(401)
			case errors.Is(err, stale):
				w.WriteHeader(409)
			case errors.Is(err, invalid):
				w.WriteHeader(403)
			case errors.Is(err, badBody):
				w.WriteHeader(400)
			case err != nil:
				w.WriteHeader(503)
			default:
				json.NewEncoder(w).Encode(result)
			}
		})
	}
	return mux
}

var badBody = errors.New("invalid input")

func (db *Store) handle(action, token string, body io.Reader) (any, error) {
	switch action {
	case "relay":
		return db.relay(token, body)
	case "receipt":
		return db.receipt(token, body)
	case "probe-pair", "probe-pull", "probe-report":
		return db.probeExchange(action, token, body)
	case "health", "health-history", "tasks":
		return db.deviceExchange(action, token, body)
	case "pair":
		var request struct {
			Host string `json:"host"`
		}
		d := json.NewDecoder(body)
		d.DisallowUnknownFields()
		if d.Decode(&request) != nil || d.Decode(new(any)) != io.EOF || !discovery.ValidIdentifier(request.Host) {
			return nil, badBody
		}
		key, err := db.pair(request.Host, token)
		return map[string]string{"token": key}, err
	case "disconnect":
		// Only retire the credential presented here. A concurrent replacement
		// and an outstanding invitation belong to the administrator.
		tx, err := db.Begin()
		if err != nil {
			return nil, err
		}
		defer tx.Rollback()
		var space, host string
		err = tx.QueryRow("UPDATE devices SET credential=NULL WHERE credential=? RETURNING workspace,host", digest(token)).Scan(&space, &host)
		if errors.Is(err, sql.ErrNoRows) {
			return map[string]bool{"ok": true}, nil
		}
		if err != nil {
			return nil, err
		}
		if err = resetUnits(tx, space, host); err != nil {
			return nil, err
		}
		if err = audit(tx, db.now().Unix(), "Agent", space, "disconnect", host); err != nil {
			return nil, err
		}
		return map[string]bool{"ok": true}, tx.Commit()
	case "heartbeat":
		return db.heartbeat(token)
	default:
		var host string
		if err := db.QueryRow("SELECT host FROM devices WHERE credential=?", digest(token)).Scan(&host); err != nil {
			return nil, err
		}
		s, err := discovery.Decode(body)
		if err != nil || len(s.Services) > 1024 || len(s.Routes) > 1024 {
			return nil, badBody
		}
		if host != s.Host {
			return nil, invalid
		}
		bindings := len(s.Routes)
		for _, route := range s.Routes {
			bindings += len(route.Bindings)
		}
		if bindings > 4096 {
			return nil, badBody
		}
		rev, err := db.save(token, s)
		return map[string]int{"revision": rev}, err
	}
}
