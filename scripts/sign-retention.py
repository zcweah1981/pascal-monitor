"""SIGN only. Preview by default. Keep live image and one verified rollback."""
import argparse
from collections import Counter
from pathlib import Path
import re
import sqlite3
import subprocess

ROOT = Path("/opt/pascal-monitor")
IMAGE = "pascal-monitor/server:"
SERVER = "pascal-monitor-server-1"
TAG = r"[0-9a-f]{16}"
KNOWN = {"previous.env", "previous.key", "previous-notifications.json",
         "ready", "started", "others.json"}


def require(ok):
    if not ok:
        raise SystemExit("retention precondition failed, stopped")


def version(path):
    require(path.is_file() and not path.is_symlink() and path.stat().st_size <= 64)
    match = re.fullmatch(f"PASCAL_VERSION=({TAG})\n?", path.read_text())
    require(match)
    return match[1]


def releases(root, live, mounts):
    chain = []
    seen = set()
    tag = live
    while True:
        folder = root / ("release-" + tag)
        require(not folder.is_symlink() and tag not in seen)
        if not folder.exists():
            break
        seen.add(tag)
        require(folder.is_dir() and folder.stat().st_mode & 0o077 == 0)
        files = list(folder.iterdir())
        for p in files:
            require(p.is_file() and not p.is_symlink()
                    and p.stat().st_mode & 0o077 == 0
                    and (p.name in KNOWN or re.fullmatch(r"intake\.v[1-9]\d*\.sqlite", p.name)))
        require(not any(folder == m or folder in m.parents or m in folder.parents for m in mounts))
        previous = version(folder / "previous.env")
        chain.append((tag, previous, files))
        tag = previous
    require(chain)
    # Some older releases share an identical snapshot via internal hardlinks.
    files = [p for _, _, entries in chain for p in entries]
    counts = Counter((p.stat().st_dev, p.stat().st_ino) for p in files)
    for p in files:
        stat = p.stat()
        require(counts[stat.st_dev, stat.st_ino] == stat.st_nlink)
    return chain


def verify(chain):
    _, _, files = chain[0]
    folder = files[0].parent
    require({"previous.key", "started", "ready"} <= {p.name for p in files})
    require((folder / "previous.key").stat().st_size == 32)
    require(int((folder / "ready").read_text()) >= int((folder / "started").read_text()) > 0)
    db, = [p for p in files if p.suffix == ".sqlite"]
    conn = sqlite3.connect(db.as_uri() + "?mode=ro&immutable=1", uri=True)
    try:
        require(conn.execute("pragma quick_check").fetchall() == [("ok",)])
        require(conn.execute("pragma user_version").fetchone()[0] == int(db.suffixes[0][2:]))
    finally:
        conn.close()


def run(*args):
    return subprocess.check_output(args, text=True).strip()


def inspect():
    live = version(ROOT / ".env")
    running = run("docker", "inspect", "-f", "{{.State.Running}} {{.Config.Image}} {{.Image}}", SERVER)
    require(running == "true " + IMAGE + live + " " +
            run("docker", "image", "inspect", "-f", "{{.Id}}", IMAGE + live))
    containers = run("docker", "ps", "-aq").split()
    refs = run("docker", "inspect", "-f", "{{.Image}} {{.Config.Image}}", *containers).split()
    paths = run("docker", "inspect", "-f", "{{range .Mounts}}{{println .Source}}{{end}}", *containers)
    paths += "\n" + run("findmnt", "-rn", "-o", "TARGET")
    mounts = [Path(s) for s in paths.splitlines() if s.startswith(str(ROOT))]
    chain = releases(ROOT, live, mounts)
    verify(chain)
    rollback = chain[0][1]
    images = dict(line.split() for line in run("docker", "image", "ls", "--no-trunc",
                  "--format", "{{.Tag}} {{.ID}}", IMAGE[:-1]).splitlines())
    require(rollback in images and live in images and rollback != live)
    # Only tagged Pascal server images proven to belong to this release chain.
    old = sorted({prev for _, prev, _ in chain[1:] if prev in images} - {live, rollback})
    require(all(images[t] not in refs and IMAGE+t not in refs for t in old))
    return live, rollback, chain[1:], old


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", metavar="LIVE_TAG")
    args = parser.parse_args()
    require(Path.cwd() == ROOT and ROOT.resolve() == ROOT)
    live, rollback, folders, old = inspect()
    print("live", live, "rollback", rollback, "obsolete releases", len(folders),
          "bytes", sum(p.stat().st_size for _, _, files in folders for p in files),
          "image tags", len(old), flush=True)
    if args.apply is None:
        return
    require(args.apply == live)
    # Process oldest first. A partial run leaves a traversable prefix.
    for tag, prev, files in reversed(folders):
        require(version(ROOT / ".env") == live)
        if prev in old:
            run("docker", "image", "rm", "--no-prune", IMAGE + prev)
        for p in sorted(files, key=lambda p: p.name == "previous.env"):
            p.unlink()
        (ROOT / ("release-" + tag)).rmdir()
    require(inspect() == (live, rollback, [], []))
    print("verified one rollback")


if __name__ == "__main__":
    main()
