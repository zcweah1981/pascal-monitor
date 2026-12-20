package operations

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

type stream struct {
	ctx context.Context
	src io.Reader
}

func (s stream) Read(p []byte) (int, error) {
	if err := s.ctx.Err(); err != nil {
		return 0, err
	}
	return s.src.Read(p)
}

func backup(ctx context.Context, p Policy, r Result) Result {
	root, err := os.OpenRoot(p.Backup[r.Target])
	if err != nil {
		return r.fail("failed", "source_unavailable")
	}
	defer root.Close()
	tmp, err := os.CreateTemp(p.State, ".pending-")
	if err != nil {
		return r.fail("failed", "output_unavailable")
	}
	defer os.Remove(tmp.Name())
	defer tmp.Close()
	sum := sha256.New()
	gz, _ := gzip.NewWriterLevel(io.MultiWriter(tmp, sum), gzip.BestSpeed)
	tarOut := tar.NewWriter(gz)
	entries := 0
	err = fs.WalkDir(root.FS(), ".", func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if path == "." {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		if !fs.ValidPath(path) || strings.Contains(path, "\\") || !info.IsDir() && !info.Mode().IsRegular() {
			return fs.ErrInvalid
		}
		entries++
		if entries > 50000 || (info.Mode().IsRegular() && info.Size() > 1<<30-r.Bytes) {
			return fs.ErrInvalid
		}
		h, err := tar.FileInfoHeader(info, "")
		if err != nil {
			return err
		}
		h.Name = path
		if err = tarOut.WriteHeader(h); err != nil {
			return err
		}
		if info.IsDir() {
			return nil
		}
		f, err := root.Open(filepath.FromSlash(path))
		if err != nil {
			return err
		}
		defer f.Close()
		current, err := f.Stat()
		if err != nil || !os.SameFile(info, current) || !current.Mode().IsRegular() {
			return fs.ErrInvalid
		}
		n, err := io.Copy(tarOut, stream{ctx, f})
		if err != nil {
			return err
		}
		final, err := f.Stat()
		if err != nil || n != info.Size() || final.Size() != n || !final.ModTime().Equal(info.ModTime()) {
			return fs.ErrInvalid
		}
		r.Files++
		r.Bytes += n
		return nil
	})
	if err != nil || tarOut.Close() != nil || gz.Close() != nil || tmp.Sync() != nil || tmp.Close() != nil {
		return r.fail("failed", "archive_incomplete")
	}
	r.Digest = hex.EncodeToString(sum.Sum(nil))
	if !matches(ctx, tmp.Name(), r.Digest) {
		return r.fail("failed", "archive_checksum_failed")
	}
	// Publish atomically without replacing even a damaged existing archive.
	dest := archiveName(p.State, r.Target, r.Digest)
	if err = os.Link(tmp.Name(), dest); err != nil {
		if os.IsExist(err) && matches(ctx, dest, r.Digest) {
			r.Status = "unchanged"
			return r
		}
		return r.fail("failed", "archive_not_published")
	}
	r.Status = "completed"
	return r
}

func archiveName(dir, target, digest string) string {
	return filepath.Join(dir, target+"-"+digest+".tar.gz")
}

func matches(ctx context.Context, path, digest string) bool {
	st, err := os.Lstat(path)
	if err != nil || !st.Mode().IsRegular() {
		return false
	}
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	sum := sha256.New()
	_, err = io.Copy(sum, stream{ctx, f})
	return err == nil && hex.EncodeToString(sum.Sum(nil)) == digest
}
