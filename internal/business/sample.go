// Package business defines the numeric evidence accepted by the receipt API.
package business

import "fmt"

type Sample struct {
	Failure   string `json:",omitempty"`
	MS        *int64 `json:",omitempty"`
	Clients   *int64 `json:",omitempty"`
	Used      *int64 `json:",omitempty"`
	Maximum   *int64 `json:",omitempty"`
	Hits      *int64 `json:",omitempty"`
	Misses    *int64 `json:",omitempty"`
	Evicted   *int64 `json:",omitempty"`
	Depth     *int64 `json:",omitempty"`
	Succeeded *int64 `json:",omitempty"`
	Failed    *int64 `json:",omitempty"`
}

func Source(s string) bool {
	switch s {
	case "postgres", "redis", "queue", "worker_stats":
		return true
	}
	return false
}

// Empty state rejects incomplete, out-of-range or mixed-source measurements.
func (v Sample) Result(source string, limit int64) (state, text string) {
	fields := []*int64{v.MS, v.Clients, v.Used, v.Maximum, v.Hits, v.Misses, v.Evicted, v.Depth, v.Succeeded, v.Failed}
	var mask int
	for i, p := range fields {
		if p == nil {
			continue
		}
		if *p < 0 || *p > 1<<53-1 {
			return
		}
		mask |= 1 << i
	}
	if !Source(source) {
		return
	}
	if v.Failure != "" {
		if mask != 0 {
			return
		}
		switch v.Failure {
		case "connect":
			return "bad", "连接检查失败"
		case "query":
			return "bad", "只读查询失败"
		case "permission":
			return "bad", "读取未授权"
		case "missing":
			return "bad", "未找到配置的监控目标"
		}
		return
	}
	switch source {
	case "postgres", "redis":
		if (source == "postgres" && mask != 3) || (source == "redis" && mask != 127) || *v.MS > 60000 {
			return
		}
		if *v.MS >= limit {
			return "warn", fmt.Sprintf("查询耗时 ≥ %d ms", limit)
		}
		if source == "redis" {
			if *v.Maximum > 0 && float64(*v.Used)/float64(*v.Maximum) >= 0.9 {
				return "warn", "Redis 内存用量 ≥ 90%"
			}
			return "ok", fmt.Sprintf("PONG · %d ms · %d 个连接", *v.MS, *v.Clients)
		}
		return "ok", fmt.Sprintf("SELECT 1 通过 · %d ms · %d 个连接", *v.MS, *v.Clients)
	case "queue":
		if mask != 128 {
			return
		}
		if *v.Depth >= limit {
			return "warn", fmt.Sprintf("队列积压 ≥ %d 条", limit)
		}
		return "ok", fmt.Sprintf("队列深度 %d 条", *v.Depth)
	case "worker_stats":
		if mask != 896 {
			return
		}
		if *v.Failed > 0 {
			return "bad", fmt.Sprintf("近 15 分钟失败 %d 项", *v.Failed)
		}
		if *v.Depth >= limit {
			return "warn", fmt.Sprintf("待处理任务 ≥ %d 项", limit)
		}
		if *v.Succeeded == 0 {
			return "unknown", "近 15 分钟没有已完成任务"
		}
		return "ok", fmt.Sprintf("近 15 分钟成功 %d 项 · 待处理 %d 项", *v.Succeeded, *v.Depth)
	}
	return
}
