package agent

import (
	"context"
	"encoding/json"
	"regexp"
	"sync"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

// Only scalar counters leave the local reader. CPU is a cumulative nanosecond
// counter so that a single non-streaming stats request per interval is enough.
type Reading struct {
	Options                      []Endpoint         `json:",omitempty"`
	Results                      []ProbeResult      `json:",omitempty"`
	Run                          *discovery.TaskRun `json:",omitempty"`
	State                        string
	Instance                     string
	CPU, Memory, Limit, Restarts *uint64
}

var instanceID = regexp.MustCompile("^[a-f0-9]{64}$")

func (r Reading) Valid() bool {
	if !r.validProbes() {
		return false
	}
	if r.Run != nil {
		return r.State == "task" && r.Instance == "" && r.CPU == nil && r.Memory == nil && r.Limit == nil && r.Restarts == nil
	}
	switch r.State {
	case "active", "failed", "inactive":
		return r.Instance == "" && r.CPU == nil && r.Memory == nil && r.Restarts == nil && r.Limit == nil
	case "missing", "unknown":
		return r.Instance == ""
	case "running", "stopped", "exited", "starting", "healthy", "unhealthy":
		return instanceID.MatchString(r.Instance)
	}
	return false
}

func Observe(ctx context.Context, s discovery.Snapshot, watch []string) map[string]LocalReading {
	out := map[string]LocalReading{}
	graph, err := discovery.Classify(s)
	if err != nil {
		for _, key := range watch {
			out[key] = LocalReading{Reading: Reading{State: "unknown"}}
		}
		return out
	}
	for k, v := range unitReadings(ctx, s, watch) {
		out[k] = LocalReading{Reading: v}
	}
	states := map[string]string{}
	for _, v := range s.Services {
		states[v.Instance] = v.State
	}
	instances := map[string]string{}
	for _, n := range graph.Candidates {
		if n.Instance != "" {
			instances[n.Key] = n.Instance
		}
	}
	ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	jobs := make(chan string, len(watch))
	for _, key := range watch {
		if _, ok := out[key]; ok {
			continue
		}
		if s.Docker != "ok" {
			out[key] = LocalReading{Reading: Reading{State: "unknown"}}
			continue
		}
		jobs <- key
	}
	close(jobs)
	var wg sync.WaitGroup
	var mu sync.Mutex
	for range min(6, len(watch)) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for key := range jobs {
				id := instances[key]
				r := LocalReading{Reading: Reading{State: "missing"}}
				if instanceID.MatchString(id) {
					r.Reading = Reading{State: states[id], Instance: id}
					r.measure(ctx)
				} else if id != "" {
					r.State = "unknown"
				}
				mu.Lock()
				out[key] = r
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	return out
}
func (r *LocalReading) measure(ctx context.Context) {
	path := "/containers/" + r.Instance
	var info endpointInfo
	if raw, e := dockerRead(ctx, "/run/docker.sock", path+"/json"); e == nil && json.Unmarshal(raw, &info) == nil {
		r.Restarts = info.RestartCount
	}
	if r.State != "running" {
		return
	}
	r.discover(info)
	switch info.State.Health.Status {
	case "healthy", "unhealthy", "starting":
		r.State = info.State.Health.Status
	}
	if raw, e := dockerRead(ctx, "/run/docker.sock", path+"/stats?stream=false&one-shot=true"); e == nil {
		r.readStats(raw)
	}
}

func (r *LocalReading) readStats(raw []byte) {
	var stats struct {
		CPU struct {
			Usage struct {
				Total *uint64 `json:"total_usage"`
			} `json:"cpu_usage"`
		} `json:"cpu_stats"`
		Memory struct {
			Usage, Limit *uint64
			Stats        struct {
				TotalInactive *uint64 `json:"total_inactive_file"`
				Inactive      *uint64 `json:"inactive_file"`
			} `json:"stats"`
		} `json:"memory_stats"`
	}
	if json.Unmarshal(raw, &stats) == nil {
		r.CPU = stats.CPU.Usage.Total
		r.Memory = stats.Memory.Usage
		// Match docker stats on Linux: cgroup v1, then v2. Keep active cache.
		cache := stats.Memory.Stats.TotalInactive
		if cache == nil {
			cache = stats.Memory.Stats.Inactive
		}
		if r.Memory != nil && cache != nil && *cache < *r.Memory {
			*r.Memory -= *cache
		}
		r.Limit = stats.Memory.Limit
	}
}
