package agent

import (
	"errors"
	"math"
	"strconv"
	"strings"
	"time"
)

var invalid = errors.New("采集数据格式不受支持")

type Capacity struct {
	TotalBytes     uint64 `json:"totalBytes"`
	AvailableBytes uint64 `json:"availableBytes"`
}

type Metrics struct {
	CPUPercent    *float64  `json:"cpuPercent,omitempty"`
	Memory        *Capacity `json:"memory,omitempty"`
	Root          *Capacity `json:"root,omitempty"`
	UptimeSeconds *uint64   `json:"uptimeSeconds,omitempty"`
}

// Linux accounts guest and guest_nice in user and nice already.
func ticks(stat string) ([8]uint64, error) {
	var result [8]uint64
	line, _, _ := strings.Cut(stat, "\n")
	fields := strings.Fields(line)
	if len(fields) < 9 || fields[0] != "cpu" {
		return result, invalid
	}
	for i := range result {
		n, err := strconv.ParseUint(fields[i+1], 10, 64)
		if err != nil {
			return result, invalid
		}
		result[i] = n
	}
	return result, nil
}

func cpuPercent(before, after string) (float64, error) {
	a, err := ticks(before)
	if err != nil {
		return 0, err
	}
	b, err := ticks(after)
	if err != nil {
		return 0, err
	}
	var total, busy float64
	for i, n := range b {
		if n < a[i] {
			return 0, invalid
		}
		delta := float64(n - a[i])
		total += delta
		if i != 3 && i != 4 {
			busy += delta
		}
	}
	if total == 0 {
		return 0, invalid
	}
	return 100 * busy / total, nil
}

func memory(raw string) (Capacity, error) {
	var m Capacity
	available := false
	for _, line := range strings.Split(raw, "\n") {
		fields := strings.Fields(line)
		if len(fields) == 0 || (fields[0] != "MemTotal:" && fields[0] != "MemAvailable:") {
			continue
		}
		if len(fields) != 3 || fields[2] != "kB" {
			return Capacity{}, invalid
		}
		n, err := strconv.ParseUint(fields[1], 10, 54)
		if err != nil {
			return Capacity{}, invalid
		}
		if fields[0] == "MemTotal:" {
			m.TotalBytes = n * 1024
		} else {
			m.AvailableBytes = n * 1024
			available = true
		}
	}
	if m.TotalBytes == 0 || !available || m.AvailableBytes > m.TotalBytes {
		return Capacity{}, invalid
	}
	return m, nil
}

func sample(read reader, disk func() (Capacity, error), wait func(time.Duration)) (Metrics, []string) {
	var m Metrics
	var missing []string
	start, e1 := read("/proc/stat")
	if e1 == nil {
		wait(time.Second)
	}
	end, e2 := read("/proc/stat")
	if v, err := cpuPercent(string(start), string(end)); err == nil && e1 == nil && e2 == nil {
		m.CPUPercent = &v
	} else {
		missing = append(missing, "cpu")
	}
	mem, e := read("/proc/meminfo")
	if v, err := memory(string(mem)); err == nil && e == nil {
		m.Memory = &v
	} else {
		missing = append(missing, "memory")
	}
	if v, err := disk(); err == nil && v.TotalBytes > 0 && v.TotalBytes >= v.AvailableBytes {
		m.Root = &v
	} else {
		missing = append(missing, "root")
	}
	raw, e := read("/proc/uptime")
	field, _, _ := strings.Cut(string(raw), " ")
	if v, err := strconv.ParseFloat(field, 64); err == nil && e == nil && v >= 0 && v < math.MaxUint64 {
		seconds := uint64(v)
		m.UptimeSeconds = &seconds
	} else {
		missing = append(missing, "uptime")
	}
	return m, missing
}
