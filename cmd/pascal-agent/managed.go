//go:build linux

package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"os"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/discovery"
	"github.com/zcweah1981/pascal-monitor/internal/uplink"
)

// The privileged reader has no access to device credentials and never
// interprets input from its peer. Only a validated snapshot crosses the socket.
func managed(ctx context.Context, args []string, out io.Writer) error {
	if len(args) == 2 && args[0] == "disconnect" {
		client, err := uplink.Load(args[1])
		if err != nil {
			return err
		}
		return client.Disconnect(ctx)
	}
	if len(args) != 3 {
		return fmt.Errorf("invalid arguments")
	}
	switch args[0] {
	case "inventory", "check":
		report, err := agent.Inventory(args[1], args[2])
		if err != nil {
			return err
		}
		if args[0] == "inventory" {
			return json.NewEncoder(out).Encode(report.Snapshot)
		}
		fmt.Fprintf(out, "Docker · %s（%d 个容器）\nCaddy · %s\nNginx · %s\n识别到 %d 个站点\n", report.Docker, len(report.Snapshot.Services), report.Caddy, report.Nginx, len(report.Snapshot.Routes))
		return nil
	case "resident":
		// systemd uses an ACL for the dynamic UID, so these files can be
		// root-owned with a group mask. Do not relax Load for ordinary files.
		dir := os.Getenv("CREDENTIALS_DIRECTORY")
		if dir == "" || args[1] != dir+"/device.json" {
			return fmt.Errorf("missing systemd credential")
		}
		raw, err := os.ReadFile(args[1])
		if err != nil {
			return fmt.Errorf("unreadable systemd credential")
		}
		client, err := uplink.FromCredential(raw)
		if err != nil {
			return err
		}
		ctx, stop := context.WithCancel(ctx)
		defer stop()
		go reportHealth(ctx, client)
		var available bool
		return client.RunReady(ctx, func() discovery.Snapshot { s, ok := readFeed(client.Host(), args[2]); available = ok; return s }, out, func() {
			if !available {
				fmt.Fprintln(out, "local inventory unavailable")
				return
			}
			conn, e := net.Dial("unixgram", os.Getenv("NOTIFY_SOCKET"))
			if e == nil {
				defer conn.Close()
				conn.Write([]byte("READY=1"))
			}
		})
	}
	return fmt.Errorf("unknown operation")
}

func readFeed(host, path string) (discovery.Snapshot, bool) {
	conn, err := net.DialTimeout("unix", path, 3*time.Second)
	if err == nil {
		defer conn.Close()
		conn.SetDeadline(time.Now().Add(10 * time.Second))
		s, err := discovery.Decode(io.LimitReader(conn, 4<<20))
		if err == nil && s.Host == host {
			return s, true
		}
	}
	// Keep heartbeats going without inventing state when the local reader fails.
	s, _ := agent.Discover(agent.Config{Host: host})
	return s, false
}
