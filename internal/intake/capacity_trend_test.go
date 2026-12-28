package intake

import (
	"encoding/json"
	"fmt"
	"testing"
)

func TestCapacityWindows(t *testing.T) {
	var history []point
	const end = int64(180000)
	for i := 0; i < 60; i++ {
		cpu, mem := 50., 42.
		if i < 30 {
			cpu = 94.
			mem = 60.
		}
		history = append(history, point{At: end - int64(30*i), CPU: &cpu, Memory: &mem, State: "ok"})
	}
	c := recentCapacity(history, end, 30, defaults())
	if c.CPU == nil || !c.CPU.High || *c.CPU.Change != 44 || c.Memory.High || *c.Memory.Change != 18 {
		t.Fatal(c)
	}
	p := defaults()
	p.CPU = 95
	if recentCapacity(history, end, 30, p).CPU.High {
		t.Fatal("policy ignored")
	}
	flat := append([]point(nil), history...)
	for i := range flat {
		flat[i].CPU = history[0].CPU
	}
	if !recentCapacity(flat, end, 30, defaults()).CPU.BothHigh {
		t.Fatal("two windows")
	}
	flat = append([]point(nil), history...)
	for i := 1; i < 30; i++ {
		flat[i].CPU = history[30].CPU
	}
	if recentCapacity(flat, end, 30, defaults()).CPU.High {
		t.Fatal("single point")
	}
	if recentCapacity(history[30:], end, 30, p).CPU != nil || recentCapacity(append(history[:10:10], history[15:]...), end, 30, p).Memory != nil {
		t.Fatal("gap")
	}
	if recentCapacity(history[:30], end, 30, p).CPU.Change != nil {
		t.Fatal("empty baseline")
	}
}

func TestDiskOutlook(t *testing.T) {
	var hours [24]*float64
	for i := range hours {
		v := 80. + float64(i)/4
		hours[i] = &v
	}
	d := forecastDisk(hours, 86, 90)
	if d.Hours != 56 || *d.Change != 6 || d.Reason != "" || d.Limit != 90 {
		t.Fatal(d)
	}
	if forecastDisk(hours, 91, 90).Hours != 0 || forecastDisk(hours, 72, 90).Hours != 0 {
		t.Fatal("jump or cleanup")
	}
	v := 79.
	hours[17] = &v
	if forecastDisk(hours, 86, 90).Hours != 0 {
		t.Fatal("reset")
	}
	for i := range hours {
		hours[i] = &v
	}
	if forecastDisk(hours, 79, 90).Reason != "flat" || forecastDisk(hours, 91, 90).Hours != 0 {
		t.Fatal("one burst")
	}
	hours[0] = nil
	if forecastDisk(hours, 90, 90).Change != nil {
		t.Fatal("missing start")
	}
}

func TestCapacityConsoleScope(t *testing.T) {
	db := fleetStore(t)
	token, snap := scanDevice(t, db, "a", "west")
	draft := scanDraft(t, db, token, snap, 0)
	confirmScan(t, db, draft)
	var host, app string
	for _, x := range []struct {
		kind string
		key  *string
	}{{"host", &host}, {"container", &app}} {
		if err := db.QueryRow("SELECT resource FROM checks WHERE space='a' AND kind=?", x.kind).Scan(x.key); err != nil {
			t.Fatal(err)
		}
	}
	exec := func(q string, v ...any) {
		t.Helper()
		if _, e := db.Exec(q, v...); e != nil {
			t.Fatal(e)
		}
	}
	exec("UPDATE checks SET since=? WHERE space='a'", fleetNow-100000)
	exec("UPDATE devices SET paired=? WHERE workspace='a'", fleetNow-100000)
	for i := 0; i < 60; i++ {
		v := 95.
		at := fleetNow - int64(i)*30
		raw, _ := json.Marshal(point{At: at, CPU: &v, Memory: &v, Disk: &v, State: "warn", Seconds: 30, Instance: "current"})
		exec("INSERT INTO samples VALUES('a',?,?,?,?)", host, at, at, raw)
		if i == 0 {
			exec("INSERT INTO samples VALUES('a',?,?,?,?)", app, at, at, raw)
		}
	}
	for i := 0; i < 24; i++ {
		a := aggregate{Samples: 120, SingleInstance: true, Last: point{Instance: "current"}, Count: [7]int{120, 120, 120, 120}, Sum: [7]float64{120 * float64(i) * 20, 0, 120 * (89 + float64(i)/4), 120 * float64(i+1) * 134217728}}
		raw, _ := json.Marshal(a)
		at := fleetNow/3600*3600 - 86400 + int64(i)*3600
		exec("INSERT INTO aggregates VALUES('a',?,3600,?,?)", host, at, raw)
		if i >= 22 {
			exec("INSERT INTO aggregates VALUES('a',?,3600,?,?)", app, at, raw)
		}
	}
	read := func(space string) map[string]*resource {
		t.Helper()
		o, e := db.manage("catalog", "admin", input{Space: space, Operation: "daily"})
		if e != nil {
			t.Fatal(e)
		}
		m := map[string]*resource{}
		for _, n := range o.Catalog.Resources {
			m[n.Key] = n
		}
		return m
	}
	a := read("a")
	if a[host].Capacity == nil || !a[host].Capacity.CPU.High || a[host].Capacity.Disk.Hours != 20 || a[app].Growth == nil || a[app].Growth.CPU != 20 {
		t.Fatal("missing outlook", a[host], a[app])
	}
	if len(read("b")) != 0 {
		t.Fatal("space leak")
	}
	exec("UPDATE samples SET payload=? WHERE space='a' AND resource=?", []byte(`{"At":`+fmt.Sprint(fleetNow)+`,"State":"ok","Instance":"new"}`), app)
	if read("a")[app].Growth != nil {
		t.Fatal("container replaced")
	}
	exec("UPDATE devices SET paired=? WHERE workspace='a'", fleetNow-60)
	a = read("a")
	if a[host].Capacity.CPU != nil || a[host].Capacity.Disk.Hours != 0 || a[app].Growth != nil {
		t.Fatal("crossed pairing")
	}
	exec("UPDATE devices SET heartbeat=? WHERE workspace='a'", fleetNow-100)
	if read("a")[host].Capacity != nil {
		t.Fatal("offline")
	}
}
