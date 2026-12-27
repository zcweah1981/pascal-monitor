package business

import "testing"

func TestSamples(t *testing.T) {
	zero, one, ten := int64(0), int64(1), int64(10)
	for _, x := range []struct {
		src  string
		v    Sample
		want string
	}{
		{"postgres", Sample{MS: &one, Clients: &zero}, "ok"},
		{"postgres", Sample{MS: &ten, Clients: &one}, "warn"},
		{"postgres", Sample{Clients: &one}, ""},
		{"redis", Sample{MS: &one, Clients: &one, Used: &ten, Maximum: &ten, Evicted: &zero, Hits: &one, Misses: &one}, "warn"},
		{"redis", Sample{MS: &one, Clients: &one, Used: &ten, Maximum: &zero, Evicted: &zero, Hits: &one, Misses: &one}, "ok"},
		{"redis", Sample{MS: &one, Clients: &zero}, ""},
		{"worker_stats", Sample{Succeeded: &zero, Failed: &zero, Depth: &zero}, "unknown"},
		{"worker_stats", Sample{Succeeded: &one, Failed: &one, Depth: &zero}, "bad"},
		{"worker_stats", Sample{Succeeded: &one, Failed: &zero, Depth: &zero}, "ok"},
		{"worker_stats", Sample{Succeeded: &zero, Failed: &zero, Depth: &ten}, "warn"},
		{"pg_worker", Sample{Succeeded: &one, Failed: &zero, LastOK: &ten, LastBad: &zero, WorkerMS: &ten}, "ok"},
		{"pg_worker", Sample{Succeeded: &zero, Failed: &zero, LastOK: &ten, LastBad: &zero, WorkerMS: &zero}, ""},
		{"pg_queue", Sample{Depth: &ten, WorkerMS: &one}, ""},
		{"pg_queue", Sample{Depth: &ten}, "warn"},
		{"pg_queue", Sample{Depth: &zero}, "ok"},
		{"pg_worker", Sample{Succeeded: &zero, Failed: &zero, LastOK: &ten, LastBad: &zero}, "unknown"},
		{"pg_worker", Sample{Succeeded: &one, Failed: &ten, LastOK: &one, LastBad: &ten}, "bad"},
		{"pg_worker", Sample{Succeeded: &one, Failed: &zero, LastOK: &ten, LastBad: &one}, "ok"},
		{"pg_worker", Sample{Succeeded: &one, Failed: &zero, LastOK: &zero, LastBad: &one}, ""},
		{"pg_worker", Sample{Succeeded: &one, Failed: &zero, LastOK: &ten, LastBad: &one, Depth: &zero}, ""},
		{"pg_sync", Sample{Age: &ten, Failed: &zero}, "warn"},
		{"pg_sync", Sample{Age: &one, Failed: &one}, "bad"},
		{"pg_sync", Sample{Age: &one, Failed: &ten}, ""},
		{"queue", Sample{Failure: "missing"}, "bad"},
	} {
		if s, _ := x.v.Result(x.src, 5); s != x.want {
			t.Fatal(x.src, s, x.want)
		}
	}
}
