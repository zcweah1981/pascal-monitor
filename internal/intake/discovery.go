package intake

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

// Only serve the two compiled Linux targets. No directory or private state is exposed.
func downloadRoutes(mux *http.ServeMux) {
	hashes := map[string]string{}
	for _, arch := range []string{"amd64", "arm64"} {
		name := "pascal-agent-linux-" + arch
		b, err := assets.ReadFile("web/" + name)
		if err != nil {
			continue
		}
		sum := sha256.Sum256(b)
		hashes[arch] = hex.EncodeToString(sum[:])
		mux.HandleFunc("GET /downloads/"+name, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/octet-stream")
			w.Header().Set("Content-Disposition", "attachment; filename="+name)
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("Cache-Control", "no-store")
			w.Write(b)
		})
	}
	mux.HandleFunc("GET /downloads/agents.json", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		json.NewEncoder(w).Encode(hashes)
	})
}

type scanView struct {
	Revision int64             `json:"revision"`
	Received int64             `json:"received"`
	Graph    discovery.Preview `json:"graph"`
	States   map[string]string `json:"states"`
}

// Read the graph calculated at ingestion, scoped by the same transaction as
// the membership check. Operational state is from that scan, not a live probe.
func loadScan(tx *sql.Tx, space, host string, revision int64) (*scanView, error) {
	var scan scanView
	var graph, snapshot []byte
	err := tx.QueryRow(`SELECT revision,received,topology,snapshot FROM scans
 WHERE workspace=? AND host=? AND (?=0 OR revision=?) ORDER BY revision DESC LIMIT 1`, space, host, revision, revision).Scan(&scan.Revision, &scan.Received, &graph, &snapshot)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, conflict
	}
	if err != nil {
		return nil, err
	}
	if err = json.Unmarshal(graph, &scan.Graph); err != nil {
		return nil, err
	}
	var payload struct{ Services []discovery.Service }
	if err = json.Unmarshal(snapshot, &payload); err != nil {
		return nil, err
	}
	scan.States = make(map[string]string, len(payload.Services))
	for _, s := range payload.Services {
		scan.States[s.Instance] = s.State
	}
	return &scan, nil
}
