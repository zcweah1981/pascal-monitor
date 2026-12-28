// Package uplink provides authenticated outbound device transport.
// It has no dependency on maintenance commands or the server's database.
package uplink

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"math/rand/v2"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

const DefaultServer = "https://www.biztint.com"

type Identity struct {
	Domains []string `json:"domains,omitempty"`
	Host    string   `json:"host"`
	Server  string   `json:"server"`
	CA      []byte   `json:"ca,omitempty"`
	Token   string   `json:"token"`
}

type Client struct {
	DiskSupported, ReviewSupported bool
	Sources                        *agent.DiskSources
	ResumeAt                       int64
	PortPlans                      map[string][]agent.Endpoint
	id                             Identity
	http                           *http.Client
	health                         []queuedSample
	journal                        *journal
}

var invalid = errors.New("invalid agent configuration")
var denied = errors.New("authorization rejected")
var retry = errors.New("connection unavailable")
var rejected = errors.New("upload rejected")

func client(id Identity) (*Client, error) {
	u, err := url.Parse(id.Server)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || id.Server != "https://"+u.Host || !discovery.ValidIdentifier(id.Host) {
		return nil, invalid
	}
	if b, err := hex.DecodeString(id.Token); err != nil || len(b) != 32 {
		return nil, invalid
	}
	config := &tls.Config{MinVersion: tls.VersionTLS12}
	if len(id.CA) > 0 {
		config.RootCAs = x509.NewCertPool()
		if !config.RootCAs.AppendCertsFromPEM(id.CA) {
			return nil, invalid
		}
	}
	tr := &http.Transport{TLSClientConfig: config, IdleConnTimeout: 65 * time.Second, MaxResponseHeaderBytes: 32 << 10}
	return &Client{id: id, http: &http.Client{Transport: tr, Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}, nil
}

func private(path string, dir bool) bool {
	st, err := os.Lstat(path)
	return err == nil && (dir && st.IsDir() || !dir && st.Mode().IsRegular()) && (runtime.GOOS == "windows" || st.Mode().Perm()&0077 == 0)
}

// Pair consumes a short-lived code via stdin. Reserve the identity path before
// contacting the server so a second attempt cannot overwrite a working device.
func Pair(ctx context.Context, path, server, host, ca string, in io.Reader) error {
	return pair(ctx, path, server, host, ca, nil, in)
}

func pair(ctx context.Context, path, server, host, ca string, domains []string, in io.Reader) error {
	if !private(filepath.Dir(path), true) {
		return invalid
	}
	b, err := io.ReadAll(io.LimitReader(in, 128))
	if err != nil || len(b) >= 128 {
		return invalid
	}
	id := Identity{Host: host, Server: strings.TrimSuffix(server, "/"), Token: strings.TrimSpace(string(b)), Domains: domains}
	if ca != "" {
		id.CA, err = os.ReadFile(ca)
		if err != nil || len(id.CA) == 0 || len(id.CA) > 256<<10 || bytes.Contains(id.CA, []byte("PRIVATE KEY")) {
			return invalid
		}
	}
	c, err := client(id)
	if err != nil {
		return err
	}
	defer c.http.CloseIdleConnections()
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return invalid
	}
	saved := false
	defer func() {
		if !saved {
			f.Close()
			os.Remove(path)
		}
	}()
	var res struct{ Token string }
	op := "pair"
	if len(domains) > 0 {
		op = "probe-pair"
	}
	if err = c.post(ctx, op, map[string]string{"host": host}, &res); err != nil {
		return err
	}
	id.Token = res.Token
	if _, err = client(id); err != nil {
		return invalid
	}
	if json.NewEncoder(f).Encode(id) != nil || f.Sync() != nil || f.Close() != nil {
		return invalid
	}
	saved = true
	return nil
}

func Load(path string) (*Client, error) {
	if !private(filepath.Dir(path), true) || !private(path, false) {
		return nil, invalid
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, invalid
	}
	return FromCredential(b)
}

// FromCredential decodes a device identity already protected by the service manager.
func FromCredential(b []byte) (*Client, error) {
	var id Identity
	if json.Unmarshal(b, &id) != nil {
		return nil, invalid
	}
	return client(id)
}

func (c *Client) Host() string { return c.id.Host }

// Attach optional counters only to current health, never to offline history.
// A rolled-back server can reject the extension without losing the sample.
func (c *Client) sendHealth(ctx context.Context, raw json.RawMessage, reply any) error {
	if c.DiskSupported && c.Sources != nil {
		var frame map[string]json.RawMessage
		if json.Unmarshal(raw, &frame) == nil && frame != nil {
			sources := *c.Sources
			if !c.ReviewSupported {
				sources.Current.Review = nil
				if sources.Previous != nil {
					p := *sources.Previous
					p.Review = nil
					sources.Previous = &p
				}
			}
			frame["Sources"], _ = json.Marshal(sources)
			if err := c.post(ctx, "health", frame, reply); err != rejected {
				return err
			}
			c.DiskSupported = false
		}
	}
	return c.post(ctx, "health", raw, reply)
}

func (c *Client) Health(ctx context.Context, data any) ([]string, int, bool, error) {
	raw, err := json.Marshal(data)
	if err != nil || len(raw) >= 2<<20 {
		return nil, 0, false, rejected
	}
	if c.journal != nil {
		return c.persistentHealth(ctx, raw)
	}
	// Only the resident sampling loop uses this queue. Retain the original At
	// and instance IDs across a brief cutover, never replay a maintenance request.
	now := time.Now()
	for len(c.health) > 0 && (len(c.health) >= 6 || now.Sub(c.health[0].queued) > 70*time.Second) {
		c.health[0] = queuedSample{}
		c.health = c.health[1:]
	}
	c.health = append(c.health, queuedSample{now, raw})
	window, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	delay := time.Second
	for {
		var reply struct {
			ResumeAt                             int64
			Watch                                []string
			PortPlans                            map[string][]agent.Endpoint
			Interval                             int
			ProcessCost, DiskSources, DiskReview bool
		}
		err = c.sendHealth(window, c.health[0].raw, &reply)
		if err == retry {
			select {
			case <-window.Done():
				return nil, 0, false, retry
			case <-time.After(delay):
				delay = min(3*time.Second, delay*2)
				continue
			}
		}
		if err == denied || err == invalid {
			c.health = nil
			return nil, 0, false, err
		}
		c.health[0] = queuedSample{}
		c.health = c.health[1:]
		if len(c.health) == 0 {
			if err == nil {
				c.ResumeAt = reply.ResumeAt
				c.PortPlans = reply.PortPlans
				c.DiskSupported = reply.DiskSources
				c.ReviewSupported = reply.DiskReview
			}
			return reply.Watch, reply.Interval, reply.ProcessCost, err
		}
	}
}

type queuedSample struct {
	queued time.Time
	raw    json.RawMessage
}

func (c *Client) Tasks(ctx context.Context, data, response any) error {
	return c.post(ctx, "tasks", data, response)
}

// Download only the same-origin, fixed architecture package. The caller must
// check its SHA-256 against the host administrator's local approval.
func (c *Client) Package(ctx context.Context, dst io.Writer) error {
	req, err := http.NewRequestWithContext(ctx, "GET", c.id.Server+"/downloads/pascal-agent-linux-"+runtime.GOARCH, nil)
	if err != nil {
		return err
	}
	dl := *c.http
	dl.Timeout = 120 * time.Second
	res, err := dl.Do(req)
	if err != nil {
		return retry
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return rejected
	}
	n, err := io.Copy(dst, io.LimitReader(res.Body, 64<<20))
	if err != nil || n >= 64<<20 {
		return rejected
	}
	return nil
}

func (c *Client) post(ctx context.Context, op string, data, result any) error {
	if strings.HasPrefix(op, "probe-") != (len(c.id.Domains) > 0) {
		return invalid
	}
	raw, err := json.Marshal(data)
	if err != nil || len(raw) > 4<<20 {
		return rejected
	}
	req, err := http.NewRequestWithContext(ctx, "POST", c.id.Server+"/api/pascal/v1/"+op, bytes.NewReader(raw))
	if err != nil {
		return invalid
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.id.Token)
	resp, err := c.http.Do(req)
	if err != nil {
		return retry
	}
	defer resp.Body.Close()
	switch {
	case resp.StatusCode == 401 || resp.StatusCode == 403:
		return denied
	case resp.StatusCode >= 500 || resp.StatusCode == 429 || resp.StatusCode == 408:
		return retry
	case resp.StatusCode != 200:
		return rejected
	}
	limit := int64(4096)
	if op == "health" {
		limit = 1 << 20
	}
	if json.NewDecoder(io.LimitReader(resp.Body, limit)).Decode(result) != nil {
		return retry
	}
	return nil
}

func (c *Client) Disconnect(ctx context.Context) error {
	defer c.http.CloseIdleConnections()
	var ack struct{ OK bool }
	err := c.post(ctx, "disconnect", struct{}{}, &ack)
	if err != nil {
		return err
	}
	if !ack.OK {
		return rejected
	}
	return nil
}
func (c *Client) Run(ctx context.Context, scan func() discovery.Snapshot, log io.Writer) error {
	return c.RunReady(ctx, scan, log, nil)
}
func (c *Client) RunReady(ctx context.Context, scan func() discovery.Snapshot, log io.Writer, ready func()) error {
	defer c.http.CloseIdleConnections()
	var next time.Time
	delay := time.Second
	offline := false
	resumed := c.journal != nil && private(c.journal.path("watch"), false)
	for ctx.Err() == nil {
		var ack struct{ OK, Rescan bool }
		err := c.post(ctx, "heartbeat", struct{}{}, &ack)
		if err == nil && !ack.OK {
			err = retry
		}
		if err == nil && (ack.Rescan || offline || !time.Now().Before(next)) {
			s := scan()
			if s.Host != c.id.Host || s.Validate() != nil {
				return invalid
			}
			var res struct{ Revision int }
			err = c.post(ctx, "snapshots", s, &res)
			if err == nil && res.Revision <= 0 {
				err = retry
			}
			if err == nil {
				next = time.Now().Add(5 * time.Minute)
				io.WriteString(log, "snapshot accepted\n")
				if ready != nil {
					ready()
					ready = nil
				}
			}
			if err == rejected {
				io.WriteString(log, "snapshot rejected\n")
				next = time.Now().Add(time.Minute)
				err = nil
			}
		}
		wait := 30 * time.Second
		switch err {
		case nil:
			if offline {
				io.WriteString(log, "reconnected\n")
			}
			offline = false
			delay = time.Second
		case retry:
			if !offline {
				// A previously paired machine may restart while disconnected.
				if resumed && ready != nil {
					if s := scan(); s.Host == c.id.Host && s.Validate() == nil {
						ready()
					}
				}
				io.WriteString(log, "connection unavailable, retrying\n")
			}
			offline = true
			wait = delay + rand.N(delay/4)
			delay = min(24*time.Second, delay*2)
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
