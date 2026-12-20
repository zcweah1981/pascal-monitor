const identifier = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/
function safePath(path) {
  return /^\/[a-zA-Z0-9_./-]+$/.test(path) && !path.includes('..') && !path.includes('//')
}

// The pairing secret never forms part of the copied command.
export function installCommand({ origin, host, hashes, mode, socket, proxy, file, network, resident = false }) {
  if (
    !/^https:\/\/[a-zA-Z0-9.-]+(:\d+)?$/.test(origin) ||
    !identifier.test(host) ||
    !['host', 'docker', 'caddy', 'nginx'].includes(mode)
  )
    return ''
  if (!['amd64', 'arm64'].every((arch) => /^[a-f0-9]{64}$/.test(hashes?.[arch]))) return ''
  let flags = ''
  if (mode !== 'host') {
    if (!safePath(socket) || socket.endsWith('/docker.sock')) return ''
    flags += ' -docker-socket ' + socket
  }
  if (mode === 'caddy' || mode === 'nginx') {
    if (!safePath(file) || !identifier.test(proxy)) return ''
    flags += ' -format ' + mode + ' -config ' + file + ' -proxy ' + proxy
    if (mode === 'nginx') {
      if (!identifier.test(network)) return ''
      flags += ' -network ' + network
    }
  }
  const service = 'pascal-agent-' + host + '.service'
  const base = resident
    ? [
        'case "$HOME" in /*) ;; *) exit 1 ;; esac',
        'case "$HOME" in *[!a-zA-Z0-9_./-]*) echo "请使用标准家目录"; exit 1 ;; esac',
        'systemctl --user show-environment >/dev/null',
        'unit="$HOME/.config/systemd/user/' + service + '"',
        'mkdir -p "$HOME/.config/systemd/user"',
        '[ ! -e "$unit" ] && [ ! -L "$unit" ] && [ "$(systemctl --user show ' +
          service +
          ' -p LoadState --value)" = not-found ] || { echo "服务已存在"; exit 1; }',
        'dir="$HOME/pascal-' + host + '"',
        'mkdir "$dir"',
        'trap \'if [ ! -e "$dir/device.json" ]; then rm -f "$dir/pascal-agent"; rmdir "$dir"; fi\' EXIT',
      ]
    : ['dir=$(mktemp -d "$HOME/pascal-' + host + '.XXXXXXXX")']
  const start = resident
    ? [
        'set -C',
        'cat > "$unit" <<UNIT',
        '[Unit]',
        'Description=Pascal Monitor Agent ' + host,
        '[Service]',
        'ExecStart=$dir/pascal-agent connect -identity $dir/device.json' + flags,
        'NoNewPrivileges=true',
        'UMask=0077',
        'Restart=on-failure',
        'RestartPreventExitStatus=1',
        'RestartSec=5',
        '[Install]',
        'WantedBy=default.target',
        'UNIT',
        'systemctl --user daemon-reload',
        'systemctl --user enable --now ' + service,
        'systemctl --user is-active ' + service,
        '[ "$(loginctl show-user "$(id -u)" -p Linger --value)" = yes ] || echo "尚未确认开机自启，请让管理员为此账号启用 linger"',
      ]
    : ['exec ./pascal-agent connect -identity "$dir/device.json"' + flags]
  return [
    '(',
    'set -eu',
    'set +x',
    'umask 077',
    '[ "$(id -u)" != 0 ] || { echo "请使用普通用户"; exit 1; }',
    'case "$(uname -sm)" in',
    '  "Linux x86_64") arch=amd64; sha=' + hashes.amd64 + ' ;;',
    '  "Linux aarch64"|"Linux arm64") arch=arm64; sha=' + hashes.arm64 + ' ;;',
    '  *) echo "仅支持 Linux x86_64 / ARM64"; exit 1 ;;',
    'esac',
    ...base,
    'cd "$dir"',
    'echo "安装目录 $dir"',
    'curl --proto "=https" -fsS --max-time 120 -o pascal-agent "' +
      origin +
      '/downloads/pascal-agent-linux-$arch"',
    'printf "%s  pascal-agent\\n" "$sha" | sha256sum -c -',
    'chmod 700 pascal-agent',
    'read -r -s -p "请输入一次性配对码 " code',
    'echo',
    'printf "%s" "$code" | ./pascal-agent pair -server ' +
      origin +
      ' -host ' +
      host +
      ' -identity "$dir/device.json"',
    'unset code',
    ...start,
    ')',
  ].join('\n')
}

// The terminal reads the pairing code separately. Authenticate the complete
// installer before executing it, including when the download is interrupted.
export function quickCommand({ origin, host, hashes, scope, action }) {
  if (
    !/^https:\/\/[a-zA-Z0-9.-]+(:\d+)?$/.test(origin) ||
    !identifier.test(host) ||
    !['host', 'docker', 'caddy', 'nginx', 'auto'].includes(scope) ||
    !['install', 'upgrade', 'uninstall', 'check', 'status', 'enable-tasks', 'disable-tasks'].includes(action) ||
    !/^[a-f0-9]{64}$/.test(hashes?.installer)
  )
    return ''
  return `(set -eu; f=$(mktemp); trap 'rm -f -- "$f"' EXIT; curl -q -fsS --max-time 60 ${origin}/downloads/install.sh -o "$f"; printf "%s  %s\\n" ${hashes.installer} "$f" | sha256sum -c -; if [ "$(id -u)" = 0 ]; then bash "$f" ${action} ${origin} ${host} ${scope}; else sudo bash "$f" ${action} ${origin} ${host} ${scope}; fi)`
}
