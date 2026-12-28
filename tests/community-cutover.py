"""Run only in a fresh private Community extraction, never against an existing service."""
import hashlib
import http.cookiejar
import json
import os
from pathlib import Path
import secrets
import socket
import sqlite3
import ssl
import subprocess
import sys
import tempfile
import time
import urllib.request


def install(*args, expect_failure=False):
    result = subprocess.run(["bash", "install.sh", *args], cwd=root.parent, stdout=subprocess.DEVNULL)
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


def verify_agents(folder, *, pair=False):
    name = "pascal-agent-linux-amd64"
    info = json.loads((root.parent / "inventory.json").read_text())
    digest, = (item["sha256"] for item in info["binaries"] if item["name"] == name)
    with client.open(url + "/downloads/" + name, timeout=10) as response:
        raw = response.read()
    assert hashlib.sha256(raw).hexdigest() == digest
    binary = folder / digest
    binary.write_bytes(raw)
    binary.chmod(0o555)
    if pair:
        identity = folder / "identity"
        identity.mkdir(mode=0o700)
        os.chown(identity, 19643, 19643)
        (folder / "cert").write_bytes((root / "tls/server.crt").read_bytes())
        (folder / "cert").chmod(0o444)
        code = post("pair", host="compat")["Code"]
    else:
        assert (folder / "cert").read_bytes() == (root / "tls/server.crt").read_bytes()
    image = (root / "install.info").read_text().split()[3]
    for agent in folder.glob("?" * 64):
        docker = ["docker", "run", "--rm", "--pull", "never", "--network", "host", "--read-only",
                  "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--user", "19643:19643",
                  "--memory", "96m", "--cpus", "0.4", "-v", f"{folder}:/test:ro",
                  "--entrypoint", "/test/" + agent.name]
        args = ["-identity", "/test/identity/device.json"]
        if pair:
            subprocess.run([*docker, "-i", "-v", f"{identity}:/test/identity", image, "pair", *args,
                            "-server", url, "-host", "compat", "-ca", "/test/cert"],
                           input=code.encode(), check=True)
        before, = post("overview")["Devices"]
        cid = subprocess.check_output([*docker, "-d", image, "connect", *args], text=True).strip()
        try:
            for _ in range(42):
                device, = post("overview")["Devices"]
                if (device["State"] == "online" and device["Heartbeat"] > before["Heartbeat"]
                        and device["Revision"] > 0 and device["Host"] == "compat"):
                    print("heartbeat and discovery", digest[:10], agent.name[:10])
                    break
                time.sleep(1)
            else:
                raise AssertionError("missing fresh heartbeat")
        finally:
            subprocess.run(["docker", "stop", "-t", "3", cid], stdout=subprocess.DEVNULL, check=True)


def check(expected, add=None, activate=False, agents=None):
    global client, space
    client = urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
        urllib.request.HTTPSHandler(context=ssl.create_default_context(cafile=root / "tls/server.crt")),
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
    if agents:
        verify_agents(agents, pair=activate)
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


def upgrade(old, agents):
    global root
    previous = old / "instance"
    if previous.exists() or previous.is_symlink() or old == Path.cwd():
        raise SystemExit("requires a separate unused old package")

    def version(directory):
        with sqlite3.connect((directory / "state/intake.sqlite").as_uri() + "?mode=ro", uri=True) as db:
            assert db.execute("pragma integrity_check").fetchone() == ("ok",)
            assert not db.execute("pragma foreign_key_check").fetchall()
            return db.execute("pragma user_version").fetchone()[0]

    def stage(reject=False):
        install("stage-upgrade", str(old), "before", expect_failure=reject)
        if reject:
            assert not root.exists()

    current = Path.cwd() / "instance"
    root = previous
    install(port)
    try:
        first = check({}, "Baseline", activate=True, agents=agents)
        assert version(previous) == 16
        install("backup", "before")
        install("verify-backup", "before")
        original = check(first, "AfterBackup")
        root = current
        stage(reject=True)
    finally:
        root = previous
        install("uninstall")
    root = current
    key = previous / "state/channels.key"
    saved = previous / "saved.key"
    key.rename(saved)
    try:
        stage(reject=True)
    finally:
        saved.rename(key)
    key_link = previous / "state/databases.json"
    key_link.symlink_to("channels.key")
    try:
        stage(reject=True)
    finally:
        key_link.unlink()
    manifest = previous / "state/manual-before/sha256.json"
    saved_manifest = manifest.read_bytes()
    try:
        manifest.write_text("{}")
        stage(reject=True)
        assert not list(Path.cwd().glob(".upgrade-*"))
    finally:
        manifest.write_bytes(saved_manifest)
    start = time.monotonic()
    stage()
    assert version(current) == 17 and version(previous) == 16
    for name in ("state/channels.key", "tls/server.crt", "tls/server.key"):
        assert (previous / name).read_bytes() == (current / name).read_bytes()
    assert not subprocess.check_output(["docker", "ps", "-aq", "--filter",
                                        "label=com.docker.compose.project=" +
                                        (current / "install.info").read_text().split()[0]])
    install("resume")
    try:
        print(f"v16 to v17 staging and startup: {time.monotonic() - start:.2f}s")
        upgraded = check(original, "NewOnly", agents=agents)
        install("stage-upgrade", str(old), "before", expect_failure=True)
        install("backup", "after")
        install("verify-backup", "after")
    finally:
        start = time.monotonic()
        install("uninstall")
    root = previous
    install("resume")
    try:
        print(f"rollback stop to ready: {time.monotonic() - start:.2f}s")
        assert version(previous) == 16
        check(original, "RollbackOnly", agents=agents)
        install("backup", "rollback")
        install("verify-backup", "rollback")
    finally:
        install("uninstall")
    root = current
    install("resume")
    try:
        check(upgraded)
        print("PASS v16/v17 separate writes, original login, post-backup changes and rollback")
    finally:
        install("uninstall")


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
if len(sys.argv) == 3 and sys.argv[1] == "--upgrade-from":
    with tempfile.TemporaryDirectory(dir=Path.cwd()) as tmp:
        Path(tmp).chmod(0o755)
        upgrade(Path(sys.argv[2]).resolve(strict=True), Path(tmp))
    sys.exit(0)
if len(sys.argv) != 1:
    raise SystemExit("usage: community-cutover.py [--upgrade-from OLD_PACKAGE]")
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
