package uplink

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"time"
)

const maxJournalBytes = 32 << 20
const maxJournalAge = 48 * time.Hour

type journal struct {
	dir         string
	files       []string
	bytes       int64
	watch       []string
	writeFailed bool
}

func (j *journal) path(name string) string { return filepath.Join(j.dir, name) }

// The directory belongs to one systemd service. Re-pairing must never reuse
// an old identity's watch list or submit its readings under new credentials.
func (c *Client) Resume(dir string) ([]string, error) {
	if !private(dir, true) {
		return nil, invalid
	}
	j := &journal{dir: dir}
	key := fmt.Sprintf("%x", sha256.Sum256([]byte(c.id.Server+"\n"+c.id.Host+"\n"+c.id.Token)))
	old, _ := os.ReadFile(j.path("identity"))
	entries, e := os.ReadDir(dir)
	if e != nil {
		return nil, e
	}
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() {
			continue
		}
		if strings.HasPrefix(name, ".write-") || (string(old) != key && (strings.HasSuffix(name, ".sample") || name == "watch" || name == "port-plans")) {
			if e = os.Remove(j.path(name)); e != nil {
				return nil, e
			}
			continue
		}
		if !strings.HasSuffix(name, ".sample") {
			continue
		}
		info, err := entry.Info()
		if err != nil || !info.Mode().IsRegular() || info.Size() >= 2<<20 || !private(j.path(name), false) {
			return nil, invalid
		}
		j.files = append(j.files, name)
		j.bytes += info.Size()
	}
	if string(old) != key {
		if e = j.write("identity", []byte(key)); e != nil {
			return nil, e
		}
	}
	if private(j.path("watch"), false) {
		data, e := os.ReadFile(j.path("watch"))
		if e != nil || json.Unmarshal(data, &j.watch) != nil || len(j.watch) > 1024 {
			j.watch = nil
		}
	}
	if private(j.path("port-plans"), false) {
		var plans map[string][]agent.Endpoint
		if data, err := os.ReadFile(j.path("port-plans")); err == nil && json.Unmarshal(data, &plans) == nil {
			c.PortPlans = plans
		}
	}
	j.trim(time.Now(), 0)
	c.journal = j
	return slices.Clone(j.watch), nil
}

func (j *journal) write(name string, b []byte) error {
	f, err := os.CreateTemp(j.dir, ".write-")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(b)
	if err == nil {
		err = f.Sync()
	}
	e := f.Close()
	if err != nil {
		return err
	}
	if e != nil {
		return e
	}
	return os.Rename(f.Name(), j.path(name))
}

func (j *journal) remove(i int) bool {
	path := j.path(j.files[i])
	st, e := os.Lstat(path)
	if e != nil || os.Remove(path) != nil {
		return false
	}
	j.bytes -= st.Size()
	j.files = slices.Delete(j.files, i, i+1)
	return true
}

func (j *journal) trim(now time.Time, extra int64) {
	for len(j.files) > 0 {
		at, e := strconv.ParseInt(strings.TrimSuffix(j.files[0], ".sample"), 10, 64)
		if e == nil && at >= now.Add(-maxJournalAge).Unix() && at <= now.Unix()+20 && j.bytes+extra <= maxJournalBytes && len(j.files) < 6000 {
			return
		}
		if !j.remove(0) {
			return
		}
	}
}

func (j *journal) put(at int64, raw []byte) error {
	name := fmt.Sprintf("%012d.sample", at)
	j.trim(time.Now(), int64(len(raw)))
	if j.bytes+int64(len(raw)) > maxJournalBytes || len(j.files) >= 6000 {
		return invalid
	}
	i, found := slices.BinarySearch(j.files, name)
	if found && !j.remove(i) {
		return invalid
	}
	if err := j.write(name, raw); err != nil {
		return err
	}
	j.bytes += int64(len(raw))
	j.files = slices.Insert(j.files, i, name)
	return nil
}

// Always admit the current sample before draining history. Failed receipts
// stay on disk, including a dropped response after the server committed.
func (c *Client) persistentHealth(ctx context.Context, raw []byte) ([]string, int, bool, error) {
	j := c.journal
	var stamp struct{ At int64 }
	if json.Unmarshal(raw, &stamp) != nil || stamp.At <= 0 {
		return nil, 0, false, rejected
	}
	saved := j.put(stamp.At, raw) == nil
	if !saved && !j.writeFailed {
		fmt.Fprintln(os.Stderr, "sample queue write failed; continuing live delivery")
	}
	j.writeFailed = !saved
	var reply struct {
		ResumeAt                                      int64
		Watch                                         []string
		PortPlans                                     map[string][]agent.Endpoint
		Interval                                      int
		ProcessCost, History, DiskSources, DiskReview bool
	}
	err := c.sendHealth(ctx, raw, &reply)
	if err == denied {
		j.purge()
	}
	if saved && (err == nil || err == rejected) {
		if i, ok := slices.BinarySearch(j.files, fmt.Sprintf("%012d.sample", stamp.At)); ok {
			j.remove(i)
		}
	}
	if err != nil {
		return nil, 0, false, err
	}
	c.ResumeAt = reply.ResumeAt
	c.DiskSupported = reply.DiskSources
	c.ReviewSupported = reply.DiskReview
	if !reflect.DeepEqual(c.PortPlans, reply.PortPlans) {
		data, _ := json.Marshal(reply.PortPlans)
		if j.write("port-plans", data) != nil {
			os.Remove(j.path("port-plans"))
		}
		c.PortPlans = reply.PortPlans
	}
	slices.Sort(reply.Watch)
	if !slices.Equal(reply.Watch, j.watch) || !private(j.path("watch"), false) {
		data, _ := json.Marshal(reply.Watch)
		if j.write("watch", data) == nil {
			j.watch = slices.Clone(reply.Watch)
		}
	}
	if reply.History && len(j.files) > 0 {
		c.drain(ctx)
	}
	return reply.Watch, reply.Interval, reply.ProcessCost, nil
}
func (j *journal) purge() {
	for len(j.files) > 0 && j.remove(len(j.files)-1) {
	}
	os.Remove(j.path("watch"))
	os.Remove(j.path("port-plans"))
	j.watch = nil
}
func (c *Client) drain(ctx context.Context) {
	j := c.journal
	window, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	var batch []json.RawMessage
	total := 2
	for len(batch) < 12 && len(batch) < len(j.files) {
		i := len(batch)
		path := j.path(j.files[i])
		if !private(path, false) {
			return
		}
		b, err := os.ReadFile(path)
		if err != nil {
			return
		}
		if !json.Valid(b) {
			if !j.remove(i) {
				return
			}
			continue
		}
		if total+len(b)+1 >= 2<<20 {
			if len(batch) == 0 {
				j.remove(0)
			}
			break
		}
		batch = append(batch, b)
		total += len(b) + 1
	}
	if len(batch) == 0 {
		return
	}
	var ack struct{ OK bool }
	err := c.post(window, "health-history", batch, &ack)
	if err == denied {
		j.purge()
		return
	}
	if err == nil && ack.OK {
		for range batch {
			if !j.remove(0) {
				break
			}
		}
	}
}
