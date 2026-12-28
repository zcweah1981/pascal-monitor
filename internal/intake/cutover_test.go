package intake

import (
	"context"
	"encoding/json"
	"encoding/pem"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/operations"
	"github.com/zcweah1981/pascal-monitor/internal/uplink"
)

func TestCutoverReplay(t *testing.T) {
	db := fleetStore(t)
	token, s := scanDevice(t, db, "a", "lab")
	s.Version, s.Systemd, s.Units = 4, "ok", []string{"worker.service"}
	confirmScan(t, db, scanDraft(t, db, token, s, 0))
	key := "lab/systemd/worker.service"
	var mode atomic.Int32
	handler := db.Handler()
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch mode.Load() {
		case 0:
			w.WriteHeader(503)
		case 1:
			handler.ServeHTTP(httptest.NewRecorder(), r)
			w.WriteHeader(503)
		default:
			handler.ServeHTTP(w, r)
		}
	}))
	defer srv.Close()
	raw, _ := json.Marshal(uplink.Identity{Server: srv.URL, Host: "lab", Token: token, CA: pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: srv.Certificate().Raw})})
	c, err := uplink.FromCredential(raw)
	if err != nil {
		t.Fatal(err)
	}
	db.now = func() time.Time { return time.Unix(fleetNow+90, 0) }
	for i := 0; i < 3; i++ {
		mode.Store(int32(i))
		timeout := 350 * time.Millisecond
		if i == 2 {
			timeout = 4 * time.Second
		}
		ctx, cancel := context.WithTimeout(context.Background(), timeout)
		_, _, _, e := c.Health(ctx, operations.Health{Version: secret(), Arch: "amd64", At: fleetNow + 30*int64(i+1), Containers: map[string]agent.Reading{key: {State: "active"}}})
		cancel()
		if (e == nil) != (i == 2) {
			t.Fatal(i, e)
		}
		scanCount(t, db, []int{0, 1, 3}[i], "SELECT count(*) FROM samples WHERE resource='lab/systemd/worker.service' AND at IN (1900000030,1900000060,1900000090)")
	}
}
