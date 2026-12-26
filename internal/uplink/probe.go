package uplink

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/webprobe"
)

// The allowlist is supplied locally at installation, never by a polling reply.
func PairProbe(ctx context.Context, path, server, name, ca, domains string, in io.Reader) error {
	allowed := strings.Split(domains, ",")
	if len(allowed) > 16 {
		return invalid
	}
	for _, domain := range allowed {
		scheme, name, pathScope := strings.Cut(domain, "://")
		if pathScope {
			job := webprobe.Job{Target: webprobe.Target{Kind: "http", Scheme: scheme, Domain: name}}
			job.SplitName()
			if !job.Valid() || job.Path == "" {
				return invalid
			}
			continue
		}
		if !(webprobe.Target{Kind: "dns", Scheme: "https", Domain: domain}).Valid() {
			return invalid
		}
	}
	return pair(ctx, path, server, name, ca, allowed, in)
}

func (c *Client) control(ctx context.Context) string {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", c.id.Server+"/ready", nil)
	if err != nil {
		return "unreachable"
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return "unreachable"
	}
	defer resp.Body.Close()
	var body struct{ Service, Status string }
	if resp.StatusCode != 200 || json.NewDecoder(io.LimitReader(resp.Body, 1024)).Decode(&body) != nil || body.Service != "Pascal Monitor" || body.Status != "ready" {
		return "unready"
	}
	return "ready"
}

func (c *Client) probeRound(ctx context.Context) (int, error) {
	var batch webprobe.Batch
	beat := webprobe.Heartbeat{
		Control: c.control(ctx),
		Paths:   slices.ContainsFunc(c.id.Domains, func(scope string) bool { return strings.Contains(scope, "://") }),
	}
	if err := c.post(ctx, "probe-pull", beat, &batch); err != nil {
		return 0, err
	}
	if len(batch.Jobs) > 4 {
		return 0, invalid
	}
	for _, j := range batch.Jobs {
		if len(j.Lease) != 64 || !j.Valid() || !slices.Contains(c.id.Domains, j.Scope()) {
			return 0, invalid
		}
	}
	// A slow DNS lookup must not starve heartbeat or other approved targets.
	done := make(chan error, len(batch.Jobs))
	for _, j := range batch.Jobs {
		go func() {
			path := j.Path
			if path == "" {
				path = "/"
			}
			result := webprobe.MeasurePath(ctx, j.Target, path)
			var ack struct{ OK bool }
			err := c.post(ctx, "probe-report", webprobe.Report{Lease: j.Lease, Result: result}, &ack)
			if err == nil && !ack.OK {
				err = retry
			}
			done <- err
		}()
	}
	var failure error
	for range batch.Jobs {
		err := <-done
		if err == denied || failure == nil {
			failure = err
		}
	}
	return len(batch.Jobs), failure
}

// RunProbe is independent of inventory, Docker and maintenance. No buffered
// work is launched after a lost connection or replayed after a policy change.
func (c *Client) RunProbe(ctx context.Context, diag io.Writer) error {
	if len(c.id.Domains) == 0 {
		return invalid
	}
	defer c.http.CloseIdleConnections()
	offline := false
	delay := time.Second
	for ctx.Err() == nil {
		count, err := c.probeRound(ctx)
		if ctx.Err() != nil {
			return nil
		}
		wait := 15 * time.Second
		switch err {
		case nil:
			if offline {
				io.WriteString(diag, "probe reconnected\n")
			}
			offline = false
			delay = time.Second
			if count == 4 {
				wait = time.Second
			}
		case retry:
			if !offline {
				offline = true
				io.WriteString(diag, "probe connection unavailable, retrying\n")
			}
			wait = delay
			delay = min(20*time.Second, 2*delay)
		case rejected:
			// A lease can be cancelled while a check is in flight.
			io.WriteString(diag, "probe exchange rejected, refreshing assignments\n")
		default:
			return err
		}
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(wait):
		}
	}
	return nil
}
