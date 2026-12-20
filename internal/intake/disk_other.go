//go:build !linux

package intake

func availableBytes(string) (int64, bool) { return 0, false }
