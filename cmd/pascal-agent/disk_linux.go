package main

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
)

func readDisk(path string, result chan<- agent.DiskUsage) {
	var u agent.DiskUsage
	defer func() { result <- u }()
	conn, e := net.DialTimeout("unix", path, 2*time.Second)
	if e != nil {
		return
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(13 * time.Second))
	if json.NewEncoder(conn).Encode([]string{"@disk"}) == nil {
		if json.NewDecoder(io.LimitReader(conn, 2048)).Decode(&u) != nil {
			u = agent.DiskUsage{}
		}
	}
}

func diskReport(ctx context.Context, scope string, out io.Writer) error {
	var u *agent.DiskUsage
	if scope == "full" || scope == "docker" || scope == "auto" {
		u = agent.MeasureDisk(ctx, scope == "full")
	}
	return json.NewEncoder(out).Encode(u)
}
