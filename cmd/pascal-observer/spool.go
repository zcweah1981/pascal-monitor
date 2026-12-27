package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/business"
)

// One private file per credential. No endpoint, credential, or response body
// is stored. Each target has a single writer, including while reconnecting.
const maxPending = 10080

type spool struct {
	path    string
	Pending []business.Observation
	Dropped int64
}

func (t target) openSpool(dir, origin string) (*spool, error) {
	st, err := os.Lstat(dir)
	if err != nil || !st.IsDir() || st.Mode().Perm()&0077 != 0 {
		return nil, errors.New("private directory required")
	}
	key := sha256.Sum256([]byte(origin + "\x00" + t.Token))
	q := &spool{path: filepath.Join(dir, fmt.Sprintf("%x.json", key))}
	st, err = os.Lstat(q.path)
	if os.IsNotExist(err) {
		return q, nil
	}
	if err != nil || !st.Mode().IsRegular() || st.Mode().Perm()&0077 != 0 || st.Size() > 6<<20 {
		return nil, errors.New("invalid queue")
	}
	raw, err := os.ReadFile(q.path)
	if err != nil || json.Unmarshal(raw, q) != nil || len(q.Pending) > maxPending || q.Dropped < 0 {
		return nil, errors.New("unreadable queue")
	}
	var prev int64
	for _, p := range q.Pending {
		if state, _ := p.Sample.Result(t.Source, 1); state == "" || p.Run <= prev {
			return nil, errors.New("invalid observation")
		}
		prev = p.Run
	}
	return q, nil
}
func (q *spool) save() error {
	raw, err := json.Marshal(q)
	if err != nil {
		return err
	}
	tmp := q.path + ".new"
	// A killed writer may leave an incomplete temporary file. The committed
	// file is the only valid checkpoint.
	if err = os.Remove(tmp); err != nil && !os.IsNotExist(err) {
		return err
	}
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	defer os.Remove(tmp)
	if _, err = f.Write(raw); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err = os.Rename(tmp, q.path); err != nil {
		return err
	}
	dir, err := os.Open(filepath.Dir(q.path))
	if err != nil {
		return err
	}
	defer dir.Close()
	return dir.Sync()
}
func (q *spool) push(p business.Observation) error {
	if n := len(q.Pending); n > 0 && p.Run <= q.Pending[n-1].Run {
		return errors.New("nonmonotonic clock")
	}
	q.Pending = append(q.Pending, p)
	for len(q.Pending) > maxPending || p.Run-q.Pending[0].Run > business.MaxAge {
		q.Pending = q.Pending[1:]
		q.Dropped++
	}
	return q.save()
}

// A live acknowledgement takes precedence. Old readings use a separate,
// history-only event, including when the previous response was lost.
func (q *spool) flush(ctx context.Context, t target, client *http.Client, origin string, run int64) bool {
	n := len(q.Pending)
	if n == 0 || q.Pending[n-1].Run != run {
		return true
	}
	q.Pending = q.Pending[:n-1]
	defer func() {
		if q.save() != nil {
			fmt.Fprintln(os.Stderr, "observer: checkpoint unavailable")
		}
	}()
	for batches := 0; batches < 16 && len(q.Pending) > 0 && ctx.Err() == nil; batches++ {
		count := min(business.BatchSize, len(q.Pending))
		body, _ := json.Marshal(map[string]any{"event": "backfill", "points": q.Pending[:count]})
		ack, keep := t.deliver(ctx, client, origin, body, time.Second)
		if !ack {
			return keep
		}
		q.Pending = q.Pending[count:]
		if len(q.Pending) > 0 {
			select {
			case <-ctx.Done():
				return true
			case <-time.After(250 * time.Millisecond):
			}
		}
	}
	return true
}
