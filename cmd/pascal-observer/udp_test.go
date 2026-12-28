package main

import (
	"net"
	"runtime"
	"strings"
	"testing"

	"github.com/zcweah1981/pascal-monitor/internal/business"
)

func TestUDPBinding(t *testing.T) {
	const rows = "sl local_address rem_address st\n0: 00000000:01BB 00000000:0000 07\n1: 00000000:01BC 00000000:0101 01\n"
	for _, p := range []int{443, 444, 445} {
		if yes, err := business.BoundUDP(strings.NewReader(rows), p); err != nil || yes != (p == 443) {
			t.Fatal(p, yes, err)
		}
	}
	v := target{Address: "localhost:443", Source: "health_udp", Token: strings.Repeat("a", 64)}
	c := config{Origin: "https://example.com", Seconds: 60, Targets: []target{v}}
	if !c.valid() {
		t.Fatal("local check")
	}
	c.Targets[0].Address = "remote:443"
	if c.valid() {
		t.Fatal("remote accepted")
	}
	bound := true
	for _, s := range []business.Sample{{}, {Bound: &bound, MS: new(int64)}, {Bound: &bound, Failure: "missing"}} {
		if state, _ := s.Result("health_udp", 1); state != "" {
			t.Fatal("invalid evidence")
		}
	}
	if state, _ := (business.Sample{Bound: &bound}).Result("health_tcp", 10); state != "" {
		t.Fatal("wrong source")
	}
	if runtime.GOOS == "linux" {
		conn, e := net.ListenPacket("udp4", "127.0.0.1:0")
		if e != nil {
			t.Fatal(e)
		}
		_, port, _ := net.SplitHostPort(conn.LocalAddr().String())
		v.Address = "localhost:" + port
		before := v.measure()
		conn.Close()
		after := v.measure()
		if before.Bound == nil || !*before.Bound || after.Bound == nil || *after.Bound {
			t.Fatal("UDP bind/release")
		}
	}
}
