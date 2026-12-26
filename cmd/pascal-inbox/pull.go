package main

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

func pull(origin string) error {
	u, err := url.Parse(origin)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Host == "" || origin != "https://"+u.Host {
		return errors.New("invalid origin")
	}
	token, err := os.ReadFile("/run/relay-key")
	if err != nil {
		return err
	}
	key := strings.TrimSpace(string(token))
	if _, err = hex.DecodeString(key); err != nil || len(key) != 64 {
		return errors.New("invalid receiver key")
	}
	i := &inbox{path: "/data/receipts"}
	c := &http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	var ack int64
	for {
		next, err := i.exchange(c, origin, key, ack)
		if err == nil {
			ack = next
		}
		if err != nil || next == 0 {
			time.Sleep(15 * time.Second)
		}
	}
}
func (i *inbox) exchange(c *http.Client, origin, key string, ack int64) (int64, error) {
	req, err := http.NewRequest("POST", origin+"/api/pascal/v1/relay", strings.NewReader(fmt.Sprintf("{\"ack\":%d}", ack)))
	if err != nil {
		return 0, err
	}
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	var msg struct {
		ID   int64
		Kind string
	}
	if resp.StatusCode != 200 || json.NewDecoder(io.LimitReader(resp.Body, 1024)).Decode(&msg) != nil || msg.ID < 0 {
		return 0, errors.New("invalid relay reply")
	}
	if msg.ID == 0 {
		return 0, nil
	}
	switch msg.Kind {
	case "alert", "test", "recovery":
	default:
		return 0, errors.New("invalid category")
	}
	if err = i.record(msg.ID, msg.Kind); err != nil {
		return 0, err
	}
	return msg.ID, nil
}
