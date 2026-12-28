package intake

import "testing"

func TestDiscoveryFirstBatch(t *testing.T) {
	db := fleetStore(t)
	in := input{Space: "a", Sites: []webSelection{{Target: "https://shop.example", Title: "Shop"}, {Target: "https://test.shop.example", Title: "Shop test"}}}
	for _, last := range []webSelection{{Target: "https://shop.example", Title: "Other"}, {Target: "https://test.example", Name: "unknown"}, {Target: "https://test.example", Title: "Supabase"}} {
		bad := in
		bad.Sites = []webSelection{in.Sites[0], last}
		if _, e := db.manage("web-preview", "admin", bad); e == nil {
			t.Fatal("invalid batch accepted")
		}
	}
	o, e := db.manage("web-preview", "admin", in)
	if e != nil || len(o.Plan.Edges) != 6 {
		t.Fatal(e)
	}
	scanCount(t, db, 0, "SELECT count(*) FROM projects")
	scanCount(t, db, 0, "SELECT count(*) FROM checks")
	ticket := input{Space: "a", PreviewID: o.Plan.ID}
	if _, e = db.manage("web-confirm", "viewer", ticket); e == nil {
		t.Fatal("viewer")
	}
	for range 2 {
		if _, e = db.manage("web-confirm", "admin", ticket); e != nil {
			t.Fatal(e)
		}
	}
	scanCount(t, db, 2, "SELECT count(*) FROM projects")
	scanCount(t, db, 6, "SELECT count(*) FROM checks")
	scanCount(t, db, 6, "SELECT count(*) FROM dependencies")
}

func TestDiscoveryHostedAtomic(t *testing.T) {
	db := fleetStore(t)
	db.channelKey = make([]byte, 32)
	db.hostingClient.Transport = &platformTransport{t: t, status: 200}
	in := input{Space: "a", Title: "Pine", Target: "pine", Operation: "production", Access: &hostedAccess{Provider: "vercel", Scope: "team", Token: "test-fixture"}}
	preview, err := db.manage("hosted-preview", "admin", in)
	if err != nil || preview.Hosted.Digest == "" {
		t.Fatal(err)
	}
	for _, target := range []string{"https://other.example", "https://pine.example"} {
		plan, err := db.manage("web-preview", "admin", input{Space: "a", Title: in.Title, Target: target})
		if err != nil {
			t.Fatal(err)
		}
		in.PreviewID = plan.Plan.ID
		in.Digest = "outdated"
		if _, err = db.manage("hosted-bind", "admin", in); err != conflict {
			t.Fatal("stale", err)
		}
		in.Digest = preview.Hosted.Digest
		_, err = db.manage("hosted-bind", "admin", in)
		if target == "https://other.example" {
			if err != conflict {
				t.Fatal("unrelated", err)
			}
			scanCount(t, db, 0, "SELECT count(*) FROM hosted_apps")
			scanCount(t, db, 0, "SELECT count(*) FROM checks")
			scanCount(t, db, 0, "SELECT count(*) FROM projects")
		} else if err != nil {
			t.Fatal(err)
		}
	}
	scanCount(t, db, 1, "SELECT count(*) FROM projects")
	scanCount(t, db, 4, "SELECT count(*) FROM checks")
	scanCount(t, db, 1, "SELECT count(*) FROM hosted_apps")
	scanCount(t, db, 1, "SELECT count(*) FROM topology_versions WHERE until IS NULL")
}
