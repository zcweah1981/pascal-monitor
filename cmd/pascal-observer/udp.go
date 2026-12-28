package main

import (
	"github.com/zcweah1981/pascal-monitor/internal/business"
	"net"
	"strconv"
)

func (t target) udpBinding() business.Sample {
	_, p, _ := net.SplitHostPort(t.Address)
	port, _ := strconv.Atoi(p)
	bound, err := business.UDPBinding("/proc/net", port)
	if err != nil {
		return business.Sample{Failure: "permission"}
	}
	return business.Sample{Bound: bound}
}
