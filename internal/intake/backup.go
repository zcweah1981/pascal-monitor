package intake

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"time"
)

var (
	errBackupCopy   = errors.New("copy SQLite")
	errBackupSpace  = errors.New("backup disk space")
	errBackupVerify = errors.New("backup verification")
)

func backupProblem(err error) string {
	switch {
	case err == nil:
		return ""
	case errors.Is(err, context.DeadlineExceeded):
		return "复制超时，请检查数据库大小与磁盘读写负载"
	case errors.Is(err, errBackupSpace):
		return "可用空间不足，请预留两份数据库和 256 MiB 空间"
	case errors.Is(err, errBackupCopy):
		return "数据库复制失败，请检查数据库占用和磁盘读写"
	case errors.Is(err, errBackupVerify):
		return "副本校验失败，请保留上一份可用备份"
	case errors.Is(err, os.ErrPermission):
		return "权限不足，请检查备份目录和文件权限"
	default:
		return "备份未完成，请检查备份目录及保留文件"
	}
}

const dayLayout = "2006-01-02"

var datedBackup = regexp.MustCompile(`^daily-\d{4}-\d{2}-\d{2}$`)

func privatePath(path string, directory bool) bool {
	st, e := os.Lstat(path)
	return e == nil && (runtime.GOOS == "windows" || st.Mode().Perm()&0077 == 0) && (directory && st.IsDir() || !directory && st.Mode().IsRegular())
}

func copyPrivate(src, dst string) error {
	if !privatePath(src, false) {
		return invalid
	}
	f, e := os.Open(src)
	if e != nil {
		return e
	}
	defer f.Close()
	g, e := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0600)
	if e != nil {
		return e
	}
	if _, e = io.Copy(g, f); e == nil {
		e = g.Sync()
	}
	err := g.Close()
	if e != nil {
		return e
	}
	return err
}

func manifest(dir string) ([]byte, error) {
	hashes := map[string]string{}
	for _, name := range []string{"intake.sqlite", "channels.key", "notifications.json"} {
		path := filepath.Join(dir, name)
		if _, e := os.Lstat(path); name == "notifications.json" && os.IsNotExist(e) {
			continue
		}
		if !privatePath(path, false) {
			return nil, invalid
		}
		f, e := os.Open(path)
		if e != nil {
			return nil, e
		}
		h := sha256.New()
		_, e = io.Copy(h, f)
		f.Close()
		if e != nil {
			return nil, e
		}
		hashes[name] = fmt.Sprintf("%x", h.Sum(nil))
	}
	return json.Marshal(hashes)
}

// Open only a freshly created private copy. Never migrate or probe the source.
func verifyCopy(dir string) error {
	db, e := Open(dir)
	if e != nil {
		return e
	}
	defer db.Close()
	if db.loadKey(dir) != nil || db.loadChannels(dir) != nil {
		return invalid
	}
	tx, e := db.Begin()
	if e != nil {
		return e
	}
	defer tx.Rollback()
	var result string
	if tx.QueryRow("pragma integrity_check").Scan(&result) != nil || result != "ok" || tx.QueryRow("pragma foreign_key_check").Scan(&result) != sql.ErrNoRows {
		return invalid
	}
	var keys [][2]string
	if e = scanRows(tx, "select space,channel from destinations", func(r *sql.Rows) error {
		var pair [2]string
		if e := r.Scan(&pair[0], &pair[1]); e != nil {
			return e
		}
		keys = append(keys, pair)
		return nil
	}); e != nil {
		return e
	}
	for _, pair := range keys {
		if _, _, e = db.destination(tx, pair[0], pair[1]); e != nil {
			return invalid
		}
	}
	return scanRows(tx, "SELECT space,id,sealed FROM hosted_apps", func(row *sql.Rows) error {
		var space, id string
		var sealed []byte
		if err := row.Scan(&space, &id, &sealed); err != nil {
			return err
		}
		_, err := db.openAccess(space, id, sealed)
		return err
	})
}

func (db *Store) Backup(ctx context.Context, dst string) error {
	return db.backup(ctx, dst, false)
}

func (db *Store) backup(ctx context.Context, dst string, automatic bool) error {
	if _, e := os.Lstat(dst); !os.IsNotExist(e) {
		return invalid
	}
	stage, e := os.MkdirTemp(filepath.Dir(dst), ".pascal-")
	if e != nil {
		return e
	}
	defer os.RemoveAll(stage)
	for _, name := range []string{"channels.key", "notifications.json"} {
		src := filepath.Join(db.dir, name)
		if _, e := os.Lstat(src); name == "notifications.json" && os.IsNotExist(e) {
			continue
		}
		if e = copyPrivate(src, filepath.Join(stage, name)); e != nil {
			return e
		}
	}
	if e = db.exportData(ctx, stage, automatic); e != nil {
		return e
	}
	if e = verifyCopy(stage); e != nil {
		return errors.Join(errBackupVerify, e)
	}
	b, e := manifest(stage)
	if e != nil {
		return e
	}
	if e = os.WriteFile(filepath.Join(stage, "sha256.json"), b, 0600); e != nil {
		return e
	}
	if _, e = os.Lstat(dst); !os.IsNotExist(e) {
		return invalid
	}
	return os.Rename(stage, dst)
}

func Restore(src, dst string) error {
	if !privatePath(src, true) || !privatePath(filepath.Join(src, "sha256.json"), false) {
		return invalid
	}
	want, e := os.ReadFile(filepath.Join(src, "sha256.json"))
	if e != nil {
		return e
	}
	if e = os.Mkdir(dst, 0700); e != nil {
		return e
	}
	done := false
	defer func() {
		if !done {
			os.RemoveAll(dst)
		}
	}()
	for _, name := range []string{"intake.sqlite", "channels.key", "notifications.json"} {
		path := filepath.Join(src, name)
		if _, e = os.Lstat(path); name == "notifications.json" && os.IsNotExist(e) {
			continue
		}
		if e = copyPrivate(path, filepath.Join(dst, name)); e != nil {
			return e
		}
	}
	got, e := manifest(dst)
	if e != nil || !bytes.Equal(got, want) {
		return invalid
	}
	if e = verifyCopy(dst); e != nil {
		return e
	}
	done = true
	return nil
}

// Check publication metadata only. Rehashing snapshots belongs to the backup job.
func backupDays(root string, today time.Time) []string {
	dir := filepath.Join(root, "backups")
	days := []string{}
	if !privatePath(dir, true) {
		return days
	}
	for offset := -6; offset <= 0; offset++ {
		date := today.AddDate(0, 0, offset).Format(dayLayout)
		path := filepath.Join(dir, "daily-"+date)
		if !privatePath(path, true) {
			continue
		}
		file := filepath.Join(path, "sha256.json")
		if !privatePath(file, false) {
			continue
		}
		st, err := os.Stat(file)
		if err != nil || st.Size() > 4096 {
			continue
		}
		raw, err := os.ReadFile(file)
		var hashes map[string]string
		if err != nil || json.Unmarshal(raw, &hashes) != nil {
			continue
		}
		valid := true
		for _, name := range []string{"intake.sqlite", "channels.key", "notifications.json"} {
			digest, ok := hashes[name]
			if name == "notifications.json" && !ok {
				continue
			}
			f := filepath.Join(path, name)
			info, err := os.Lstat(f)
			if len(digest) != 64 || err != nil || info.Size() == 0 || !privatePath(f, false) {
				valid = false
				break
			}
		}
		if valid {
			days = append(days, date)
		}
	}
	return days
}

func (db *Store) daily(ctx context.Context) error {
	dir := filepath.Join(db.dir, "backups")
	if e := os.Mkdir(dir, 0700); e != nil && !os.IsExist(e) {
		return e
	}
	if !privatePath(dir, true) {
		return invalid
	}
	now := db.now().UTC()
	dst := filepath.Join(dir, "daily-"+now.Format(dayLayout))
	if !privatePath(dst, true) {
		if db.backed.Load() == 0 {
			// A restart must not erase the last published date during a failed run.
			entries, _ := os.ReadDir(dir)
			for i := len(entries) - 1; i >= 0; i-- {
				name := entries[i].Name()
				path := filepath.Join(dir, name)
				if datedBackup.MatchString(name) && path < dst && privatePath(path, true) && privatePath(filepath.Join(path, "intake.sqlite"), false) {
					if st, e := os.Lstat(filepath.Join(path, "sha256.json")); e == nil && st.Mode().IsRegular() {
						db.backed.Store(st.ModTime().Unix())
						break
					}
				}
			}
		}
		if free, ok := availableBytes(db.dir); ok {
			size, e := db.storageBytes()
			if e != nil {
				return e
			}
			if free < size*2+(256<<20) {
				return errBackupSpace
			}
		}
		if e := db.backup(ctx, dst, true); e != nil {
			return e
		}
	}
	file := filepath.Join(dst, "sha256.json")
	if !privatePath(file, false) {
		return invalid
	}
	stamp, e := os.Stat(file)
	if e != nil {
		return e
	}
	if db.backed.Load() != stamp.ModTime().Unix() {
		want, e := os.ReadFile(file)
		got, err := manifest(dst)
		if e != nil || err != nil || !bytes.Equal(got, want) {
			return errBackupVerify
		}
		db.backed.Store(stamp.ModTime().Unix())
	}
	dirs, e := os.ReadDir(dir)
	if e != nil {
		return e
	}
	var copies []string
	for _, d := range dirs {
		path := filepath.Join(dir, d.Name())
		if _, err := time.Parse("daily-"+dayLayout, d.Name()); err != nil {
			continue
		}
		if d.IsDir() && datedBackup.MatchString(d.Name()) && path <= dst && privatePath(path, true) && privatePath(filepath.Join(path, "sha256.json"), false) {
			copies = append(copies, path)
		}
	}
	// Before pruning, verify the retained set too. A damaged copy cannot
	// displace the last usable fallback. Never partially empty a mixed folder.
	if len(copies) > 7 {
		for _, path := range copies {
			entries, err := os.ReadDir(path)
			if err != nil {
				return err
			}
			for _, entry := range entries {
				switch entry.Name() {
				case "intake.sqlite", "channels.key", "notifications.json", "sha256.json":
				default:
					return invalid
				}
			}
			select {
			case <-ctx.Done():
				return ctx.Err()
			default:
			}
			want, e := os.ReadFile(filepath.Join(path, "sha256.json"))
			got, err := manifest(path)
			if e != nil || err != nil || !bytes.Equal(got, want) {
				return invalid
			}
		}
	}
	for len(copies) > 7 {
		old := copies[0]
		copies = copies[1:]
		for _, n := range []string{"intake.sqlite", "channels.key", "notifications.json", "sha256.json"} {
			if e = os.Remove(filepath.Join(old, n)); e != nil && !os.IsNotExist(e) {
				return e
			}
		}
		if e = os.Remove(old); e != nil {
			return e
		}
	}
	return nil
}
