package intake

import (
	"context"
	"net/http"
	"os"
	"testing"
)

func TestPrivateInbox(t *testing.T) {
	c := channels{Webhook: "unix:/state/inbox/receipt.sock"}
	var got bool
	if err := c.send(context.Background(), "webhook", "example", 1, &http.Client{}, &got); err != invalid || got {
		t.Fatal("custom destination accepted a socket")
	}
	if os.Getenv("PASCAL_TEST_INBOX") != "1" {
		return
	}
	for i, msg := range []string{"Pascal Monitor · 测试通知", "告警 · example", "恢复 · example"} {
		got = false
		if err := c.send(context.Background(), "webhook", msg, int64(1+i), nil, &got); err != nil || !got {
			t.Fatal(i, err)
		}
	}
}
