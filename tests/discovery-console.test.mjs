import test from 'node:test'
import assert from 'node:assert/strict'
import { changes, projectNames, routes } from '../src/console/discovery.js'
import { installCommand, quickCommand } from '../src/console/install.js'

test('shared proxy paths stay bound to the exact ingress evidence', () => {
  const graph = { candidates: [{ kind: 'container', key: 'edge', projects: ['a', 'b'] }], edges: [] }
  for (const p of ['a', 'b']) {
    graph.candidates.push(
      { kind: 'site', key: p, projects: [p] },
      { kind: 'container', key: 'web-' + p, projects: [p] },
    )
    graph.edges.push({ from: p, to: 'edge', evidence: p }, { from: 'edge', to: 'web-' + p, evidence: p })
  }
  assert.deepEqual(projectNames(graph), ['a', 'b'])
  assert.deepEqual(
    routes(graph, '').paths.map((x) => x.chain.map((n) => n.key)),
    [
      ['a', 'edge', 'web-a'],
      ['b', 'edge', 'web-b'],
    ],
  )
  assert.equal(routes(graph, 'b').paths.length, 1)
  assert.equal(routes(graph, '*').nodes.length, 1)
  graph.edges.pop()
  assert.deepEqual(
    routes(graph, 'b').paths[0].chain.map((n) => n.key),
    ['b'],
  )
})
test('an incomplete scan never implies deletion, a replacement keeps the service identity', () => {
  const before = {
    graph: { candidates: [{ key: 'stable', instance: 'id1', projects: ['project'] }] },
    states: { id1: 'running' },
  }
  const after = {
    graph: { candidates: [{ key: 'stable', instance: 'id2', projects: ['project'] }] },
    states: { id2: 'running' },
  }
  assert.equal(changes(after, before)[0][1], '实例替换')
  assert.equal(changes({ graph: { candidates: [], docker: 'denied' } }, before)[0][1], '本次未见')
})
test('installation only renders validated arguments and never embeds a credential', () => {
  const good = {
    mode: 'caddy',
    origin: 'https://example.org',
    host: 'vps-01',
    hashes: { amd64: 'a'.repeat(64), arm64: 'b'.repeat(64) },
    socket: '/run/list.sock',
    proxy: 'edge',
    file: '/etc/test/Caddyfile',
    code: 'unused-code',
  }
  const cmd = installCommand(good)
  assert.ok(cmd.includes('sha256sum -c -') && cmd.includes('read -r -s') && cmd.includes('-format caddy'))
  assert.ok(!cmd.includes(good.code))
  const unit = installCommand({ ...good, resident: true })
  assert.match(unit, /systemctl --user enable --now pascal-agent-vps-01.service/)
  assert.match(unit, /ExecStart=.*connect .* -docker-socket \/run\/list.sock -format caddy/)
  assert.ok(unit.includes('NoNewPrivileges=true') && !unit.includes(good.code) && !unit.includes('sudo'))
  assert.equal(installCommand({ ...good, resident: true, file: '/tmp/foo%h' }), '')
  for (const change of [
    { host: 'aa;exit' },
    { proxy: 'a\nb' },
    { file: '/root/$(id)' },
    { socket: '/run/docker.sock' },
    { origin: 'http://example.org' },
    { hashes: {} },
  ]) {
    assert.equal(installCommand({ ...good, ...change }), '')
  }
})
test('managed lifecycle pins the installer without putting a code or a path in the command', () => {
  const options = {
    origin: 'https://monitor.example',
    host: 'test-01',
    scope: 'auto',
    action: 'install',
    hashes: { installer: 'a'.repeat(64) },
    code: 'never-use-this',
  }
  for (const action of ['install', 'check', 'status', 'upgrade', 'uninstall', 'enable-tasks', 'disable-tasks']) {
    const cmd = quickCommand({ ...options, action })
    assert.ok(
      cmd.includes('sha256sum -c -') && cmd.includes(options.hashes.installer) && cmd.includes(' ' + action + ' '),
    )
    assert.ok(!cmd.includes(options.code) && !cmd.includes('\n') && !cmd.includes('| bash'))
  }
  for (const bad of [
    { host: 'a;id' },
    { action: 'restart' },
    { scope: '--all' },
    { origin: 'https://bad/\n' },
    { hashes: { installer: 'deadbeef' } },
  ])
    assert.equal(quickCommand({ ...options, ...bad }), '')
})
