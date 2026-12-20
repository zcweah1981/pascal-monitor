// Command pascal-agent runs one Linux collection or an explicit local operation.
package main

import (
	"context"
	"os"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/operations"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "ops" {
		os.Exit(operations.Run(context.Background(), os.Args[2:], os.Stdout))
	}
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr, agent.Sample))
}
