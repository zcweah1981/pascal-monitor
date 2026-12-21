// Command pascal-agent runs one Linux collection or an explicit local operation.
package main

import (
	"context"
	"fmt"
	"os"
	"os/signal"
	"syscall"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/operations"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "ops" {
		os.Exit(operations.Run(context.Background(), os.Args[2:], os.Stdout))
	}
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "pair", "connect", "probe-pair", "probe", "check", "inventory", "resident", "disconnect", "task-once", "task-check":
			ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
			var err error
			if (os.Args[1] == "task-once" || os.Args[1] == "task-check") && len(os.Args) == 2 {
				err = taskOnce(ctx, os.Args[1] == "task-check")
			} else if os.Args[1] == "probe" || os.Args[1] == "probe-pair" {
				if os.Geteuid() == 0 {
					fmt.Fprintln(os.Stderr, "请用普通用户运行外部探针")
					os.Exit(1)
				}
				err = online(ctx, os.Args[1:], os.Stdin, os.Stderr)
			} else if os.Args[1] == "pair" || os.Args[1] == "connect" {
				err = online(ctx, os.Args[1:], os.Stdin, os.Stderr)
			} else {
				err = managed(ctx, os.Args[1:], os.Stdout)
			}
			stop()
			if err != nil {
				fmt.Fprintln(os.Stderr, err)
				os.Exit(1)
			}
			return
		}
	}
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr, agent.Sample))
}
