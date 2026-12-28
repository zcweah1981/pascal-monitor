"""Hold new IPv4 connections to the dedicated Pascal origin during Compose replacement.

Use only on the single IPv4 Docker origin. No TLS termination, request logging,
request replay, second database writer or change to the shared proxy.
"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
import select
import socket
import subprocess
import time

PORT = 19443
TABLE = "pascal_handoff"


def verify_trust(pid):
    """Check the actual isolated image before the production handoff."""
    bundle = Path("/etc/ssl/certs/ca-certificates.crt")
    if int(pid) < 2 or not bundle.is_file():
        raise RuntimeError("missing server trust bundle")
    expected = bundle.read_bytes()
    packed = Path("/proc") / str(int(pid)) / "root" / bundle.relative_to("/")
    if (b"BEGIN CERTIFICATE" not in expected or not packed.is_file()
            or not packed.stat().st_mode & 0o004 or packed.read_bytes() != expected):
        raise RuntimeError("image trust bundle missing, unreadable or outdated")


def nft(commands):
    subprocess.run(["nft", "-f", "-"], input=commands, text=True, check=True)


def forward(client):
    with client, socket.create_connection(("127.0.0.1", PORT), 3) as backend:
        client.settimeout(10)
        backend.settimeout(10)
        until = time.monotonic() + 70
        while time.monotonic() < until:
            ready, _, _ = select.select([client, backend], [], [], 10)
            if not ready:
                return
            for src in ready:
                data = src.recv(65536)
                if not data:
                    return
                (backend if src is client else client).sendall(data)


@contextmanager
def hold():
    # Bind before installing the guard. Direct connections to the temporary
    # port are blocked. Only new connections to the original port are queued.
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("0.0.0.0", 0))
        temporary = listener.getsockname()[1]
        nft(f"""create table ip {TABLE}
add set ip {TABLE} origin {{ type inet_service; flags timeout; }}
add chain ip {TABLE} guard {{ type filter hook input priority -20; policy accept; }}
add rule ip {TABLE} guard tcp dport {temporary} ct original proto-dst != {PORT} drop
add chain ip {TABLE} incoming {{ type nat hook prerouting priority -110; policy accept; }}
add rule ip {TABLE} incoming fib daddr type local tcp dport @origin redirect to :{temporary}
add chain ip {TABLE} local {{ type nat hook output priority -110; policy accept; }}
add rule ip {TABLE} local ip daddr != 127.0.0.1 fib daddr type local tcp dport @origin redirect to :{temporary}
""")
        try:
            listener.listen(128)
            nft(f"add element ip {TABLE} origin {{ {PORT} timeout 20s }}\n")
            try:
                yield
            finally:
                nft(f"flush set ip {TABLE} origin\n")
                pending = []
                with ThreadPoolExecutor(max_workers=32) as workers:
                    while len(pending) < 128 and select.select([listener], [], [], .25)[0]:
                        conn, _ = listener.accept()
                        pending.append(workers.submit(forward, conn))
                    listener.close()
                    print("held", len(pending), flush=True)
                print("relay errors", sum(f.exception() is not None for f in pending))
        finally:
            listener.close()
            nft(f"delete table ip {TABLE}\n")
