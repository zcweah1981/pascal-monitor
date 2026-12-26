"""Verify a local candidate without executing the packaged programs."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tarfile

path = Path(sys.argv[1])
digest = hashlib.sha256(path.read_bytes()).hexdigest()
with tarfile.open(path) as tar:
    members = tar.getmembers()
    expected = {"ARCH", "README.md", "compose.template", "install.sh", "inventory.json", "pascal-server", "SHA256SUMS"}
    assert len(members) == len(expected) and {m.name for m in members} == expected
    assert all(m.isfile() for m in members)
    data = {m.name: tar.extractfile(m).read() for m in members}
checksums = data.pop("SHA256SUMS").decode().splitlines()
assert sorted(checksums) == sorted(f"{hashlib.sha256(b).hexdigest()}  {k}" for k,b in data.items())
arch = data["ARCH"].decode().strip()
assert path.name == f"pascal-community-linux-{arch}-{digest[:16]}.tar.gz"
server = json.loads(data["inventory.json"])["binaries"][0]
assert server["architecture"] == arch and server["sha256"] == hashlib.sha256(data["pascal-server"]).hexdigest()
assert b"\r" not in data["install.sh"]
template = data["compose.template"].decode()
config = template.replace("PM_PROJECT", "pm-check").replace("PM_IMAGE", "pascal-monitor/community:test").replace("PM_PORT", "29443")
model = json.loads(subprocess.check_output(["docker","compose","-p","pm-check","-f","-","config","--format","json"],input=config.encode()))
assert list(model["services"]) == ["server"]
service = model["services"]["server"]
assert service["read_only"] and service["user"] == "19643:19643" and service["cap_drop"] == ["ALL"]
assert len(service["ports"]) == 1 and service["ports"][0]["host_ip"] == "127.0.0.1"
assert service["ports"][0]["published"] == "29443"
assert {v["target"] for v in service["volumes"]} == {"/tls","/state"}
print("PASS", arch, digest)
