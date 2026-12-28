"""Read-only check of SIGN SQLite high-frequency samples around a release."""
import argparse
import collections
import pathlib
import sqlite3
import time

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("database", type=pathlib.Path)
parser.add_argument("--expected", type=int, required=True, help="confirmed 30-second check count")
mode = parser.add_mutually_exclusive_group(required=True)
mode.add_argument("--reserve", type=int, help="seconds needed before the next 30-second batch")
mode.add_argument("--started", type=int, help="cutover start as Unix seconds")
args = parser.parse_args()
if args.expected < 1 or (args.reserve is not None and not 1 <= args.reserve < 30):
    parser.error("check count or time budget out of range")

db = sqlite3.connect(args.database.resolve().as_uri() + "?mode=ro", uri=True, timeout=1)
deadline = time.monotonic() + 45
while True:
    now = int(time.time())
    boundary = now + 1 if args.started is None else args.started
    pairs = db.execute("""
        SELECT (SELECT max(at) FROM samples WHERE space=c.space AND resource=c.resource AND at<?),
               (SELECT min(at) FROM samples WHERE space=c.space AND resource=c.resource AND at>=?)
        FROM checks c WHERE seconds=30
    """, (boundary, boundary)).fetchall()
    if len(pairs) != args.expected or any(a is None for a, _ in pairs):
        raise SystemExit("Check count changed or previous samples missing")
    if args.started is not None:
        gaps = collections.Counter(b - a for a, b in pairs if b is not None)
        missing = len(pairs) - sum(gaps.values())
        print("interval seconds/count", dict(gaps), "missing", missing)
        if missing or max(gaps) > 40:
            raise SystemExit("Incomplete recovery or extended interval, inspect before proceeding")
        break
    ages = [now - a for a, _ in pairs]
    if min(ages) >= 1 and max(ages) <= 30 - args.reserve:
        print("latest ages/count", dict(collections.Counter(ages)))
        break
    if time.monotonic() >= deadline:
        raise SystemExit("No clear sampling window, keep the current version")
    time.sleep(0.5)
