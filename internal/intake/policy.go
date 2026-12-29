package intake

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"slices"
)

const policySchema = `
CREATE TABLE policies(space TEXT PRIMARY KEY REFERENCES spaces(id), config BLOB NOT NULL);
CREATE TABLE destinations(space TEXT REFERENCES spaces(id),channel TEXT,sealed BLOB NOT NULL,PRIMARY KEY(space,channel));
CREATE TABLE registrations(space TEXT,resource TEXT,domain TEXT,checked INTEGER,expires INTEGER,PRIMARY KEY(space,resource),FOREIGN KEY(space,resource) REFERENCES resources(space,key));
ALTER TABLE incidents ADD COLUMN muted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE incidents ADD COLUMN notified INTEGER NOT NULL DEFAULT 0;
ALTER TABLE incidents ADD COLUMN cluster TEXT NOT NULL DEFAULT '';
UPDATE incidents SET cluster=id, notified=opened;
CREATE INDEX incident_cluster ON incidents(space,cluster,ended);
ALTER TABLE deliveries ADD COLUMN cluster TEXT NOT NULL DEFAULT '';
CREATE TABLE aggregates(space TEXT,resource TEXT,period INTEGER,at INTEGER,payload BLOB NOT NULL, PRIMARY KEY(space,resource,period,at),FOREIGN KEY(space,resource) REFERENCES resources(space,key)) WITHOUT ROWID;
CREATE INDEX aggregate_age ON aggregates(space,period,at);
CREATE INDEX sample_space_age ON samples(space,received);
PRAGMA user_version=6;`

type policy struct {
	manualExpiry                                                    int64
	Interval, Website, DNS, CPU, Memory, Disk, Latency, TLS, Domain int
	Failures, Pressure, Recoveries, Repeat, Margin, Cooldown        int
	Start, End                                                      int64
	Merge, DomainMilestones, TLSMilestones                          bool
	RawDays, HourDays, DayDays, EventDays, MaxRows                  int
}

func defaults() policy {
	return policy{Interval: 30, Website: 300, DNS: 1800, CPU: 90, Memory: 90, Disk: 90, TLS: 14, Domain: 30, Failures: 1, Pressure: 2, Recoveries: 1, Merge: true, RawDays: 7, HourDays: 90, DayDays: 365, EventDays: 180, MaxRows: 1000000}
}
func (p policy) valid() bool {
	for _, n := range []int{p.CPU, p.Memory, p.Disk} {
		if n < 1 || n > 100 {
			return false
		}
	}
	for _, n := range []int{p.Failures, p.Pressure, p.Recoveries} {
		if n < 1 || n > 10 {
			return false
		}
	}
	return p.Cooldown >= 0 && p.Cooldown <= 60 && p.Margin >= 0 && p.Margin <= 20 && slices.Contains([]int{15, 30, 60, 120, 300}, p.Interval) && p.Website >= 60 && p.Website <= 3600 && p.DNS >= 300 && p.DNS <= 86400 && p.Latency >= 0 && p.Latency <= 60000 && p.TLS >= 1 && p.TLS <= 180 && p.Domain >= 1 && p.Domain <= 365 && p.Repeat >= 0 && p.Repeat <= 1440 &&
		((p.Start == 0 && p.End == 0) || (p.Start > 0 && p.End > p.Start && p.End-p.Start <= 31*86400)) &&
		p.RawDays >= 1 && p.RawDays <= 30 && p.HourDays >= p.RawDays && p.HourDays <= 365 && p.DayDays >= p.HourDays && p.DayDays <= 1095 && p.EventDays >= 7 && p.EventDays <= 730 && p.MaxRows >= 10000 && p.MaxRows <= 10000000
}
func (p policy) maintenance(now int64) bool { return p.Start <= now && now < p.End }
func (p policy) seconds(kind string) int {
	switch kind {
	case "http":
		return p.Website
	case "dns":
		return p.DNS
	case "tls":
		return 86400
	}
	return p.Interval
}
func getPolicy(tx *sql.Tx, space string) (policy, error) {
	p := defaults()
	var raw []byte
	err := tx.QueryRow("SELECT config FROM policies WHERE space=?", space).Scan(&raw)
	if err == sql.ErrNoRows {
		return p, nil
	}
	if err != nil {
		return p, err
	}
	err = json.Unmarshal(raw, &p)
	return p, err
}

type usage struct{ Raw, Minutes, Hours, Days, Probes, Events int64 }

// The console and the retention job must agree on the same five collections.
func (db *Store) sampleUsage(tx *sql.Tx, space string) (*usage, error) {
	if !db.postgres {
		return sqliteUsage(tx, space)
	}
	return countSamples(tx, space)
}

func countSamples(tx *sql.Tx, space string) (*usage, error) {
	u := new(usage)
	e := tx.QueryRow(`SELECT
 (SELECT count(*) FROM samples WHERE space=?),
 (SELECT count(*) FROM probe_samples WHERE space=?),
 count(*) FILTER(WHERE period=60),count(*) FILTER(WHERE period=3600),count(*) FILTER(WHERE period=86400)
 FROM aggregates WHERE space=?`, space, space, space).Scan(&u.Raw, &u.Probes, &u.Minutes, &u.Hours, &u.Days)
	return u, e
}

func (db *Store) policyAction(tx *sql.Tx, o *overview, op string, in input, now int64) error {
	p, e := getPolicy(tx, o.Space)
	if e != nil {
		return e
	}
	if op == "save-policy" {
		if in.Policy != nil && in.Policy.DayDays == 0 {
			in.Policy.DayDays = p.DayDays
		}
		if in.Policy == nil || !in.Policy.valid() {
			return badBody
		}
		if in.Policy.DayDays < p.DayDays || in.Policy.RawDays < p.RawDays || in.Policy.HourDays < p.HourDays || in.Policy.EventDays < p.EventDays || in.Policy.MaxRows < p.MaxRows {
			if in.Name != "confirm-retention" {
				return conflict
			}
		}
		previous, err := loadLevels(tx, o.Space)
		if err != nil {
			return err
		}
		domainChanged := p.Domain != in.Policy.Domain
		if p.TLSMilestones && !in.Policy.TLSMilestones {
			if _, e = tx.Exec("UPDATE incidents SET phase='disabled',ended=? WHERE space=? AND rule='tls-expiry' AND ended=0", now, o.Space); e != nil {
				return e
			}
		}
		p = *in.Policy
		raw, _ := json.Marshal(p)
		if _, e = tx.Exec("INSERT INTO policies VALUES(?,?) ON CONFLICT(space) DO UPDATE SET config=excluded.config", o.Space, raw); e != nil {
			return e
		}
		if e = refreshPolicyChecks(tx, o.Space, &previous, now); e != nil {
			return e
		}
		if _, e = tx.Exec("UPDATE spaces SET generation=generation+1 WHERE id=?", o.Space); e != nil {
			return e
		}
		if domainChanged {
			if e = db.evaluateDomains(tx, o.Space, p, now); e != nil {
				return e
			}
		}
		details := fmt.Sprintf("采集 %d 秒 · 网站 %d 秒 · 失败 %d 次 · 恢复 %d 次 · 历史 %d/%d/%d 天 · 上限 %d 条", p.Interval, p.Website, p.Failures, p.Recoveries, p.RawDays, p.HourDays, p.DayDays, p.MaxRows)
		details += fmt.Sprintf(" · 恢复回差 %d 个百分点 · 同类超限冷却 %d 分钟", p.Margin, p.Cooldown)
		if p.DomainMilestones {
			details += " · 域名分档提醒开启"
		} else {
			details += " · 域名分档提醒关闭"
		}
		if p.TLSMilestones {
			details += " · 证书分档提醒开启"
		} else {
			details += " · 证书分档提醒关闭"
		}
		if e = audit(tx, now, o.User, o.Space, op, details); e != nil {
			return e
		}
	}
	o.Reliability, e = db.reliability(tx, o.Space, now, p)
	if e != nil {
		return e
	}
	o.Policy = &p
	if db.postgres {
		o.Usage, e = countSamples(tx, o.Space)
	} else {
		o.Usage, e = sqliteUsageBatch(tx, o.Space)
	}
	if e != nil || o.Usage == nil {
		return e
	}
	return tx.QueryRow("SELECT count(*) FROM incidents WHERE space=?", o.Space).Scan(&o.Usage.Events)
}
