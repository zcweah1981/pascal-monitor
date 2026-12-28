package agent

import "encoding/json"

// Only byte counters leave the reader. Nil means unavailable, never zero.
type DiskUsage struct {
	At                                                              int64
	Images, Writable, Volumes, Build, Logs, SystemLogs, SystemCache *int64
}

type DiskSources struct {
	Current  DiskUsage
	Previous *DiskUsage `json:",omitempty"`
}

func (s *DiskSources) Valid(at int64) bool {
	if s == nil {
		return true
	}
	for _, u := range []*DiskUsage{&s.Current, s.Previous} {
		if u == nil {
			continue
		}
		if u.At <= 0 || u.At > at || at-u.At > 14*3600 {
			return false
		}
		for _, v := range []*int64{u.Images, u.Writable, u.Volumes, u.Build, u.Logs, u.SystemLogs, u.SystemCache} {
			if v != nil && (*v < 0 || *v > 1<<60) {
				return false
			}
		}
	}
	return at-s.Current.At <= 7*3600 && (s.Previous == nil || s.Current.At-s.Previous.At >= 3600)
}

func sumUsage(n int, size func(int) *int64) *int64 {
	var total int64
	for i := 0; i < n; i++ {
		v := size(i)
		if v == nil || *v < 0 || *v > 1<<60-total {
			return nil
		}
		total += *v
	}
	return &total
}

func (u *DiskUsage) dockerUsage(raw []byte) {
	var df struct {
		LayersSize *int64
		Containers []struct{ SizeRw *int64 }
		Volumes    []struct{ UsageData struct{ Size *int64 } }
		BuildCache []struct {
			Size   *int64
			Shared bool
		}
	}
	if json.Unmarshal(raw, &df) != nil {
		return
	}
	if df.LayersSize != nil && *df.LayersSize >= 0 {
		u.Images = df.LayersSize
	}
	if df.Containers != nil {
		u.Writable = sumUsage(len(df.Containers), func(i int) *int64 { return df.Containers[i].SizeRw })
	}
	if df.Volumes != nil {
		u.Volumes = sumUsage(len(df.Volumes), func(i int) *int64 { return df.Volumes[i].UsageData.Size })
	}
	if df.BuildCache != nil {
		u.Build = sumUsage(len(df.BuildCache), func(i int) *int64 {
			if df.BuildCache[i].Shared {
				return new(int64)
			}
			return df.BuildCache[i].Size
		})
	}
}
