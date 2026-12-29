// @ts-check
/** @typedef {Record<string, string>} Hashes */
const identifier = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/
/** @param {string} path */
function safePath(path) {
  return /^\/[a-zA-Z0-9_./-]+$/.test(path) && !path.includes('..') && !path.includes('//')
}

/** @param {string} origin */
export function remoteOrigin(origin) {
  if (!/^https:\/\/[a-zA-Z0-9.-]+(:\d+)?$/.test(origin) || !URL.canParse(origin)) return false
  const host = new URL(origin).hostname.replace(/\.$/, '')
  return !/(^|\.)localhost$|^127\.|^0\.0\.0\.0$/.test(host)
}

const downloadError = ' || { echo "下载失败。请从目标主机检查控制台地址、DNS、网络及 HTTPS 证书信任链。请勿跳过证书验证。" >&2; exit 1; }'

// The pairing secret never forms part of the copied command.
/** @param {{origin:string,host:string,hashes:Hashes,mode:string,socket:string,proxy:string,file:string,network:string,resident?:boolean,domains?:string[]}} options */
export function installCommand({ origin, host, hashes, mode, socket, proxy, file, network, resident = false, domains = [] }) {
  if (
    !remoteOrigin(origin) ||
    !identifier.test(host) ||
    !['host', 'docker', 'caddy', 'nginx', 'probe'].includes(mode)
  )
    return ''
  if (!['amd64', 'arm64'].every((arch) => /^[a-f0-9]{64}$/.test(hashes?.[arch]))) return ''
  const probe = mode === 'probe'
  if (probe && (!Array.isArray(domains) || !domains.length || domains.length > 16 || !domains.every(probeScope))) return ''
  const connect = probe ? 'probe' : 'connect'
  const baseDir = (probe ? 'pascal-probe-' : 'pascal-') + host
  let flags = ''
  if (mode !== 'host' && !probe) {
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
  const service = (probe ? 'pascal-probe-' : 'pascal-agent-') + host + '.service'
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
        'dir="$HOME/' + baseDir + '"',
        'mkdir "$dir"',
        'trap \'if [ ! -e "$dir/device.json" ]; then rm -f "$dir/pascal-agent"; rmdir "$dir"; fi\' EXIT',
      ]
    : ['dir=$(mktemp -d "$HOME/' + baseDir + '.XXXXXXXX")']
  const start = resident
    ? [
        'set -C',
        'cat > "$unit" <<UNIT',
        '[Unit]',
        'Description=Pascal Monitor ' + (probe ? 'Probe ' : 'Agent ') + host,
        '[Service]',
        'ExecStart=$dir/pascal-agent ' + connect + ' -identity $dir/device.json' + flags,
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
    : ['exec ./pascal-agent ' + connect + ' -identity "$dir/device.json"' + flags]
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
    'curl -q --proto "=https" -fsS --max-time 120 -o pascal-agent "' +
      origin +
      '/downloads/pascal-agent-linux-$arch"' + downloadError,
    'printf "%s  pascal-agent\\n" "$sha" | sha256sum -c -',
    'chmod 700 pascal-agent',
    'read -r -s -p "请输入一次性配对码 " code',
    'echo',
    'printf "%s" "$code" | ./pascal-agent ' + (probe ? 'probe-pair -domains ' + domains.join(',') : 'pair') + ' -server ' +
      origin +
      ' -host ' +
      host +
      ' -identity "$dir/device.json"',
    'unset code',
    ...start,
    ')',
  ].join('\n')
}

/** @param {unknown} value */
export function probeScope(value) {
  if (publicDomain(value)) return true
  const match = typeof value === 'string' && /^https?:\/\/([^/]+)(\/[A-Za-z0-9_./~-]{1,255})$/.exec(value)
  return !!match && publicDomain(match[1]) && !match[2].includes('//') &&
    !match[2].split('/').some(part => part === '.' || part === '..')
}

/** @param {unknown} domain */
export function publicDomain(domain) {
  return typeof domain === 'string' && domain.length <= 253 &&
    /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(domain) &&
    !/\.(?:\d+|internal|local|localhost|onion|home\.arpa)$/.test(domain)
}

// The terminal reads the pairing code separately. Authenticate the complete
// installer before executing it, including when the download is interrupted.
/** @param {{origin:string,host:string,hashes:Hashes,scope:string,action:string}} options */
export function quickCommand({ origin, host, hashes, scope, action }) {
  if (
    !remoteOrigin(origin) ||
    !identifier.test(host) ||
    !['host', 'docker', 'caddy', 'nginx', 'auto', 'systemd', 'full'].includes(scope) ||
    !['install', 'scope', 'upgrade', 'uninstall', 'check', 'status', 'enable-tasks', 'disable-tasks'].includes(action) ||
    !/^[a-f0-9]{64}$/.test(hashes?.installer)
  )
    return ''
  return `(set -eu; f=$(mktemp); trap 'rm -f -- "$f"' EXIT; curl -q -fsS --max-time 60 ${origin}/downloads/install.sh -o "$f"${downloadError}; printf "%s  %s\\n" ${hashes.installer} "$f" | sha256sum -c -; if [ "$(id -u)" = 0 ]; then bash "$f" ${action} ${origin} ${host} ${scope}; else sudo bash "$f" ${action} ${origin} ${host} ${scope}; fi)`
}
