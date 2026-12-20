const identifier = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/
function safePath(path) {
  return /^\/[a-zA-Z0-9_./-]+$/.test(path) && !path.includes('..') && !path.includes('//')
}

// The pairing secret never forms part of the copied command.
export function installCommand({ origin, host, hashes, mode, socket, proxy, file, network }) {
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
    'dir=$(mktemp -d "$HOME/pascal-' + host + '.XXXXXXXX")',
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
    'exec ./pascal-agent connect -identity "$dir/device.json"' + flags,
    ')',
  ].join('\n')
}
