package intake

import (
	"database/sql"
	"encoding/json"
	"regexp"
	"time"

	"github.com/zcweah1981/pascal-monitor/internal/discovery"
)

const fleetSchema = `
CREATE TABLE host_profiles(
 space TEXT NOT NULL REFERENCES spaces(id),host TEXT NOT NULL,group_name TEXT NOT NULL,tags TEXT NOT NULL,
 PRIMARY KEY(space,host));
`

type hostPair struct {
	Host, Code string
	Expires    int64
}

var hostLabel = regexp.MustCompile(`^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,23}$`)

// All hosts must qualify before a batch can commit. Each pairing stays single-use.
func (o *overview) hostBatch(tx *sql.Tx, op string, in input, at time.Time) error {
	if len(in.Hosts) == 0 || len(in.Hosts) > 20 || len(in.Tags) > 8 || in.Group != "" && !hostLabel.MatchString(in.Group) {
		return badBody
	}
	labels := map[string]bool{}
	for _, tag := range in.Tags {
		if !hostLabel.MatchString(tag) || labels[tag] {
			return badBody
		}
		labels[tag] = true
	}
	if in.Tags == nil {
		in.Tags = []string{}
	}
	tags, err := json.Marshal(in.Tags)
	if err != nil {
		return err
	}
	seen := map[string]bool{}
	for _, host := range in.Hosts {
		if !discovery.ValidIdentifier(host) || seen[host] {
			return badBody
		}
		seen[host] = true
		var exists bool
		err = tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM devices WHERE workspace=? AND host=?)
   OR EXISTS(SELECT 1 FROM invitations WHERE workspace=? AND host=? AND expires>?)`, o.Space, host, o.Space, host, at.Unix()).Scan(&exists)
		if err != nil {
			return err
		}
		if exists == (op == "pair-hosts") {
			return conflict
		}
		if op == "pair-hosts" {
			code, e := issueCode(tx, o.Space, host, o.User, at)
			if e != nil {
				return e
			}
			o.Pairs = append(o.Pairs, hostPair{host, code, at.Add(5 * time.Minute).Unix()})
		}
		if _, err = tx.Exec(`INSERT INTO host_profiles VALUES(?,?,?,?) ON CONFLICT(space,host)
   DO UPDATE SET group_name=excluded.group_name,tags=excluded.tags`, o.Space, host, in.Group, string(tags)); err != nil {
			return err
		}
		if err = audit(tx, at.Unix(), o.User, o.Space, op, host); err != nil {
			return err
		}
	}
	return nil
}
