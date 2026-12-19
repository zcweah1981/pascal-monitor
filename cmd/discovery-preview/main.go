// Command discovery-preview reads one sanitized snapshot from stdin.
package main

import (
	"encoding/json"
	"fmt"
	"os"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

func main() {
	s, err := discovery.Decode(os.Stdin)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	p, err := discovery.Classify(s)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	if err := enc.Encode(p); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
