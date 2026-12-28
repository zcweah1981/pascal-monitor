package agent

import (
	"encoding/json"
	"time"
)

// Only byte counters leave the reader. Nil means unavailable, never zero.
type DiskReview struct {
	UnusedImages      *int64
	IdleDay, IdleWeek *int64
	LargestLog        *int64
}

func (r *DiskReview) valid(u *DiskUsage) bool {
	if r == nil {
		return true
	}
	bounded := func(v, total *int64) bool { return v == nil || total != nil && *v >= 0 && *v <= *total }
	return bounded(r.UnusedImages, u.Images) && bounded(r.IdleDay, u.Build) && bounded(r.IdleWeek, r.IdleDay) && bounded(r.LargestLog, u.Logs)
}

type DiskUsage struct {
	Review                                                          *DiskReview `json:",omitempty"`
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
		if !u.Review.valid(u) || u.At <= 0 || u.At > at || at-u.At > 14*3600 {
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
		ImageUsage struct{ Reclaimable *int64 }
		Containers []struct{ SizeRw *int64 }
		Volumes    []struct{ UsageData struct{ Size *int64 } }
		BuildCache []struct {
			Size                  *int64
			Shared, InUse         *bool
			CreatedAt, LastUsedAt string
		}
	}
	if json.Unmarshal(raw, &df) != nil {
		return
	}
	r := &DiskReview{}
	u.Review = r
	if df.LayersSize != nil && *df.LayersSize >= 0 {
		u.Images = df.LayersSize
		if v := df.ImageUsage.Reclaimable; v != nil && *v >= 0 && *v <= *u.Images {
			r.UnusedImages = v
		}
	}
	if df.Containers != nil {
		u.Writable = sumUsage(len(df.Containers), func(i int) *int64 { return df.Containers[i].SizeRw })
	}
	if df.Volumes != nil {
		u.Volumes = sumUsage(len(df.Volumes), func(i int) *int64 { return df.Volumes[i].UsageData.Size })
	}
	if df.BuildCache != nil {
		u.Build = sumUsage(len(df.BuildCache), func(i int) *int64 {
			// Older engines omit false fields. Preserve their historical total.
			if df.BuildCache[i].Shared != nil && *df.BuildCache[i].Shared {
				return new(int64)
			}
			return df.BuildCache[i].Size
		})
		if u.Build == nil {
			return
		}
		var day, week int64
		for _, c := range df.BuildCache {
			if c.Shared == nil {
				return
			}
			if *c.Shared || *c.Size == 0 {
				continue
			}
			if c.InUse == nil {
				return
			}
			if *c.InUse {
				continue
			}
			stamp := c.LastUsedAt
			if stamp == "" {
				stamp = c.CreatedAt
			}
			last, e := time.Parse(time.RFC3339Nano, stamp)
			if e != nil || last.Unix() <= 0 || last.Unix() > u.At {
				return
			}
			age := u.At - last.Unix()
			if age >= 86400 {
				day += *c.Size
			}
			if age >= 7*86400 {
				week += *c.Size
			}
		}
		r.IdleDay, r.IdleWeek = &day, &week
	}
}
