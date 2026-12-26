// Internal candidate evidence. Report only explicitly named artifacts, never environment or build paths.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'

const server = process.argv[2]
if (!server || process.argv.length !== 3) throw new Error('用法 npm run inventory -- <Linux 服务端二进制路径>')

function artifact(path, name) {
  if (!lstatSync(path).isFile()) throw new Error('需要普通文件 ' + name)
  return digest(readFileSync(path), name)
}

function digest(data, name) {
  return { name, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') }
}

function binary(path, name, command, arch) {
  const file = artifact(path, name)
  const [header, ...lines] = execFileSync('go', ['version', '-m', path], { encoding: 'utf8' }).trimEnd().split(/\r?\n/)
  const rows = lines.map(line => line.trim().split('\t'))
  const settings = rows.filter(([kind]) => kind === 'build').map(row => row[1])
  const architecture = settings.find(s => s.startsWith('GOARCH='))?.slice(7)
  if (!rows.some(([kind, value]) => kind === 'path' && value === 'github.com/zcweah1981/pascal-monitor/cmd/' + command) ||
      !settings.includes('GOOS=linux') || !settings.includes('CGO_ENABLED=0') ||
      !(arch ? arch === architecture : ['amd64', 'arm64'].includes(architecture)) ||
      rows.some(([kind]) => kind === '=>')) throw new Error('候选程序或构建参数不符合要求 ' + name)
  return {
    ...file, architecture, go: header.split(': ').at(-1),
    modules: rows.filter(([kind]) => kind === 'dep').map(([, module, version, sum]) => ({ module, version, sum })),
  }
}

const web = 'internal/intake/web/'
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
const inventory = {
  binaries: [
    binary(server, 'pascal-server', 'pascal-server'),
    ...['amd64', 'arm64'].map(arch => {
      const name = 'pascal-agent-linux-' + arch
      return binary(web + name, name, 'pascal-agent', arch)
    }),
  ],
  files: ['app.js', 'app.css', 'index.html'].map(name => artifact(web + name, name))
    .concat(['deploy/compose.yaml', 'package-lock.json', 'go.sum'].map(path => artifact(path, path))),
  npmLock: Object.entries(lock.packages).filter(([path]) => path).map(([path, pkg]) => ({
    name: pkg.name || path.split('node_modules/').at(-1), version: pkg.version, license: pkg.license || null,
  })),
}
const expected = [...inventory.binaries.slice(1), ...inventory.files.slice(0, 3)].map(file => file.name)
const embedded = readFileSync(server)
if (readdirSync(web).some(name => !expected.includes(name))) throw new Error('控制台嵌入目录有额外文件')
for (const name of [...expected.map(name => web + name), 'internal/intake/installer.sh']) {
  const data = readFileSync(name)
  if (!data.length || !embedded.includes(data)) throw new Error('服务端没有嵌入当前文件 ' + name)
}
inventory.files.push(artifact('internal/intake/installer.sh', 'installer.sh'))
// Match the installer served by internal/intake/discovery.go, keeping the template separately.
let installer = readFileSync('internal/intake/installer.sh', 'utf8').replaceAll('\r\n', '\n')
for (const arch of ['amd64', 'arm64']) {
  const marker = '__' + arch.toUpperCase() + '__'
  if (!installer.includes(marker)) throw new Error('安装脚本缺少架构摘要 ' + arch)
  installer = installer.replaceAll(marker, inventory.binaries.find(b => b.name === 'pascal-agent-linux-' + arch).sha256)
}
inventory.files.push(digest(Buffer.from(installer.replace(/\n+$/, '') + '\n'), 'downloads/install.sh'))
console.log(JSON.stringify(inventory, null, 2))
