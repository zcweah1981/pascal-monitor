#!/bin/bash
# Served by the console with both Linux package digests pinned at build time.
set +x
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
umask 077
fail() { echo "$1" >&2; exit 1; }
[ "$EUID" = 0 ] || fail "请在管理员终端运行，或用 sudo 执行"
[ "$#" = 4 ] || fail "安装参数不完整"
action=$1 origin=$2 host=$3 scope=$4
[[ $host =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$ && $origin =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?$ ]] || fail "无效的主机标识或服务地址"
case $scope in host|docker|caddy|nginx|auto|systemd|full) ;; *) fail "未知采集范围" ;; esac
case $action in install|check|scope|upgrade|uninstall|status|enable-tasks|disable-tasks) ;; *) fail "未知操作" ;; esac
for tool in systemctl systemd-run sha256sum flock getent cmp; do command -v "$tool" >/dev/null || fail "缺少 $tool"; done
[ -d /run/systemd/system ] || fail "需要 systemd 系统服务"
ver=$(systemctl --version | awk 'NR==1 {print $2}')
[ "$ver" -ge 250 ] || fail "快捷安装需要 systemd 250 或更高版本，请使用普通用户模式"
case "$(uname -sm)" in
 "Linux x86_64") arch=amd64; sha=__AMD64__ ;;
 "Linux aarch64"|"Linux arm64") arch=arm64; sha=__ARM64__ ;;
 *) fail "仅支持 Linux x86_64 和 ARM64" ;;
esac
id=$(printf '%s' "$host" | sha256sum | cut -c1-16)
name=pascal-$id
base=/opt/$name
private=$base/private
bin=$base/pascal-agent
unit=$name.service
socket=$name-read.socket
reader=$name-read@.service
tasks=$name-tasks.service
units=/etc/systemd/system
[ -d /opt ] && [ ! -L /opt ] && [ -d "$units" ] || fail "无法使用标准系统目录"
# Serialize lifecycle operations without leaving lock files after uninstall.
exec 9</opt
flock -n 9 || fail "另一个安装操作仍在运行"
owned() {
 [ -d "$base" ] && [ ! -L "$base" ] && [ "$(stat -c '%u:%a' "$base")" = 0:755 ] &&
 [ -d "$private" ] && [ ! -L "$private" ] && [ "$(stat -c '%u:%a' "$private")" = 0:700 ] &&
 [ "$(cat "$private/owner")" = "pascal-v1 $origin $host" ]
}
check_units() {
 for f in "$unit" "$socket" "$reader"; do
   [ -f "$units/$f" ] && [ ! -L "$units/$f" ] && cmp -s "$units/$f" "$private/$f" || fail "服务文件不匹配，未修改"
 done
}
disable_tasks() {
 [ -f "$private/$tasks" ] || return 0
 [ ! -L "$units/$tasks" ] && cmp -s "$units/$tasks" "$private/$tasks" || fail "维护服务不匹配"
 systemctl disable --now "$tasks"
 rm -- "$units/$tasks" "$private/$tasks"
 rm -f -- "$private/approval"
 systemctl daemon-reload
}
check_state_path() {
 for dir in "/var/lib/$name-samples" "/var/lib/private/$name-samples"; do
   [ ! -e "$dir" ] && [ ! -L "$dir" ] || fail "采样目录已存在，未接管"
 done
}
remove_install() {
 systemctl disable --now "$unit" "$socket"
 if grep -Fxq "StateDirectory=$name-samples" "$private/$unit"; then
   [ "$(systemctl show "$unit" --property StateDirectory --value)" = "$name-samples" ] || fail "采样目录存在额外配置，未清理"
   systemctl clean --what=state "$unit" || fail "请核对本机采样缓存"
 fi
 systemctl reset-failed "$unit" "$socket" 2>/dev/null || true
 rm -- "$units/$unit" "$units/$socket" "$units/$reader"
 systemctl daemon-reload
 rm -f -- "$private/reader/feed.sock" "$private/device.json" "$private/owner" "$private/scope" "$private/$unit" "$private/$socket" "$private/$reader" "$bin"
 rmdir "$private/reader" "$private" "$base"
}
download() {
 curl -q --proto '=https' -fsS --max-time 120 -o "$1" "$origin/downloads/pascal-agent-linux-$arch"
 printf '%s  %s\n' "$sha" "$1" | sha256sum -c -
 chmod 755 "$1"
}
preflight() {
 systemd-run --pipe --quiet --wait --collect -p PrivateTmp=yes -p PrivateDevices=yes \
   -p ProtectSystem=strict -p NoNewPrivileges=yes -p RestrictAddressFamilies=AF_UNIX \
   -p CapabilityBoundingSet=CAP_DAC_READ_SEARCH -p RuntimeMaxSec=15 \
   "$1" check "$host" "$2"
}
if [ "$action" = check ]; then
 stage=$(mktemp -d /opt/.pascal-check.XXXXXXXX)
 trap 'rm -f -- "$stage/agent"; rmdir "$stage"' EXIT
 download "$stage/agent"
 preflight "$stage/agent" "$scope"
 echo "系统服务和目录权限检查通过，未安装"
 exit 0
fi
if [ "$action" != install ]; then
 owned || fail "未找到该控制台和设备对应的快捷安装"
 check_units
 if [ "$action" != status ]; then
   exec 8<"$base"
   flock -w 12 8 || fail "维护任务执行中，请稍后重试"
   [ ! -e "$private/pending" ] && [ ! -e "$private/previous" ] || fail "请先核对未回传的任务或未完成的升级"
 fi
 case $action in
 enable-tasks)
   policy=$base-tasks.json
   [ -f "$policy" ] && [ ! -L "$policy" ] && [ "$(stat -c '%u:%a' "$policy")" = 0:600 ] || fail "请先准备 root 所有、权限 0600 的本机维护策略 $policy"
   [ "$("$bin" task-check)" = "已核对本机维护策略" ] || fail "请检查 Agent 版本、维护策略和状态目录权限"
   [ ! -e "$private/$tasks" ] && [ ! -L "$units/$tasks" ] && [ "$(systemctl show "$tasks" -p LoadState --value)" = not-found ] || fail "维护服务已存在"
   cat > "$private/$tasks" <<EOF
[Unit]
Description=Pascal Monitor approved operations $host
After=network.target
[Service]
ExecStart=$bin task-once
UMask=0077
NoNewPrivileges=yes
Restart=always
RestartSec=5
RuntimeMaxSec=1000
[Install]
WantedBy=multi-user.target
EOF
   (set -C; cat "$private/$tasks" > "$units/$tasks")
   chmod 644 "$units/$tasks"
   systemctl daemon-reload
   systemctl enable --now "$tasks"
   echo "已启用按本机策略授权的维护任务"
   ;;
 disable-tasks)
   disable_tasks
   echo "已关闭维护任务，保留策略和备份"
   ;;
 status)
   echo "已安装版本 $(sha256sum "$bin" | cut -c1-12)"
   preflight "$bin" "$(cat "$private/scope")"
   systemctl is-enabled "$unit"
   systemctl is-active "$unit"
   ;;
 uninstall)
   echo "将撤销 $host 的设备凭据并移除本机 Agent，保留项目与历史记录。输入主机标识确认"
   read -r answer
   [ "$answer" = "$host" ] || fail "已取消卸载"
   disable_tasks
   "$bin" disconnect "$private/device.json" || fail "撤销未确认，请检查连接后重试，安装仍保留"
   remove_install
   echo "已卸载"
   ;;
 scope)
   check_units
   old=$(cat "$private/scope")
   case $old in host|docker|caddy|nginx|auto|systemd|full) ;; *) fail "原采集范围无效" ;; esac
   grep -Fxq "ExecStart=$bin inventory $host $old" "$private/$reader" || fail "读取助手配置不匹配"
   preflight "$bin" "$scope"
   [ "$scope" != "$old" ] || exit 0
   stage=$(mktemp -d "$base/.scope.XXXXXXXX")
   trap 'rm -f "$stage/old" "$stage/new"; rmdir "$stage"' EXIT
   cp "$private/$reader" "$stage/old"
   sed "s/^\(ExecStart=.* inventory .* \)$old$/\1$scope/" "$stage/old" > "$stage/new"
   grep -Fxq "ExecStart=$bin inventory $host $scope" "$stage/new" || fail "范围未更新"
   apply_scope() {
     install -m 0644 "$1" "$units/$reader" &&
     cp "$1" "$private/$reader" &&
     printf '%s\n' "$2" > "$private/scope" &&
     systemctl daemon-reload
   }
   if ! apply_scope "$stage/new" "$scope"; then
     apply_scope "$stage/old" "$old" || fail "请手动核对读取助手"
     fail "范围更新失败，已回退"
   fi
   echo "范围已更新，请在控制台复扫"
   exit 0 ;;
 upgrade)
   current=$(sha256sum "$bin" | cut -d' ' -f1)
   if [ "$current" = "$sha" ] && grep -Fxq "StateDirectory=$name-samples" "$private/$unit"; then echo "已是当前版本"; exit 0; fi
   stage=$(mktemp -d "$base/.upgrade.XXXXXXXX")
   swapped=0
   finish_upgrade() {
     if [ -f "$stage/unit.old" ] && [ "$swapped" = 1 ]; then
       cp "$stage/unit.old" "$private/$unit"
       cp "$stage/unit.old" "$units/$unit"
       systemctl daemon-reload
     fi
     if [ "$swapped" = 1 ] && [ -f "$stage/previous" ]; then
       [ "$stage/previous" -ef "$bin" ] || mv -T "$stage/previous" "$bin"
       systemctl reset-failed "$unit" 2>/dev/null || true
       systemctl restart "$unit" || fail "已恢复原文件，服务尚未就绪"
       echo "已回退到上一个版本" >&2
     fi
     rm -f -- "$stage/agent" "$stage/previous" "$stage/unit.old" "$stage/unit.new"
     rmdir "$stage"
   }
   trap finish_upgrade EXIT
   download "$stage/agent"
   preflight "$stage/agent" "$(cat "$private/scope")"
   if ! grep -Fxq "StateDirectory=$name-samples" "$private/$unit"; then
     check_state_path
     cp "$private/$unit" "$stage/unit.old"
     sed "/^DynamicUser=yes$/a StateDirectory=$name-samples\\nStateDirectoryMode=0700" "$stage/unit.old" > "$stage/unit.new"
     grep -Fxq "StateDirectory=$name-samples" "$stage/unit.new"
   fi
   ln "$bin" "$stage/previous"
   swapped=1
   if [ -f "$stage/unit.new" ]; then
     cp "$stage/unit.new" "$private/$unit"
     cp "$stage/unit.new" "$units/$unit"
     systemctl daemon-reload
   fi
   mv -T "$stage/agent" "$bin"
   if ! systemctl restart "$unit" || ! systemctl is-active --quiet "$unit"; then
     fail "启动失败，正在恢复"
   fi
   swapped=0
   echo "升级完成，请在控制台核对最新快照"
   ;;
 esac
 exit 0
fi
[ ! -e "$base" ] && [ ! -L "$base" ] || fail "安装目录已存在，请检查状态或使用升级命令"
for f in "$unit" "$socket" "$reader"; do
 [ ! -e "$units/$f" ] && [ ! -L "$units/$f" ] && [ "$(systemctl show "${f/@./@probe.}" -p LoadState --value)" = not-found ] || fail "存在同名服务，已停止安装"
done
check_state_path
if getent passwd "$name" >/dev/null || getent group "$name" >/dev/null; then fail "动态身份名称冲突"; fi
mkdir -m 755 "$base"
created=()
cleanup() {
 if [ -f "$private/device.json" ]; then
   echo "已配对，安装中断。请在控制台撤销设备后检查 $base" >&2
   return
 fi
 for f in "${created[@]}"; do rm -f -- "$units/$f"; done
 if [ "${#created[@]}" -gt 0 ]; then systemctl daemon-reload; fi
 rm -f -- "$private/owner" "$private/scope" "$private/$unit" "$private/$socket" "$private/$reader" "$bin"
 rmdir "$private/reader" "$private" "$base" 2>/dev/null || true
}
trap cleanup EXIT
mkdir "$private"
mkdir -m 755 "$private/reader"
printf 'pascal-v1 %s %s\n' "$origin" "$host" > "$private/owner"
printf '%s\n' "$scope" > "$private/scope"
download "$bin"
preflight "$bin" "$scope"
# Only the service's private mount sees the socket below the 0700 parent.
cat > "$private/$socket" <<EOF
[Socket]
ListenStream=$private/reader/feed.sock
SocketMode=0666
Accept=yes
RemoveOnStop=yes
[Install]
WantedBy=sockets.target
EOF
cat > "$private/$reader" <<EOF
[Service]
ExecStart=$bin inventory $host $scope
StandardInput=socket
StandardOutput=socket
NoNewPrivileges=yes
ProtectSystem=strict
PrivateTmp=yes
PrivateDevices=yes
RestrictAddressFamilies=AF_UNIX
CapabilityBoundingSet=CAP_DAC_READ_SEARCH
InaccessiblePaths=-$private/device.json
RuntimeMaxSec=15
EOF
cat > "$private/$unit" <<EOF
[Unit]
Description=Pascal Monitor $host
Requires=$socket
After=$socket network.target
[Service]
Type=notify
DynamicUser=yes
StateDirectory=$name-samples
StateDirectoryMode=0700
User=$name
LoadCredential=device.json:$private/device.json
BindReadOnlyPaths=$private/reader:/run/pascal-reader
InaccessiblePaths=-/run/docker.sock
ExecStart=$bin resident %d/device.json /run/pascal-reader/feed.sock
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateDevices=yes
CapabilityBoundingSet=
Restart=on-failure
RestartPreventExitStatus=1
RestartSec=5
TimeoutStartSec=60
[Install]
WantedBy=multi-user.target
EOF
for f in "$unit" "$socket" "$reader"; do
 (set -C; cat "$private/$f" > "$units/$f")
 created+=("$f")
 chmod 644 "$units/$f"
done
systemctl daemon-reload
read -r -s -p "请粘贴一次性配对码 " code
echo
args=()
if [ -n "${SSL_CERT_FILE:-}" ]; then args=(-ca "$SSL_CERT_FILE"); fi
printf '%s' "$code" | "$bin" pair -server "$origin" -host "$host" -identity "$private/device.json" "${args[@]}"
unset code
if ! systemctl enable "$socket" "$unit" || ! systemctl start "$unit" || ! systemctl is-active --quiet "$unit"; then
 if "$bin" disconnect "$private/device.json"; then trap - EXIT; remove_install; fi
 fail "未收到首次快照，启动失败"
fi
trap - EXIT
echo "已完成配对和首次上报 · $unit · 版本 ${sha:0:12}"
