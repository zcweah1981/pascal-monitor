"""Build a Linux Community package using only the named files below."""
import argparse
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import tarfile
import tempfile

parser = argparse.ArgumentParser()
parser.add_argument("arch", choices=("amd64", "arm64"))
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
os.chdir(root)
build = root / ".tools" / "community"
build.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(dir=build) as tmp:
    server = Path(tmp) / "pascal-server"
    subprocess.run(["go", "build", "-trimpath", "-buildvcs=false", "-ldflags=-s -w",
                    "-o", server, "./cmd/pascal-server"], check=True,
                   env=dict(os.environ, GOOS="linux", GOARCH=args.arch, CGO_ENABLED="0"))
    inventory = subprocess.check_output(["node", "scripts/release-inventory.mjs", server])
    info = json.loads(inventory)["binaries"][0]
    if info["architecture"] != args.arch:
        raise SystemExit("unexpected target")
    compose = Path("deploy/compose.yaml").read_text(encoding="utf-8")
    for line, template in [
        ("name: pascal-monitor", "name: PM_PROJECT"),
        ("image: pascal-monitor/server:${PASCAL_VERSION:?Set PASCAL_VERSION}", "image: PM_IMAGE"),
        ('"19443:9443"', '"127.0.0.1:PM_PORT:9443"'),
    ]:
        if compose.count(line) != 1:
            raise SystemExit("review changed Compose template before packaging")
        compose = compose.replace(line, template)
    files = {
        "pascal-server": server.read_bytes(),
        "inventory.json": inventory,
        "compose.template": compose.encode(),
        "install.sh": Path("deploy/community-install.sh").read_bytes(),
        "README.md": Path("docs/community.md").read_bytes(),
        "LICENSE": Path("LICENSE").read_bytes(),
        "THIRD-PARTY-NOTICES.txt": Path("THIRD-PARTY-NOTICES.txt").read_bytes(),
        "ARCH": (args.arch + "\n").encode(),
    }

files["SHA256SUMS"] = "".join(
    f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in files.items()
).encode()
with tempfile.TemporaryFile(dir=build) as archive:
    with gzip.GzipFile(filename="", fileobj=archive, mode="wb", mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode="w|") as tar:
            for name, data in files.items():
                entry = tarfile.TarInfo(name)
                entry.size = len(data)
                entry.mode = 0o755 if name in ("pascal-server", "install.sh") else 0o644
                tar.addfile(entry, io.BytesIO(data))
    archive.seek(0)
    payload = archive.read()
digest = hashlib.sha256(payload).hexdigest()
target = build / f"pascal-community-linux-{args.arch}-{digest[:16]}.tar.gz"
if not target.exists():
    with target.open("xb") as output:
        output.write(payload)
if target.is_symlink() or hashlib.sha256(target.read_bytes()).hexdigest() != digest:
    raise SystemExit("unexpected archive at output path")
print(digest, target.relative_to(root))
