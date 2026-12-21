package intake

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/discovery"
	"github.com/zcweah1981/pascal-monitor/internal/operations"
)

// Run the same real transport and SQLite contract at a larger scale on
// demand. The clients generate isolated inputs, never read the host Docker API.
func TestFleetScale(t *testing.T) {
	sizes := []int{4}
	if os.Getenv("PASCAL_FLEET_SCALE") == "1" {
		sizes = []int{20, 50, 100}
	}
	for _, n := range sizes {
		t.Run(fmt.Sprintf("%d-hosts", n), func(t *testing.T) { runScale(t, n) })
	}
}

func runScale(t *testing.T, n int) {
	const services = 10
	db := fleetStore(t)
	srv := httptest.NewTLSServer(db.Handler())
	defer srv.Close()
	client := srv.Client()
	client.Timeout = 15 * time.Second
	post := func(op, token string, in, out any) error {
		raw, e := json.Marshal(in)
		if e != nil {
			return e
		}
		path := "/api/console/v1/"
		if token != "" {
			path = "/api/pascal/v1/"
		}
		r, e := http.NewRequest("POST", srv.URL+path+op, bytes.NewReader(raw))
		if e != nil {
			return e
		}
		r.Header.Set("Content-Type", "application/json")
		if token == "" {
			r.AddCookie(&http.Cookie{Name: cookieName, Value: "admin"})
			r.Header.Set("X-Pascal", "console")
		} else {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		response, e := client.Do(r)
		if e != nil {
			return e
		}
		defer response.Body.Close()
		if response.StatusCode != 200 {
			return fmt.Errorf("%s status %d", op, response.StatusCode)
		}
		return json.NewDecoder(response.Body).Decode(out)
	}
	batch := func(op string, fn func(int) error) {
		t.Helper()
		start := make(chan struct{})
		results := make(chan error, n)
		times := make([]time.Duration, n)
		for i := range n {
			go func() {
				<-start
				before := time.Now()
				e := fn(i)
				times[i] = time.Since(before)
				results <- e
			}()
		}
		close(start)
		for range n {
			if e := <-results; e != nil {
				t.Error(op, e)
			}
		}
		if t.Failed() {
			t.FailNow()
		}
		slices.Sort(times)
		t.Logf("%s n=%d p95=%s max=%s", op, n, times[(n*95-1)/100].Round(time.Millisecond), times[n-1].Round(time.Millisecond))
	}
	var pairs []hostPair
	for i := 0; i < n; i += 20 {
		request := input{Space: "a"}
		for j := i; j < min(i+20, n); j++ {
			request.Hosts = append(request.Hosts, fmt.Sprintf("host-%03d", j))
		}
		var o overview
		if e := post("pair-hosts", "", request, &o); e != nil || len(o.Pairs) != len(request.Hosts) {
			t.Fatal("pair batch", e)
		}
		pairs = append(pairs, o.Pairs...)
	}
	tokens := make([]string, n)
	plans := make([]input, n)
	snaps := make([]discovery.Snapshot, n)
	batch("setup", func(i int) error {
		pair := pairs[i]
		var auth struct{ Token string }
		if e := post("pair", pair.Code, map[string]string{"host": pair.Host}, &auth); e != nil {
			return e
		}
		tokens[i] = auth.Token
		var ack map[string]bool
		if e := post("heartbeat", auth.Token, struct{}{}, &ack); e != nil {
			return e
		}
		s := discovery.Snapshot{Host: pair.Host, Version: 2, Docker: "ok", Proxy: "unchecked", CollectedAt: db.now()}
		for j := range services {
			s.Services = append(s.Services, discovery.Service{Instance: fmt.Sprintf("%064x", i*services+j), State: "running", Project: "store", Service: "app", Slot: j + 1, Name: fmt.Sprintf("app-%02d", j)})
		}
		snaps[i] = s
		var result struct{ Revision int64 }
		if e := post("snapshots", auth.Token, s, &result); e != nil {
			return e
		}
		graph, e := discovery.Classify(s)
		if e != nil {
			return e
		}
		in := input{Space: "a", Host: s.Host, Revision: result.Revision}
		for _, node := range graph.Candidates {
			in.Choices = append(in.Choices, choice{Key: node.Key, Mode: "monitor", Projects: []string{"store"}})
		}
		var out overview
		if e = post("preview", "", in, &out); e != nil {
			return e
		}
		plans[i] = input{Space: "a", Host: s.Host, Revision: result.Revision, PreviewID: out.Plan.ID}
		return nil
	})
	commit := func(i int) error {
		var out overview
		if e := post("confirm", "", plans[i], &out); e != nil {
			return e
		}
		if out.Plan == nil || !out.Plan.Confirmed {
			return fmt.Errorf("missing receipt for %d", i)
		}
		return nil
	}
	batch("confirm", commit)
	batch("replay", commit)
	// A fleet-wide refresh can complete without a single catalog mutation.
	for start := 0; start < n; start += 20 {
		in := input{Space: "a"}
		for _, p := range pairs[start:min(n, start+20)] {
			in.Hosts = append(in.Hosts, p.Host)
		}
		if err := post("rescan", "", in, &overview{}); err != nil {
			t.Fatal(err)
		}
	}
	batch("rescan", func(i int) error {
		var ack struct{ Rescan bool }
		if err := post("heartbeat", tokens[i], struct{}{}, &ack); err != nil || !ack.Rescan {
			return fmt.Errorf("missing request %d: %v", i, err)
		}
		s := snaps[i]
		s.CollectedAt = s.CollectedAt.Add(time.Second)
		slices.Reverse(s.Services)
		var result struct{ Revision int64 }
		if err := post("snapshots", tokens[i], s, &result); err != nil || result.Revision != 1 {
			return fmt.Errorf("redundant revision %d: %v", i, err)
		}
		return nil
	})
	scanCount(t, db, n, "SELECT count(*) FROM scan_requests WHERE completed>0 AND previous=revision")
	scanCount(t, db, n, "SELECT count(*) FROM scans")
	batch("health", func(i int) error {
		percent := 3.0
		cap := &agent.Capacity{TotalBytes: 100, AvailableBytes: 50}
		h := operations.Health{Version: strings.Repeat("c", 64), Arch: "amd64", At: fleetNow,
			Metrics: agent.Metrics{CPUPercent: &percent, Memory: cap, Root: cap}, Containers: map[string]agent.Reading{}}
		var reply struct{ Watch []string }
		if e := post("health", tokens[i], h, &reply); e != nil {
			return e
		}
		if len(reply.Watch) != services {
			return fmt.Errorf("wrong watch count")
		}
		for _, k := range reply.Watch {
			if !strings.HasPrefix(k, snaps[i].Host+"/compose/store/app/") {
				return fmt.Errorf("cross-device watch")
			}
		}
		for _, s := range snaps[i].Services {
			k := fmt.Sprintf("%s/compose/store/app/%d", snaps[i].Host, s.Slot)
			h.Containers[k] = agent.Reading{Instance: s.Instance, State: "running"}
		}
		return post("health", tokens[i], h, &reply)
	})
	count := n * (services + 1)
	for table, want := range map[string]int{"projects": 1, "project_resources": count, "checks": count, "resources": count, "samples": count, "topology_versions": n, "imports": n} {
		scanCount(t, db, want, "SELECT count(*) FROM "+table)
	}
	scanCount(t, db, n, "SELECT count(*) FROM audit WHERE action='confirm'")
	var o overview
	before := time.Now()
	if e := post("catalog", "", input{Space: "a"}, &o); e != nil || len(o.Catalog.Resources) != count {
		t.Fatal("catalog", e)
	}
	for _, r := range o.Catalog.Resources {
		if r.Latest == nil || r.Latest.State != "ok" || r.Latest.Instance != r.Instance {
			t.Fatal("mismatched sample", r.Key)
		}
	}
	var size int64
	if e := db.QueryRow("SELECT page_count*page_size FROM pragma_page_count,pragma_page_size").Scan(&size); e != nil {
		t.Fatal(e)
	}
	t.Logf("catalog %d resources=%s database=%d KiB", count, time.Since(before).Round(time.Millisecond), size/1024)
}
