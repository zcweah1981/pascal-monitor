package intake

import (
	"crypto/subtle"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"io"
	"strings"
)

// Both transports respect the same maintenance and mute windows.
const deliveryDue = `d.status='pending' AND d.due<=? AND (d.cluster='' OR
 (NOT (? >= coalesce(CAST(json_extract(p.config,'$.Start') AS BIGINT),0) AND ? < coalesce(CAST(json_extract(p.config,'$.End') AS BIGINT),0)) AND NOT EXISTS (SELECT 1 FROM incidents i WHERE i.space=d.space AND i.cluster=d.cluster AND i.muted>?)))`

func validRelays(all map[string]channels) bool {
	seen := map[string]bool{}
	for _, c := range all {
		if c.RelayHash == "" {
			continue
		}
		raw, e := hex.DecodeString(c.RelayHash)
		if e != nil || len(raw) != 32 || seen[string(raw)] {
			return false
		}
		seen[string(raw)] = true
	}
	return true
}

// Only previously offered IDs in the authenticated space can be acknowledged.
func (db *Store) relay(token string, body io.Reader) (any, error) {
	space := ""
	key := digest(token)
	for id, c := range db.channels {
		h, _ := hex.DecodeString(c.RelayHash)
		if subtle.ConstantTimeCompare(h, key) == 1 {
			space = id
		}
	}
	if space == "" {
		return nil, sql.ErrNoRows
	}
	var in struct{ Ack int64 }
	d := json.NewDecoder(body)
	d.DisallowUnknownFields()
	if d.Decode(&in) != nil || d.Decode(new(any)) != io.EOF || in.Ack < 0 {
		return nil, badBody
	}
	now := db.now().Unix()
	if in.Ack > 0 {
		_, err := db.Exec("UPDATE deliveries SET status='sent',accepted=?,receipt=1 WHERE id=? AND space=? AND channel='relay' AND status='pending' AND attempts>0", now, in.Ack, space)
		if err != nil {
			return nil, err
		}
	}
	var out struct {
		ID   int64
		Kind string
	}
	var text string
	err := db.QueryRow(`UPDATE deliveries SET attempts=attempts+1,due=? WHERE id=(SELECT d.id FROM deliveries d LEFT JOIN policies p ON p.space=d.space WHERE d.space=? AND d.channel='relay' AND `+deliveryDue+` ORDER BY d.id LIMIT 1) AND status='pending' RETURNING id,body`, now+60, space, now, now, now, now).Scan(&out.ID, &text)
	if err == sql.ErrNoRows {
		return out, nil
	}
	if err != nil {
		return nil, err
	}
	out.Kind = "alert"
	if strings.HasPrefix(text, "恢复 · ") || strings.HasPrefix(text, "容量恢复 · ") {
		out.Kind = "recovery"
	} else if text == "Pascal Monitor · 测试通知" {
		out.Kind = "test"
	}
	return out, nil
}
