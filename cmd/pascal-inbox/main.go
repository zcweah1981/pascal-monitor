// Command pascal-inbox acknowledges deliveries on a private Unix socket.
package main

import (
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

type inbox struct {
	mu   sync.Mutex
	path string
}

func (i *inbox) record(id int64, kind string) error {
	i.mu.Lock()
	defer i.mu.Unlock()
	if s, e := os.Stat(i.path); e == nil && s.Size() >= 4<<20 {
		if e = os.Rename(i.path, i.path+".1"); e != nil {
			return e
		}
	}
	f, e := os.OpenFile(i.path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0600)
	if e != nil {
		return e
	}
	defer f.Close()
	if _, e = fmt.Fprintln(f, time.Now().UTC().Format(time.RFC3339), id, kind); e != nil {
		return e
	}
	return f.Sync()
}
func (i *inbox) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	var data struct {
		ID      int64
		Message string
	}
	if r.Method != "POST" || r.URL.Path != "/" || json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384)).Decode(&data) != nil || data.ID <= 0 || data.Message == "" {
		w.WriteHeader(400)
		return
	}
	kind := "alert"
	if strings.HasPrefix(data.Message, "恢复 · ") {
		kind = "recovery"
	} else if data.Message == "Pascal Monitor · 测试通知" {
		kind = "test"
	}
	if i.record(data.ID, kind) != nil {
		w.WriteHeader(503)
		return
	}
	w.Header().Set("X-Pascal-Receipt", strconv.FormatInt(data.ID, 10))
	w.WriteHeader(204)
}
func main() {
	if len(os.Args) == 3 && os.Args[1] == "watch" {
		watch(os.Args[2])
		return
	}
	if len(os.Args) == 3 && os.Args[1] == "pull" {
		if err := pull(os.Args[2]); err != nil {
			os.Exit(1)
		}
		return
	}
	const path = "/inbox/receipt.sock"
	if s, e := os.Lstat(path); e == nil && s.Mode()&os.ModeSocket != 0 {
		if c, err := net.DialTimeout("unix", path, time.Second); err == nil {
			c.Close()
			os.Exit(1)
		}
		if os.Remove(path) != nil {
			os.Exit(1)
		}
	}
	l, e := net.Listen("unix", path)
	if e != nil {
		os.Exit(1)
	}
	defer l.Close()
	server := http.Server{Handler: &inbox{path: "/data/receipts"}, ReadTimeout: 5 * time.Second, WriteTimeout: 5 * time.Second, MaxHeaderBytes: 8192}
	if server.Serve(l) != nil {
		os.Exit(1)
	}
}
