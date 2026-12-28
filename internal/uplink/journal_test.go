package uplink

import (
	"os"
	"testing"
	"time"
)

func TestJournalRetentionAndPairing(t *testing.T) {
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatal(err)
	}
	c := Client{id: Identity{Host: "lab", Token: "first"}}
	if _, err := c.Resume(dir); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	for _, age := range []time.Duration{49 * time.Hour, 36 * time.Hour, time.Minute} {
		if err := c.journal.put(now.Add(-age).Unix(), []byte("{}")); err != nil {
			t.Fatal(err)
		}
	}
	if err := c.journal.write("watch", []byte(`["lab/service"]`)); err != nil {
		t.Fatal(err)
	}
	if w, err := c.Resume(dir); err != nil || len(w) != 1 || len(c.journal.files) != 2 || c.journal.bytes != 4 {
		t.Fatal("unexpected retained samples", err)
	}
	c.id.Token = "second"
	if w, err := c.Resume(dir); err != nil || len(w) != 0 || len(c.journal.files) != 0 || c.journal.bytes != 0 {
		t.Fatal("reused previous pairing", err)
	}
}
