"""Verify a local candidate without executing the packaged programs."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tarfile

if not __debug__:
    raise SystemExit("run with assertions enabled")
path = Path(sys.argv[1])
digest = hashlib.sha256(path.read_bytes()).hexdigest()
with tarfile.open(path) as tar:
    members = tar.getmembers()
    expected = {"ARCH", "README.md", "LICENSE", "THIRD-PARTY-NOTICES.txt", "compose.template", "install.sh", "inventory.json", "pascal-server", "SHA256SUMS"}
    assert len(members) == len(expected) and {m.name for m in members} == expected
    for entry in members:
        assert entry.isfile() and entry.uid == entry.gid == 0
        assert entry.mode == (0o755 if entry.name in {"install.sh", "pascal-server"} else 0o644)
        assert not entry.pax_headers and 0 < entry.size < 128 * 1024 * 1024
    data = {m.name: tar.extractfile(m).read() for m in members}
checksums = data.pop("SHA256SUMS").decode().splitlines()
assert sorted(checksums) == sorted(f"{hashlib.sha256(b).hexdigest()}  {k}" for k,b in data.items())
arch = data["ARCH"].decode().strip()
assert path.name == f"pascal-community-linux-{arch}-{digest[:16]}.tar.gz"
assert arch in ("amd64", "arm64")


def check_elf(binary, target):
    assert binary[:6] == b"\x7fELF\x02\x01"
    assert int.from_bytes(binary[18:20], "little") == {"amd64": 62, "arm64": 183}[target]


check_elf(data["pascal-server"], arch)
server, *agents = json.loads(data["inventory.json"])["binaries"]
assert {a["architecture"] for a in agents} == {"amd64", "arm64"} and len(agents) == 2
for agent in agents:
    target = agent["architecture"]
    name = "pascal-agent-linux-" + target
    assert agent["name"] == name
    executable = data["pascal-server"]
    offset = 0
    while True:
        offset = executable.find(b"\x7fELF\x02\x01", offset + 1)
        assert offset > 0, f"missing embedded {name}"
        payload = memoryview(executable)[offset:offset + agent["bytes"]]
        if len(payload) == agent["bytes"] and hashlib.sha256(payload).hexdigest() == agent["sha256"]:
            check_elf(payload, target)
            break
assert server["architecture"] == arch and server["sha256"] == hashlib.sha256(data["pascal-server"]).hexdigest()
assert b"\r" not in data["install.sh"]
template = data["compose.template"].decode()
config = template.replace("PM_PROJECT", "pm-check").replace("PM_IMAGE", "pascal-monitor/community:test").replace("PM_PORT", "29443")
model = json.loads(subprocess.check_output(["docker","compose","-p","pm-check","-f","-","config","--format","json"],input=config.encode()))
assert list(model["services"]) == ["server"]
service = model["services"]["server"]
assert service["image"] == "pascal-monitor/community:test" and service["pull_policy"] == "never"
assert not any(service.get(k) for k in ("privileged", "cap_add", "devices", "environment", "env_file", "network_mode", "pid"))
assert service["security_opt"] == ["no-new-privileges:true"]
assert service["read_only"] and service["user"] == "19643:19643" and service["cap_drop"] == ["ALL"]
assert len(service["ports"]) == 1 and service["ports"][0]["host_ip"] == "127.0.0.1"
assert service["ports"][0]["published"] == "29443"
volumes = service["volumes"]
assert len(volumes) == 2 and {v["target"] for v in volumes} == {"/tls", "/state"}
for v in volumes:
    assert v["type"] == "bind" and Path(v["source"]) == Path.cwd() / v["target"][1:]
    assert bool(v.get("read_only")) == (v["target"] == "/tls")
print("PASS", arch, digest)
