package operations

import (
	"archive/tar"
	"bufio"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// Preview and extraction enforce the same format. Only accept entries produced
// by backup: parent first, no links, no duplicate paths or special files.
func readArchive(ctx context.Context, p Policy, r *Result, root *os.Root) bool {
	file := archiveName(p.State, r.Target, r.Digest)
	if !plainPath(file, false) {
		return false
	}
	f, err := os.Open(file)
	if err != nil {
		return false
	}
	defer f.Close()
	sum := sha256.New()
	buf := bufio.NewReader(io.TeeReader(stream{ctx, f}, sum))
	gz, err := gzip.NewReader(buf)
	if err != nil {
		return false
	}
	defer gz.Close()
	gz.Multistream(false)
	limited := &io.LimitedReader{R: gz, N: 1<<30 + 128<<20}
	tr := tar.NewReader(limited)
	seen := map[string]bool{".": true}
	r.Files, r.Bytes = 0, 0
	for {
		before := limited.N
		h, err := tr.Next()
		if err == io.EOF {
			// archive/tar also accepts a missing trailer. Our writer emits two blocks.
			if before-limited.N < 1024 {
				return false
			}
			break
		}
		if err != nil || len(seen) > 50000 || !fs.ValidPath(h.Name) || strings.Contains(h.Name, "\\") || !seen[path.Dir(h.Name)] || h.Size < 0 || h.Size > 1<<30-r.Bytes || h.Linkname != "" {
			return false
		}
		if _, ok := seen[h.Name]; ok {
			return false
		}
		local, err := filepath.Localize(h.Name)
		if err != nil {
			return false
		}
		seen[h.Name] = h.Typeflag == tar.TypeDir
		switch h.Typeflag {
		case tar.TypeDir:
			if h.Size != 0 || root != nil && root.Mkdir(local, 0700) != nil {
				return false
			}
		case tar.TypeReg:
			if root == nil {
				if n, err := io.Copy(io.Discard, tr); err != nil || n != h.Size {
					return false
				}
			} else if !extractFile(ctx, root, local, tr, h.Size) {
				return false
			}
			r.Bytes += h.Size
			r.Files++
		default:
			return false
		}
	}
	// Require complete tar end markers, gzip trailer and no concatenated data.
	var tail [1]byte
	n, err := gz.Read(tail[:])
	if n != 0 || err != io.EOF || limited.N == 0 || ctx.Err() != nil {
		return false
	}
	_, err = buf.Peek(1)
	return err == io.EOF && hex.EncodeToString(sum.Sum(nil)) == r.Digest
}

func extractFile(ctx context.Context, root *os.Root, name string, tr io.Reader, size int64) bool {
	f, err := root.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0600)
	if err != nil {
		return false
	}
	sum := sha256.New()
	n, err := io.Copy(io.MultiWriter(f, sum), stream{ctx, tr})
	if err != nil || n != size || f.Sync() != nil {
		f.Close()
		return false
	}
	want := hex.EncodeToString(sum.Sum(nil))
	if _, err = f.Seek(0, io.SeekStart); err != nil {
		f.Close()
		return false
	}
	sum.Reset()
	_, err = io.Copy(sum, stream{ctx, f})
	return f.Close() == nil && err == nil && hex.EncodeToString(sum.Sum(nil)) == want
}

func restore(ctx context.Context, p Policy, r Result) Result {
	dir, err := os.MkdirTemp(p.State, "restore-"+r.Target+"-")
	if err != nil {
		return r.fail("failed", "output_unavailable")
	}
	root, err := os.OpenRoot(dir)
	if err == nil {
		ok := readArchive(ctx, p, &r, root)
		if root.Close() == nil && ok {
			r.Status = "completed"
			r.Output = filepath.Base(dir)
			return r
		}
	}
	if os.RemoveAll(dir) != nil {
		r.Output = filepath.Base(dir)
		return r.fail("uncertain", "restore_cleanup_failed")
	}
	return r.fail("failed", "restore_incomplete")
}
