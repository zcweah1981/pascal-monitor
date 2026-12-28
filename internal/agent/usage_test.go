package agent

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestDiskCountersOnly(t *testing.T) {
	u := DiskUsage{At: 20000}
	u.dockerUsage([]byte(`{"LayersSize":22,"Containers":[{"Name":"secret","SizeRw":3},{"SizeRw":1}],"Volumes":[{"UsageData":{"Size":-1}}],"BuildCache":[{"Size":10,"Shared":true},{"Size":2}]}`))
	raw, _ := json.Marshal(u)
	if *u.Images != 22 || *u.Writable != 4 || u.Volumes != nil || *u.Build != 2 || strings.Contains(string(raw), "secret") {
		t.Fatal(string(raw))
	}
	d := DiskSources{Current: u, Previous: &DiskUsage{At: 10000}}
	if !d.Valid(20100) || d.Valid(19999) || d.Valid(60000) {
		t.Fatal("freshness")
	}
	*d.Current.Build = -1
	if d.Valid(20100) {
		t.Fatal("negative")
	}
	var missing DiskUsage
	missing.dockerUsage([]byte(`{"LayersSize":-1,"Containers":[{}],"Volumes":[]}`))
	if missing.Images != nil || missing.Writable != nil || missing.Build != nil || *missing.Volumes != 0 {
		t.Fatal("missing reported as zero")
	}
}
