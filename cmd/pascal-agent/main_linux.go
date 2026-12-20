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
	if len(os.Args) > 1 && (os.Args[1] == "pair" || os.Args[1] == "connect") {
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		err := online(ctx, os.Args[1:], os.Stdin, os.Stderr)
		stop()
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr, agent.Sample))
}
