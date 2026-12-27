package main

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestReceiptSurvivesShortOutage(t *testing.T) {
	for _, tc := range []struct {
		status, requests int
		keep             bool
	}{{503, 2, true}, {429, 2, true}, {401, 1, false}, {403, 1, false}, {400, 1, true}, {409, 1, true}, {302, 1, true}} {
		calls := 0
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			calls++
			body, _ := io.ReadAll(r.Body)
			if string(body) != "same sample" || r.Header.Get("Authorization") != "Bearer scope" {
				t.Error("changed receipt")
			}
			if calls == 1 {
				w.WriteHeader(tc.status)
			} else {
				io.WriteString(w, `{"ok":true}`)
			}
		}))
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		ack, keep := (target{Token: "scope"}).deliver(ctx, server.Client(), server.URL, []byte("same sample"), time.Millisecond)
		cancel()
		server.Close()
		if ack != (tc.requests == 2) || keep != tc.keep || calls != tc.requests {
			t.Fatal(tc.status, keep, calls)
		}
	}
}
func TestExpiryStopsRetry(t *testing.T) {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(503) }))
	defer s.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	if _, keep := (target{}).deliver(ctx, s.Client(), s.URL, nil, time.Second); !keep || ctx.Err() == nil {
		t.Fatal("did not stop at deadline")
	}
}
