package agent

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestDiskReview(t *testing.T) {
	u := DiskUsage{At: 10 * 86400}
	u.dockerUsage([]byte(`{"LayersSize":100,"ImageUsage":{"Reclaimable":70},"BuildCache":[
 {"Size":31,"Shared":true,"InUse":false},
 {"Size":12,"Shared":false,"InUse":true},
 {"Size":3,"Shared":false,"InUse":false,"CreatedAt":"1970-01-03T00:00:00Z"},
 {"Size":4,"Shared":false,"InUse":false,"LastUsedAt":"1970-01-10T00:00:00Z"},
 {"Size":2,"Shared":false,"InUse":false,"LastUsedAt":"1970-01-10T23:00:00Z"}]}`))
	r := u.Review
	if !r.valid(&u) || *r.UnusedImages != 70 || *u.Build != 21 || *r.IdleDay != 7 || *r.IdleWeek != 3 {
		t.Fatal("bad estimate")
	}
	*r.IdleWeek = 9
	if r.valid(&u) {
		t.Fatal("double count")
	}
	for _, row := range []string{`{"Size":8,"Shared":false,"InUse":false}`, `{"Size":4,"InUse":false}`, `{"Size":3,"Shared":false}`} {
		next := DiskUsage{At: u.At}
		next.dockerUsage([]byte(`{"BuildCache":[` + row + `],"LayersSize":1,"ImageUsage":{"Reclaimable":2}}`))
		if next.Review.IdleDay != nil || next.Review.UnusedImages != nil {
			t.Fatal("missing information")
		}
	}
}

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
