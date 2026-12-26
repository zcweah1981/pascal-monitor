package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"time"
)

// This process has no Agent identity, relay key or connection to the control DB.
func watch(origin string) {
	u, e := url.Parse(origin)
	if e != nil || u.Host == "" || u.User != nil || origin != "https://"+u.Host {
		os.Exit(2)
	}
	client := &http.Client{Timeout: 8 * time.Second, Transport: &http.Transport{DisableKeepAlives: true, MaxResponseHeaderBytes: 16384}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	for {
		if watchStep("/data", ready(client, origin)) != nil {
			fmt.Fprintln(os.Stderr, "watch state unavailable")
			os.Exit(1)
		}
		time.Sleep(30 * time.Second)
	}
}
func ready(c *http.Client, origin string) bool {
	req, err := http.NewRequest("GET", origin+"/ready", nil)
	if err != nil {
		return false
	}
	req.Header.Set("Cache-Control", "no-cache")
	resp, err := c.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return false
	}
	var res struct{ Service, Status string }
	raw, e := io.ReadAll(io.LimitReader(resp.Body, 4097))
	return e == nil && len(raw) <= 4096 && json.Unmarshal(raw, &res) == nil && res.Service == "Pascal Monitor" && res.Status == "ready"
}

type watchState struct {
	Checked, Incident   int64
	Failures, Successes int
	Ready               bool
}

func watchStep(dir string, ok bool) error {
	file := filepath.Join(dir, "state.json")
	var s watchState
	if b, e := os.ReadFile(file); e == nil {
		if err := json.Unmarshal(b, &s); err != nil {
			return err
		}
	} else if !os.IsNotExist(e) {
		return e
	}
	s.Checked = time.Now().UTC().Unix()
	s.Ready = ok
	if ok {
		s.Failures = 0
		s.Successes = min(s.Successes+1, 2)
	} else {
		s.Successes = 0
		s.Failures = min(s.Failures+1, 3)
	}
	events := inbox{path: filepath.Join(dir, "events")}
	if s.Failures == 3 && s.Incident == 0 {
		s.Incident = s.Checked
		if err := events.record(s.Incident, "down"); err != nil {
			return err
		}
	} else if s.Successes == 2 && s.Incident != 0 {
		if err := events.record(s.Incident, "recovered"); err != nil {
			return err
		}
		s.Incident = 0
	}
	data, _ := json.Marshal(s)
	if e := os.WriteFile(file+".next", data, 0600); e != nil {
		return e
	}
	return os.Rename(file+".next", file)
}
