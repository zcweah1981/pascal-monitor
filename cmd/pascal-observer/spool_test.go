//go:build linux

package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/business"
)

func TestSpoolRestart(t *testing.T) {
	dir := t.TempDir()
	os.Chmod(dir, 0700)
	v := target{Source: "health_tcp", Token: strings.Repeat("a", 64), Address: "private:8443"}
	read := func(v target) *spool {
		q, e := v.openSpool(dir, "https://example.com")
		if e != nil {
			t.Fatal(e)
		}
		return q
	}
	q := read(v)
	ms := int64(12)
	for n := int64(1); n <= 11; n++ {
		e := q.push(business.Observation{Run: n * 3600, Sample: business.Sample{MS: &ms}})
		if e != nil {
			t.Fatal(e)
		}
	}
	if b, _ := os.ReadFile(q.path); strings.Contains(string(b), v.Token) || strings.Contains(string(b), "private") {
		t.Fatal("private data")
	}
	os.WriteFile(q.path+".new", []byte("interrupted"), 0600)
	q = read(v)
	if len(q.Pending) != 11 || len(read(target{Token: "different"}).Pending) != 0 {
		t.Fatal("queue not isolated")
	}
	var batches []int
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Event  string
			Points []business.Observation
		}
		json.NewDecoder(r.Body).Decode(&in)
		if in.Event != "backfill" || len(in.Points) > 8 {
			t.Error("bad batch")
		}
		batches = append(batches, len(in.Points))
		if len(batches) == 2 {
			w.WriteHeader(401)
			return
		}
		w.Write([]byte(`{"ok":true}`))
	}))
	defer server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	if q.flush(ctx, v, server.Client(), server.URL, 11*3600) || len(read(v).Pending) != 2 {
		t.Fatal("lost unacknowledged samples")
	}
	q = read(v)
	if err := q.push(business.Observation{Run: 12 * 3600, Sample: business.Sample{MS: &ms}}); err != nil {
		t.Fatal(err)
	}
	if !q.flush(ctx, v, server.Client(), server.URL, 12*3600) || len(read(v).Pending) != 0 {
		t.Fatal("undrained")
	}
	if len(batches) != 3 || batches[0] != 8 || batches[1] != 2 || batches[2] != 2 {
		t.Fatal(batches)
	}
	if q.push(business.Observation{Run: 1, Sample: business.Sample{MS: &ms}}) != nil || q.push(business.Observation{Run: business.MaxAge + 2, Sample: business.Sample{MS: &ms}}) != nil || read(v).Dropped != 1 {
		t.Fatal("expiry")
	}
}

func TestSpoolLimitAndConcurrentRecovery(t *testing.T) {
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b struct{ Points []business.Observation }
		if err := json.NewDecoder(r.Body).Decode(&b); err != nil || len(b.Points) != business.BatchSize {
			t.Error("batch")
			w.WriteHeader(400)
			return
		}
		for _, v := range b.Points {
			if v.Sample.MS == nil || r.Header.Get("Authorization") != "Bearer "+strings.Repeat(string(rune('a'+*v.Sample.MS)), 64) {
				t.Error("mixed targets")
			}
		}
		w.Write([]byte(`{"ok":true}`))
	}))
	t.Cleanup(srv.Close)
	for _, letter := range []string{"a", "b", "c"} {
		t.Run(letter, func(t *testing.T) {
			t.Parallel()
			v := target{Token: strings.Repeat(letter, 64), Source: "health_tcp"}
			read := func() *spool {
				q, err := v.openSpool(dir, srv.URL)
				if err != nil {
					t.Fatal(err)
				}
				return q
			}
			q := read()
			ms := int64(letter[0] - 'a')
			obs := func(n int64) business.Observation {
				return business.Observation{Run: n * 60, Sample: business.Sample{MS: &ms}}
			}
			for i := int64(1); i <= maxPending; i++ {
				q.Pending = append(q.Pending, obs(i))
			}
			if err := q.save(); err != nil {
				t.Fatal(err)
			}
			q = read()
			if err := os.Mkdir(q.path+".new", 0700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(q.path+".new/full", []byte("x"), 0600); err != nil {
				t.Fatal(err)
			}
			if q.push(obs(maxPending+1)) == nil || read().Pending[0].Run != 60 {
				t.Fatal("failed write corrupted checkpoint")
			}
			if err := os.Remove(q.path + ".new/full"); err != nil {
				t.Fatal(err)
			}
			if err := q.save(); err != nil {
				t.Fatal(err)
			}
			q = read()
			if q.Dropped != 1 || len(q.Pending) != maxPending || q.Pending[0].Run != 120 {
				t.Fatal("capacity or oldest")
			}
			if !q.flush(context.Background(), v, srv.Client(), srv.URL, obs(maxPending+1).Run) {
				t.Fatal("flush")
			}
			q = read()
			if len(q.Pending) != maxPending-1-16*business.BatchSize || q.Pending[0].Run != obs(2+16*business.BatchSize).Run || q.Dropped != 1 {
				t.Fatal("drain checkpoint")
			}
		})
	}
}
