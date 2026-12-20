package operations

import (
	"strings"
	"testing"
)

func TestRemoteOptions(t *testing.T) {
	hash := strings.Repeat("a", 64)
	options := []Choice{{"restart", "web"}, {"backup", "files"}, {"restore", "files"}, {"agent", hash}}
	for _, j := range []Job{{Action: "restart", Target: "web"}, {Action: "restore", Target: "files", Digest: hash}, {Action: "agent", Target: hash}} {
		if !j.Allowed(options) {
			t.Fatal("legitimate selection rejected")
		}
	}
	for _, j := range []Job{{Action: "restart", Target: "files"}, {Action: "backup", Target: "/etc"}, {Action: "restore", Target: "files"}, {Action: "agent", Target: "https://example.invalid"}, {Action: "backup", Target: "files", Digest: hash}, {Action: "shell", Target: "web"}} {
		if j.Allowed(options) {
			t.Fatal("operation outside policy accepted")
		}
	}
	if (Result{Reason: "unexpected output\n"}).Safe() || (Result{Impact: &Impact{Sites: []string{"https://example.invalid?secret"}}}).Safe() {
		t.Fatal("invalid report accepted")
	}
}
