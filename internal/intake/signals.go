package intake

// Derive rates only from adjacent samples with continuous counters.
func (p *point) deltas(prev point, seconds int64) {
	gap := p.At - prev.At
	if prev.At == 0 || gap <= 0 || gap > seconds*2+10 || prev.Instance != p.Instance {
		return
	}
	rate := func(a, b *uint64) *float64 {
		if a == nil || b == nil || *b < *a {
			return nil
		}
		n := float64(*b-*a) / float64(gap)
		return &n
	}
	p.RXRate = rate(prev.RX, p.RX)
	p.TXRate = rate(prev.TX, p.TX)
	if p.Instance == "" {
		return
	}
	if p.Restarts != nil && prev.Restarts != nil {
		if *p.Restarts < *prev.Restarts {
			return
		}
		n := *p.Restarts - *prev.Restarts
		p.RestartDelta = &n
		if n > 0 {
			return
		}
	}
	if n := rate(prev.Counter, p.Counter); n != nil {
		cpu := *n / 1e7
		p.CPU = &cpu
	}
}

type peak struct {
	At       int64
	Value    float64
	Instance string `json:",omitempty"`
}
type anomaly struct {
	At          int64
	State, Text string
	Instance    string `json:",omitempty"`
}
type signals struct {
	Peaks   map[string]peak `json:",omitempty"`
	Fault   *anomaly        `json:",omitempty"`
	Partial bool            `json:",omitempty"`
}

func (s *signals) keep(k string, v peak) {
	if s.Peaks == nil {
		s.Peaks = map[string]peak{}
	}
	if old, ok := s.Peaks[k]; !ok || old.Value < v.Value {
		s.Peaks[k] = v
	}
}
func (s *signals) fault(f *anomaly) {
	if f == nil {
		return
	}
	if s.Fault == nil || s.Fault.State != "bad" && f.State == "bad" || s.Fault.State == "unknown" && f.State == "warn" {
		s.Fault = f
	}
}
func (s *signals) observe(p point) {
	for i, x := range []*float64{p.CPU, p.Memory, p.Disk, p.RXRate, p.TXRate} {
		if x != nil {
			s.keep([]string{"CPU", "Memory", "Disk", "RXRate", "TXRate"}[i], peak{p.At, *x, p.Instance})
		}
	}
	if p.Job != nil && p.Job.Sample != nil {
		v := p.Job.Sample
		for i, x := range []*int64{v.Depth, v.Succeeded, v.WorkerMS, v.Age, v.Clients, v.Evicted} {
			if x != nil {
				s.keep([]string{"Depth", "Succeeded", "WorkerMS", "Age", "Clients", "Evicted"}[i], peak{p.At, float64(*x), p.Instance})
			}
		}
		if v.Failed != nil && v.Succeeded != nil {
			s.keep("Failed", peak{p.At, float64(*v.Failed), p.Instance})
		}
	}
	if p.Bytes != nil {
		s.keep("Bytes", peak{p.At, float64(*p.Bytes), p.Instance})
	}
	if p.MS != nil {
		s.keep("MS", peak{p.At, float64(*p.MS), p.Instance})
	}
	if p.RestartDelta != nil && *p.RestartDelta > 0 {
		s.keep("RestartDelta", peak{p.At, float64(*p.RestartDelta), p.Instance})
	}
	if p.State == "bad" || p.State == "warn" || p.State == "unknown" {
		s.fault(&anomaly{p.At, p.State, p.Text, p.Instance})
	}
}
func (s *signals) merge(other *signals) {
	if other == nil {
		s.Partial = true
		return
	}
	for k, v := range other.Peaks {
		s.keep(k, v)
	}
	s.fault(other.Fault)
	s.Partial = s.Partial || other.Partial
}
