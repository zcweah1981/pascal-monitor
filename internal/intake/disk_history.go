package intake

import (
	"database/sql"
	"encoding/json"
	"slices"

	"github.com/zcweah1981/pascal-monitor/internal/agent"
	"github.com/zcweah1981/pascal-monitor/internal/operations"
)

// Only the server writes this bounded history. Keep it separate from the
// input schema so an Agent cannot inject a series into the console.
type telemetryFrame struct {
	operations.Health
	DiskTrail []agent.DiskUsage `json:",omitempty"`
}

func telemetryJSON(tx *sql.Tx, space, host string, identity []byte, now int64, h operations.Health) ([]byte, error) {
	var raw []byte
	err := tx.QueryRow("SELECT health FROM telemetry WHERE space=? AND host=? AND identity=? AND seen>=?", space, host, identity, now-26*3600).Scan(&raw)
	if err != nil && err != sql.ErrNoRows {
		return nil, err
	}
	var previous struct {
		Sources   *agent.DiskSources
		DiskTrail []agent.DiskUsage
	}
	if len(raw) > 0 {
		if err = json.Unmarshal(raw, &previous); err != nil {
			return nil, err
		}
	}
	out := telemetryFrame{Health: h}
	end := now + 1
	if h.Sources != nil {
		end = h.Sources.Current.At
	}
	// Keep the last source sample even through the negotiation frame at restart.
	add := func(v *agent.DiskUsage) {
		if v == nil || v.At >= end || v.At < now-26*3600 || v.At > now || len(out.DiskTrail) >= 12 {
			return
		}
		if len(out.DiskTrail) > 0 && out.DiskTrail[len(out.DiskTrail)-1].At-v.At < 300 {
			return
		}
		out.DiskTrail = append(out.DiskTrail, *v)
	}
	if previous.Sources != nil {
		add(&previous.Sources.Current)
	}
	for i := range previous.DiskTrail {
		add(&previous.DiskTrail[i])
	}
	if len(out.DiskTrail) == 0 && h.Sources != nil {
		add(h.Sources.Previous)
	}
	return json.Marshal(out)
}

func (c *hostCapacity) diskHistory(frame *telemetryFrame, since, now int64) {
	s := frame.Sources
	if s == nil || !s.Valid(now) || s.Current.At < since {
		return
	}
	c.Sources = s
	c.DiskTrail = slices.DeleteFunc(frame.DiskTrail, func(u agent.DiskUsage) bool {
		return u.At < since || u.At >= s.Current.At || u.At < s.Current.At-26*3600
	})
	if s.Previous != nil && s.Previous.At < since {
		s.Previous = nil
	}
}
