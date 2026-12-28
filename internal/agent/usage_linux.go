package agent

import (
	"context"
	"io"
	"os"
	"regexp"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

func MeasureDisk(ctx context.Context, full bool) *DiskUsage {
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	u := &DiskUsage{At: time.Now().Unix()}
	if raw, e := dockerRead(ctx, "/run/docker.sock", "/system/df"); e == nil {
		u.dockerUsage(raw)
	}
	if full {
		u.SystemLogs = treeBytes(ctx, "/var/log", nil)
		u.SystemCache = treeBytes(ctx, "/var/cache", nil)
		var largest int64
		u.Logs = treeBytes(ctx, "/var/lib/docker/containers", &largest)
		if u.Logs != nil {
			if u.Review == nil {
				u.Review = &DiskReview{}
			}
			u.Review.LargestLog = &largest
		}
	}
	return u
}

var idDir = regexp.MustCompile("^[a-f0-9]{64}$")
var jsonLog = regexp.MustCompile("^[a-f0-9]{64}-json[.]log([.][0-9]+([.]gz)?)?$")

// Bounded metadata traversal, never open files or follow symbolic links.
func treeBytes(ctx context.Context, path string, largest *int64) *int64 {
	dockerLogs := largest != nil
	st, e := os.Lstat(path)
	if e != nil || !st.IsDir() {
		return nil
	}
	root, e := os.Open(path)
	if e != nil {
		return nil
	}
	defer root.Close()
	info, e := root.Stat()
	if e != nil {
		return nil
	}
	dev := info.Sys().(*syscall.Stat_t).Dev
	seen := map[uint64]bool{}
	var total int64
	left := 20000
	var walk func(*os.File, int) bool
	walk = func(dir *os.File, depth int) bool {
		if depth > 16 {
			return false
		}
		for ctx.Err() == nil {
			list, err := dir.ReadDir(128)
			if err == io.EOF {
				return true
			}
			if err != nil {
				return false
			}
			for _, item := range list {
				left--
				if left < 0 {
					return false
				}
				name := item.Name()
				if dockerLogs && (depth == 0 && !idDir.MatchString(name) || depth == 1 && !jsonLog.MatchString(name)) {
					continue
				}
				var st unix.Stat_t
				// fstatat on the directory descriptor avoids reopening parent paths.
				if unix.Fstatat(int(dir.Fd()), name, &st, unix.AT_SYMLINK_NOFOLLOW) != nil {
					return false
				}
				if st.Dev != dev {
					continue
				}
				switch st.Mode & syscall.S_IFMT {
				case syscall.S_IFDIR:
					if dockerLogs && depth > 0 {
						continue
					}
					fd, e := syscall.Openat(int(dir.Fd()), name, syscall.O_RDONLY|syscall.O_DIRECTORY|syscall.O_NOFOLLOW|syscall.O_CLOEXEC, 0)
					if e != nil {
						return false
					}
					sub := os.NewFile(uintptr(fd), name)
					ok := walk(sub, depth+1)
					sub.Close()
					if !ok {
						return false
					}
				case syscall.S_IFREG:
					if dockerLogs && len(name) == 64+len("-json.log") {
						*largest = max(*largest, st.Blocks*512)
					}
					if !seen[st.Ino] {
						total += st.Blocks * 512
						seen[st.Ino] = true
					}
				}
			}
		}
		return false
	}
	if !walk(root, 0) {
		return nil
	}
	return &total
}
