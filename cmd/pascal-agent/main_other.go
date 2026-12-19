//go:build !linux

package main

import (
	"fmt"
	"os"
)

func main() {
	fmt.Fprintln(os.Stderr, "pascal-agent 仅支持 Linux")
	os.Exit(1)
}
