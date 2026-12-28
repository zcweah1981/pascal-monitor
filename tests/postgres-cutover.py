"""Used only by postgres-cutover.sh in a network-isolated, disposable container."""
from contextlib import contextmanager
import http.cookiejar
import json
import os
from pathlib import Path
import secrets
import ssl
import subprocess
import tempfile
import time
import urllib.request


def server(db, operation, *opts):
    binary = "/old" if db == "source" else "/new"
    state = ["-state", db]
    if db != "sqlite":
        state.extend(["-postgres-file", "/config/" + db])
    return [binary, operation, *state, *opts]


def backup(db, name):
    subprocess.run(server(db, "backup", "-backup", name), check=True)


def restore(name, db, reject=False):
    result = subprocess.run(server(db, "restore", "-backup", name), capture_output=True)
    assert result.returncode == int(reject), (name, db, result.returncode)


def compare(a, b, expected=True):
    cmd = ["/new", "compare", "-state", ".", "-backup", a, "-against", b]
    p = subprocess.run(cmd, stdout=subprocess.PIPE)
    assert p.returncode in (0, 2), (a, b, p.returncode)
    report = json.loads(p.stdout)
    print(a, b, "tables", report["Tables"], "diff", report["Changes"])
    assert not report["KeyChanged"] and not report["NotificationsChanged"]
    assert report["Equal"] is expected and p.returncode == (0 if expected else 2)
    return report["Changes"]


@contextmanager
def active(db, code=""):
    client = urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
        urllib.request.HTTPSHandler(context=ssl.create_default_context(cafile="/config/cert")),
    )
    url = "https://127.0.0.1:9443"
    proc = subprocess.Popen(server(db, "serve", "-cert", "/config/cert", "-key", "/config/key"))

    def post(op, **args):
        req = urllib.request.Request(url + "/api/console/v1/" + op,
                                     json.dumps({"space": space, **args}).encode(),
                                     {"Content-Type": "application/json", "X-Pascal": "console"})
        with client.open(req, timeout=10) as response:
            return json.load(response)

    try:
        for _ in range(60):
            assert proc.poll() is None
            try:
                with client.open(url + "/ready", timeout=2) as r:
                    assert json.load(r)["status"] == "ready"
                break
            except OSError:
                time.sleep(.2)
        else:
            raise RuntimeError("readiness")
        space = ""
        post("login", name="admin", password=password, code=code)
        space = post("overview")["Space"]
        yield post
        post("logout")
    finally:
        proc.terminate()
        proc.wait(timeout=12)


def receipt(token, outcome):
    run = int(time.time())
    for event in ("start", outcome):
        req = urllib.request.Request("https://127.0.0.1:9443/api/pascal/v1/receipt",
                                     json.dumps({"event": event, "run": run}).encode(),
                                     {"Content-Type": "application/json", "Authorization": "Bearer " + token})
        with urllib.request.urlopen(req, context=ssl.create_default_context(cafile="/config/cert"), timeout=8) as r:
            assert r.status == 200


def incidents(post):
    return post("catalog", operation="daily")["Catalog"]["events"]


def catalog(post):
    data = post("catalog", operation="daily")["Catalog"]
    return {p["title"]: p["id"] for p in data.get("projects") or []}, data["generation"]


def add(post, title):
    before, generation = catalog(post)
    post("project-create", generation=generation, title=title)
    actual, _ = catalog(post)
    assert actual == {**before, title: actual[title]}
    return actual


if not __debug__ or os.getuid() == 0:
    raise SystemExit("requires non-root and assertions")
os.umask(0o077)
os.chdir(tempfile.mkdtemp(dir="/tmp"))
password = secrets.token_hex(20)
Path("source").mkdir(mode=0o700)
code = subprocess.check_output(server("source", "bootstrap", "-user", "admin", "-workspace", "Trial"),
                               text=True).strip()
with active("source", code) as post:
    first = add(post, "Studio")
    token = post("job-create", name=first["Studio"], generation=catalog(post)[1], title="Task",
                 operation="worker", revision=3600, cursor=60)["Code"]
    receipt(token, "failure")
    incident, = incidents(post)
    assert not incident["Ended"]
    backup("source", "early")
    original = add(post, "Docs")
backup("source", "frozen")
assert compare("early", "frozen", False)["projects"]["Added"] == 1
restore("frozen", "target")
restore("frozen", "target", reject=True)
backup("target", "restored")
compare("frozen", "restored")
with active("target") as post:
    restored, = incidents(post)
    assert restored["ID"] == incident["ID"] and not restored["Ended"]
    receipt(token, "success")
    recovered, = incidents(post)
    assert recovered["ID"] == incident["ID"] and recovered["Ended"]
    current, generation = catalog(post)
    assert current == original
    post("project-rename", generation=generation, name=original["Docs"], title="Manual")
    post("environment-pair", generation=catalog(post)[1], name=first["Studio"], title="Studio Test")
    upgraded = catalog(post)[0]
    assert upgraded["Manual"] == original["Docs"] and "Studio Test" in upgraded
backup("target", "after")
changes = compare("frozen", "after", False)
assert changes["project_environments"]["Added"] == 1
assert changes["projects"] == {"Added": 1, "Changed": 1, "Removed": 0}
restore("after", "sqlite")
backup("sqlite", "local")
compare("after", "local")
restore("local", "roundtrip")
backup("roundtrip", "readback")
compare("after", "readback")
with active("source") as post:
    assert catalog(post)[0] == original
    assert not incidents(post)[0]["Ended"]
    add(post, "Rollback")
backup("source", "rollback")
changes = compare("after", "rollback", False)
assert changes["project_environments"]["Removed"] == 1
assert changes["projects"] == {"Added": 1, "Changed": 1, "Removed": 1}
with active("roundtrip") as post:
    assert catalog(post)[0] == upgraded
    assert incidents(post)[0]["Ended"] == recovered["Ended"]
    add(post, "Verified")
print("PASS login, post-backup writes, environment, rename, rollback and readback")
