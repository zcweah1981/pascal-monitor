package main

import (
	"strings"
	"testing"
)

func TestConfigBoundaries(t *testing.T) {
	r := target{Source: "redis", Address: "cache:6379", Token: strings.Repeat("a", 64)}
	q := target{Source: "queue", Address: "cache:6379", Token: strings.Repeat("b", 64), Key: "waiting", Type: "list"}
	p := target{Source: "postgres", Address: "db:5432", Token: strings.Repeat("c", 64), User: "report", Database: "app"}
	c := config{Origin: "https://monitor.example", Seconds: 60, Targets: []target{r, q, p}}
	if !c.valid() {
		t.Fatal("valid config rejected")
	}
	for _, v := range []string{"http://monitor.example", "https://user@monitor.example", "https://monitor.example/path"} {
		bad := c
		bad.Origin = v
		if bad.valid() {
			t.Fatal(v)
		}
	}
	if (config{Origin: c.Origin, Seconds: 60, Targets: []target{q, q}}).valid() {
		t.Fatal("shared token")
	}
	p.User = "postgres"
	q.Type = "hash"
	r.Address = "cache:65536"
	for _, v := range []target{p, q, r} {
		c.Targets = []target{v}
		if c.valid() {
			t.Fatal(v.Source)
		}
	}
}
