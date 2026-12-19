package agent

import (
	"os"
	"syscall"
	"time"
)

// Sample reads the current Linux namespace. No per-process files are opened.
func Sample() (Metrics, []string) {
	return sample(os.ReadFile, rootCapacity, time.Sleep)
}

func rootCapacity() (Capacity, error) {
	var s syscall.Statfs_t
	if err := syscall.Statfs("/", &s); err != nil {
		return Capacity{}, err
	}
	return Capacity{s.Blocks * uint64(s.Bsize), s.Bavail * uint64(s.Bsize)}, nil
}
