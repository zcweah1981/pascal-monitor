package main

import (
	"bufio"
	"io"
	"net"
	"os"
	"strconv"
	"strings"

	"github.com/zcweah1981/pascal-monitor/internal/business"
)

// Observe only the configured port in this network namespace. UDP connect
// would succeed even when no application is bound to the port.
func boundUDP(r io.Reader, port int) (bool, error) {
	scan := bufio.NewScanner(r)
	for scan.Scan() {
		fields := strings.Fields(scan.Text())
		if len(fields) < 4 || fields[3] != "07" {
			continue
		}
		_, p, ok := strings.Cut(fields[1], ":")
		if n, err := strconv.ParseUint(p, 16, 16); ok && err == nil && int(n) == port {
			return true, nil
		}
	}
	return false, scan.Err()
}

func (t target) udpBinding() business.Sample {
	_, p, _ := net.SplitHostPort(t.Address)
	port, _ := strconv.Atoi(p)
	var bound bool
	for _, file := range []string{"/proc/net/udp", "/proc/net/udp6"} {
		f, err := os.Open(file)
		if file == "/proc/net/udp6" && os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return business.Sample{Failure: "permission"}
		}
		bound, err = boundUDP(f, port)
		f.Close()
		if err != nil {
			return business.Sample{Failure: "permission"}
		}
		if bound {
			break
		}
	}
	return business.Sample{Bound: &bound}
}
