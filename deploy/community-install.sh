#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")"
[[ $EUID == 0 && $(uname -s) == Linux ]] || { echo '请在 Linux 上以 root 安装。' >&2; exit 1; }
[[ $(stat -c %u:%a .) == 0:700 ]] || { echo "Use a private root-owned directory (0700)." >&2; exit 1; }
sha256sum --check --strict SHA256SUMS
case "$(uname -m):$(cat ARCH)" in
  x86_64:amd64|aarch64:arm64) ;;
  *) echo '安装包与主机架构不一致。' >&2; exit 1 ;;
esac
port=${1:-19443}
[[ $# -le 1 && $port =~ ^[1-9][0-9]{3,4}$ && $port -ge 1024 && $port -le 65535 ]] || exit 2
for tool in tar curl openssl docker; do command -v "$tool" >/dev/null; done
docker compose version >/dev/null
[[ -s /etc/ssl/certs/ca-certificates.crt ]]
# Create a new instance only. Existing data or owner credentials must never be overwritten.
mkdir -m 700 instance
project="pm-community-$(openssl rand -hex 8)"
image="pascal-monitor/community:${project#pm-community-}"
sed -e "s/PM_PROJECT/$project/" -e "s|PM_IMAGE|$image|" -e "s/PM_PORT/$port/" compose.template > instance/compose.yaml
cd instance
grep -Fxq "name: $project" compose.yaml
grep -Fq "\"127.0.0.1:$port:9443\"" compose.yaml
compose() { docker compose -f compose.yaml -p "$project" "$@"; }
compose config --quiet
[[ -z $(docker image ls -q "$image") && -z $(compose ps -aq) ]]
mkdir -m 700 tls state
openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=127.0.0.1 \
  -addext 'subjectAltName=IP:127.0.0.1' -keyout tls/server.key -out tls/server.crt
chown 19643:19643 state tls tls/server.key tls/server.crt
tar -C .. -cf - pascal-server -C / etc/ssl/certs/ca-certificates.crt |
  docker import --change 'USER 19643:19643' --change 'ENTRYPOINT ["/pascal-server"]' - "$image"
trap 'compose down || true; docker image rm "$image" || true' ERR
compose up -d --no-deps --pull never server
ready() {
  curl --noproxy '*' --fail --silent --show-error --max-time 5 --cacert tls/server.crt "https://127.0.0.1:$port/ready"
}
# Docker can accept TCP before the server has started TLS on its side.
for attempt in {1..15}; do
  if ready 2>/dev/null; then break; fi
  if [[ $attempt == 15 ]]; then ready; break; fi
  sleep 1
done
compose exec -T server /pascal-server bootstrap -state /state -user admin -workspace Community </dev/null > owner.code
test -s owner.code
trap - ERR
printf '\n控制台 https://127.0.0.1:%s/  用户 admin  激活码保存在 instance/owner.code\n' "$port"
