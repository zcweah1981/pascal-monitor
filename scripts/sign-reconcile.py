"""Reconcile one local inbox recovery. Run from the SIGN installation directory."""
import argparse
import datetime
import json
import sqlite3
import time
from pathlib import Path


def require(ok):
    if not ok:
        raise SystemExit("拒绝对账，投递状态、渠道或收件证据不匹配")


def reconcile(space, number, created, apply):
    conf = json.loads(Path("state/notifications.json").read_text())
    require(conf.get(space, {}).get("Webhook") == "unix:/state/inbox/receipt.sock")
    folder = Path("receipts")
    require(not folder.is_symlink() and not folder.stat().st_mode & 0o022)
    hits = []
    for name in ("receipts", "receipts.1"):
        path = folder / name
        require(not path.is_symlink())
        if name.endswith(".1") and not path.exists():
            continue
        require(path.is_file() and not path.stat().st_mode & 0o077 and
                path.stat().st_uid == folder.stat().st_uid)
        for line in path.read_text().splitlines():
            stamp, ident, kind = line.split()
            if ident == str(number):
                require(kind == "recovery")
                dt = datetime.datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%SZ")
                hits.append(int(dt.replace(tzinfo=datetime.timezone.utc).timestamp()))
    require(len(hits) == 1 and created <= hits[0] <= min(created + 10, time.time()))
    guard = """ WHERE id=? AND space=? AND created=? AND channel='webhook'
        AND status='uncertain' AND attempts=1 AND receipt=0 AND accepted=0
        AND body LIKE '恢复 · %' AND cluster<>''
        AND NOT EXISTS(SELECT 1 FROM destinations WHERE space=? AND channel='webhook')"""
    args = (number, space, created, space)
    mode = "rw" if apply else "ro"
    db = sqlite3.connect("file:state/intake.sqlite?mode=" + mode, uri=True, timeout=0.2)
    try:
        with db:
            require(db.execute("SELECT id FROM deliveries" + guard, args).fetchall() == [(number,)])
            if apply:
                result = db.execute("UPDATE deliveries SET status='sent',receipt=1,accepted=?" +
                                    guard, (hits[0], *args))
                require(result.rowcount == 1)
                db.execute("INSERT INTO audit(at,actor,space,action,target) VALUES(?,?,?,?,?)",
                           (int(time.time()), "local", space, "reconcile-recovery",
                            f"#{number} · 原待核对 · 本地接收端已记录恢复通知 · 未重发"))
    finally:
        db.close()
    print("已对账" if apply else "仅预览", number, "recovery", hits[0])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("space")
    parser.add_argument("number", type=int)
    parser.add_argument("created", type=int)
    parser.add_argument("--apply", action="store_true")
    options = parser.parse_args()
    reconcile(options.space, options.number, options.created, options.apply)
