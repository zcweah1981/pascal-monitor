// Package business defines the numeric evidence accepted by the receipt API.
package business

import "fmt"

const BatchSize = 8
const MaxAge int64 = 7 * 86400

type Buffer struct {
	Pending     int
	Dropped     int64
	Unavailable bool
}
type Observation struct {
	Run    int64
	Sample Sample
}
type Sample struct {
	Bound     *bool  `json:",omitempty"`
	Status    *int64 `json:",omitempty"`
	WorkerMS  *int64 `json:",omitempty"`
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
	LastOK    *int64 `json:",omitempty"`
	LastBad   *int64 `json:",omitempty"`
	Age       *int64 `json:",omitempty"`
	Failed    *int64 `json:",omitempty"`
}

func Source(s string) bool {
	switch s {
	case "health_udp", "health_http", "health_tcp", "postgres", "redis", "queue", "worker_stats", "pg_worker", "pg_queue", "pg_sync":
		return true
	}
	return false
}

// Empty state rejects incomplete, out-of-range or mixed-source measurements.
func (v Sample) Result(source string, limit int64) (state, text string) {
	fields := []*int64{v.MS, v.Clients, v.Used, v.Maximum, v.Hits, v.Misses, v.Evicted, v.Depth, v.Succeeded, v.Failed, v.LastOK, v.LastBad, v.Age}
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
	if !Source(source) || v.Status != nil && (source != "health_http" || v.Failure != "") {
		return
	}
	if v.WorkerMS != nil && (source != "pg_worker" || v.Failure != "" || *v.WorkerMS < 0 || *v.WorkerMS > 90*86400000 || v.Succeeded == nil || v.Failed == nil || *v.Succeeded+*v.Failed == 0) {
		return
	}
	if v.Bound != nil {
		if source != "health_udp" || v.Failure != "" || mask != 0 {
			return
		}
		if *v.Bound {
			return "ok", "UDP 端口已绑定"
		}
		return "bad", "UDP 端口未绑定"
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
	case "health_http", "health_tcp":
		if mask != 1 || *v.MS > 60000 {
			return
		}
		label := "TCP 已连接"
		if source == "health_http" {
			if v.Status == nil || *v.Status < 100 || *v.Status > 599 {
				return
			}
			label = fmt.Sprintf("HTTP %d", *v.Status)
			if *v.Status < 200 || *v.Status >= 300 {
				return "bad", label + " · 健康检查未通过"
			}
		}
		if *v.MS >= limit {
			return "warn", fmt.Sprintf("健康探针耗时 ≥ %d ms", limit)
		}
		return "ok", fmt.Sprintf("%s · %d ms", label, *v.MS)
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
	case "pg_worker":
		// Unix seconds, with zero reserved for no recorded result.
		if mask != (1<<8|1<<9|1<<10|1<<11) || *v.LastOK > 253402300799 || *v.LastBad > 253402300799 || *v.Succeeded > 0 && *v.LastOK == 0 || *v.Failed > 0 && *v.LastBad == 0 {
			return
		}
		if *v.Failed >= limit {
			return "bad", fmt.Sprintf("近 15 分钟失败 %d 项", *v.Failed)
		}
		if *v.Succeeded == 0 {
			return "unknown", "近 15 分钟无成功终态"
		}
		return "ok", fmt.Sprintf("近 15 分钟成功 %d 项 · 失败 %d 项", *v.Succeeded, *v.Failed)
	case "pg_sync":
		if mask != (1<<9|1<<12) || *v.Failed > 1 || *v.Age > 253402300799 {
			return
		}
		if *v.Failed == 1 {
			return "bad", "最近同步出错"
		}
		if *v.Age >= limit {
			return "warn", fmt.Sprintf("距上次同步 ≥ %d 秒", limit)
		}
		return "ok", fmt.Sprintf("%d 秒前同步成功", *v.Age)
	case "queue", "pg_queue":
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
