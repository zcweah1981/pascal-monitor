// Command pascal-agent runs one local collection on Linux and exits.
package main

import (
	"os"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr, agent.Sample))
}
