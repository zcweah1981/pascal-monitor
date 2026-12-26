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
mode=install
case ${1:-} in
  backup|verify-backup|restore-copy)
    mode=$1
    [[ $# == 2 && $2 =~ ^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$ ]] || exit 2
    copy="manual-$2"
    ;;
  uninstall|resume) mode=$1; [[ $# == 1 ]] || exit 2 ;;
  *) port=${1:-19443}; [[ $# -le 1 ]] || exit 2 ;;
esac
for tool in tar curl openssl docker cmp; do command -v "$tool" >/dev/null; done
docker compose version >/dev/null
[[ -s /etc/ssl/certs/ca-certificates.crt ]]
digest=$(sha256sum pascal-server | cut -d' ' -f1)
location=$(pwd -P | sha256sum | cut -d' ' -f1)
if [[ $mode == install ]]; then
  project="pm-community-$(openssl rand -hex 8)"
else
  [[ ! -L instance && $(stat -c %u:%a instance) == 0:700 && -f instance/install.info && ! -L instance/install.info ]]
  read -r project port installed imageID original < instance/install.info
  [[ $original == "$location" && $installed == "$digest" && $project =~ ^pm-community-[a-f0-9]{16}$ && $imageID =~ ^sha256:[a-f0-9]{64}$ ]] ||
    { echo '请使用原安装包和原实例目录。' >&2; exit 1; }
fi
[[ $port =~ ^[1-9][0-9]{3,4}$ && $port -ge 1024 && $port -le 65535 ]] || exit 2
image="pascal-monitor/community:${project#pm-community-}"
render() {
  sed -e "s/PM_PROJECT/$project/" -e "s|PM_IMAGE|$image|" -e "s/PM_PORT/$port/" compose.template
}
if [[ $mode == install ]]; then
  mkdir -m 700 instance
  render > instance/compose.yaml
else
  [[ -f instance/compose.yaml && ! -L instance/compose.yaml ]]
  render | cmp -s - instance/compose.yaml || { echo '实例配置已变化，停止操作。' >&2; exit 1; }
fi
cd instance
compose() { docker compose --env-file /dev/null -f compose.yaml -p "$project" "$@"; }
compose config --quiet
existing=$(docker image ls --no-trunc -q "$image")
containers=$(docker ps -aq --filter "label=com.docker.compose.project=$project")
if [[ $mode != install && $mode != resume ]]; then
  [[ -z $existing || $existing == "$imageID" ]]
  if [[ -n $containers ]]; then
    [[ $containers != *$'\n'* ]]
    actual=$(docker inspect -f '{{.Image}} {{index .Config.Labels "com.docker.compose.service"}} {{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$containers")
    [[ $actual == "$imageID server $(pwd -P)" ]] || { echo '实例归属不匹配。' >&2; exit 1; }
  fi
fi
if [[ $mode == backup || $mode == verify-backup || $mode == restore-copy ]]; then
  [[ $existing == "$imageID" && -d state && ! -L state ]]
  if [[ $mode == backup ]]; then
    [[ -n $containers && ! -e state/$copy && ! -L state/$copy ]] ||
      { echo '需要运行中的原实例和未使用的备份名。' >&2; exit 1; }
    source=state
  else
    source=state/$copy
    [[ -d $source && ! -L $source ]]
  fi
  [[ -f $source/intake.sqlite && ! -L $source/intake.sqlite && -f $source/channels.key && ! -L $source/channels.key ]]
  size=$(stat -c %s "$source/intake.sqlite")
  available=$(df -B1 --output=avail . | tail -1)
  (( size > 0 && available > 2 * size + 268435456 )) || { echo '请核对数据库大小及可用空间。' >&2; exit 1; }
  if [[ $mode == backup ]]; then
    compose exec -T server /pascal-server backup -state /state -backup "/state/$copy" </dev/null
    echo "备份已保存到 instance/state/$copy，请将整份目录作为敏感数据保护。"
  else
    target="restored-$copy"
    if [[ $mode == restore-copy && ( -e $target || -L $target ) ]]; then
      echo '目标已存在，禁止覆盖。' >&2
      exit 1
    fi
    scratch=$(mktemp -d "$PWD/.verify-XXXXXXXX")
    trap 'rm -r --one-file-system -- "$scratch"' EXIT
    chown 19643:19643 "$scratch"
    docker run --rm --pull never --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
      --memory 512m --cpus 0.75 --pids-limit 96 --user 19643:19643 \
      -v "$PWD/$source:/source:ro" -v "$scratch:/drill" "$imageID" \
      restore -backup /source -state /drill/state
    if [[ $mode == restore-copy ]]; then
      mv -T -n -- "$scratch/state" "$target"
      [[ ! -e $scratch/state ]]
      echo "已恢复到 instance/$target，未启动副本或切换当前实例。请保护副本中的密钥。"
    else
      echo "备份 $copy 隔离恢复校验通过，未启动服务。"
    fi
  fi
  exit 0
fi
if [[ $mode == uninstall ]]; then
  if [[ -n $containers ]]; then compose down; fi
  references=
  if [[ -n $existing ]]; then references=$(docker ps -aq --filter "ancestor=$imageID"); fi
  if [[ -n $existing && -z $references ]]; then
    docker image rm "$image"
  fi
  if [[ -n $references ]]; then echo '已有其他容器引用，保留镜像。'; fi
  echo '实例已卸载，保留 instance 目录及全部数据。'
  exit 0
fi
[[ -z $containers ]] || { echo '实例已经存在。' >&2; exit 1; }
if [[ $mode == install ]]; then
  [[ -z $existing ]]
  mkdir -m 700 tls state
  openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj /CN=127.0.0.1 \
    -addext 'subjectAltName=IP:127.0.0.1' -keyout tls/server.key -out tls/server.crt
  chown 19643:19643 state tls tls/server.key tls/server.crt
else
  [[ ! -L state && ! -L tls && ( -z $existing || $existing == "$imageID" ) ]]
  for file in state/intake.sqlite state/channels.key tls/server.key tls/server.crt; do
    [[ -f $file && -s $file && ! -L $file ]] || { echo '缺少原始数据库、密钥或证书。' >&2; exit 1; }
  done
  openssl x509 -in tls/server.crt -checkend 0 -noout
fi
if [[ -z $existing ]]; then
  tar -C .. -cf - pascal-server -C / etc/ssl/certs/ca-certificates.crt |
    docker import --change 'USER 19643:19643' --change 'ENTRYPOINT ["/pascal-server"]' - "$image"
fi
imageID=$(docker image inspect -f '{{.Id}}' "$image")
printf '%s %s %s %s %s\n' "$project" "$port" "$digest" "$imageID" "$location" > install.info.new
mv install.info.new install.info
rollback() {
  compose down || true
  if [[ -z $existing ]]; then docker image rm "$image" || true; fi
}
trap rollback ERR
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
if [[ $mode == resume ]]; then
  trap - ERR
  printf '\n已恢复原实例 https://127.0.0.1:%s/ ，请使用原账号登录。\n' "$port"
  exit 0
fi
compose exec -T server /pascal-server bootstrap -state /state -user admin -workspace Community </dev/null > owner.code
test -s owner.code
trap - ERR
printf '\n控制台 https://127.0.0.1:%s/  用户 admin  激活码保存在 instance/owner.code\n' "$port"
