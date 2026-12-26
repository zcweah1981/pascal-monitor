"""Run only in a fresh private Community extraction, never against an existing service."""
import http.cookiejar
import json
import os
from pathlib import Path
import secrets
import socket
import sqlite3
import ssl
import subprocess
import time
import urllib.request


def install(*args, expect_failure=False):
    result = subprocess.run(["bash", "install.sh", *args], stdout=subprocess.DEVNULL)
    if (result.returncode == 0) == expect_failure:
        raise RuntimeError(f"unexpected installer result for {args[0]}")


def post(op, **body):
    request = urllib.request.Request(
        url + "/api/console/v1/" + op,
        json.dumps({"space": space, **body}).encode(),
        {"Content-Type": "application/json", "X-Pascal": "console"},
    )
    with client.open(request, timeout=10) as response:
        return json.load(response)


def projects():
    catalog = post("catalog", operation="daily")["Catalog"]
    return {p["title"]: p["id"] for p in catalog.get("projects") or []}, catalog["generation"]


def check(expected, add=None, activate=False):
    global client, space
    client = urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
        urllib.request.HTTPSHandler(context=ssl.create_default_context(cafile="instance/tls/server.crt")),
    )
    space = ""
    code = root / "owner.code"
    post("login", name="admin", password=password, code=code.read_text().strip() if activate else "")
    if activate:
        code.unlink()
    space = post("overview")["Space"]
    current, generation = projects()
    assert current == expected
    if add:
        post("project-create", generation=generation, title=add)
        current, _ = projects()
        assert current == {**expected, add: current[add]}
    post("logout")
    return current


def switch(source, keep):
    start = time.monotonic()
    install("uninstall")
    assert not (root / keep).exists()
    state.rename(root / keep)
    (root / source).rename(state)
    install("resume")
    print(f"{source} stop to ready: {time.monotonic() - start:.2f}s")


os.umask(0o077)
root = Path("instance")
state = root / "state"
if not __debug__ or root.exists() or root.is_symlink() or not Path("install.sh").is_file():
    raise SystemExit("requires an unused package directory and enabled assertions")
with socket.socket() as sock:
    sock.bind(("127.0.0.1", 0))
    port = str(sock.getsockname()[1])
url = "https://127.0.0.1:" + port
password = secrets.token_hex(24)
install(port)
try:
    baseline = check({}, "Baseline", activate=True)
    install("backup", "before")
    install("restore-copy", "before")
    original = check(baseline, "OriginalOnly")
    install("uninstall")
    key = state / "channels.key"
    saved = root / "saved.key"
    key.rename(saved)
    try:
        install("resume", expect_failure=True)
    finally:
        saved.rename(key)
    install("resume")
    check(original)
    switch("restored-manual-before", "original")
    recovered = check(baseline, "RecoveredOnly")
    install("backup", "after")
    install("verify-backup", "after")
    switch("original", "recovered")
    check(original, "AfterRollback")
    with sqlite3.connect("file:instance/recovered/manual-after/intake.sqlite?immutable=1", uri=True) as db:
        assert dict(db.execute("SELECT title,id FROM projects")) == recovered
    install("backup", "rollback")
    install("verify-backup", "rollback")
    print("PASS independent writes, restored login, rollback, retained recovery snapshot")
finally:
    install("uninstall")
