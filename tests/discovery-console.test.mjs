import test from 'node:test'
import assert from 'node:assert/strict'
import { changes, projectNames, routes, siteBranches } from '../src/console/discovery.js'
import { installCommand, quickCommand } from '../src/console/install.js'

test('project topology separates hosts, keeps each confirmed hop and omits other projects', () => {
  const node = (host, key, kind) => ({ key, host, kind, name: 'same', projects: ['shop'] })
  const graph = {
    candidates: [
      node('A', 'A/host', 'host'), node('A', 'ingress', 'site'), node('A', 'proxy', 'container'),
      node('A', 'api', 'container'), node('B', 'db', 'database'), node('C', 'worker', 'container'),
      { ...node('D', 'other', 'container'), projects: ['other'] },
    ],
    edges: [
      { from: 'ingress', to: 'proxy', evidence: 'route:edge/shop/api' },
      { from: 'proxy', to: 'api', evidence: 'route:edge/shop/api' },
      ...[['api', 'db'], ['api', 'worker'], ['worker', 'db'], ['api', 'other']].map(([from, to]) =>
        ({ from, to, evidence: 'manual:cross-host' })),
    ],
  }
  const model = routes(graph, 'shop')
  assert.deepEqual(model.lanes.map((l) => l.name), ['A', 'B', 'C'])
  assert.equal(model.lanes[0].host.key, 'A/host')
  assert.equal(model.lanes[1].host, undefined)
  assert.deepEqual(model.paths.map((p) => p.chain.map((n) => n.key)), [['ingress', 'proxy', 'api']])
  assert.deepEqual(model.links.map((p) => p.chain.map((n) => n.key)), [['api', 'db'], ['api', 'worker'], ['worker', 'db']])
  assert.equal(routes({ ...graph, candidates: graph.candidates.filter((n) => n.host === 'B') }, '').links.length, 0)
})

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
  for (const scope of ['systemd', 'full']) {
    assert.ok(quickCommand({ ...options, action: 'scope', scope }).includes(' ' + scope))
  }
  for (const action of ['install', 'check', 'status', 'scope', 'upgrade', 'uninstall', 'enable-tasks', 'disable-tasks']) {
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

test('probe install pins domains and never enables a reader or host control', () => {
  const options = {
    origin: 'https://monitor.example', host: 'east-01', mode: 'probe',
    domains: ['app.example', 'docs.example'], hashes: { amd64: 'a'.repeat(64), arm64: 'b'.repeat(64) },
    code: 'not-in-command',
  }
  const cmd = installCommand(options)
  assert.ok(cmd.includes('probe-pair') && cmd.includes('-domains app.example,docs.example'))
  assert.ok(cmd.includes('exec ./pascal-agent probe -identity') && cmd.includes('sha256sum -c -'))
  assert.ok(!cmd.includes(options.code) && !cmd.includes('sudo') && !cmd.includes('docker') && !cmd.includes(' connect '))
  const unit = installCommand({ ...options, resident: true })
  assert.ok(unit.includes('pascal-probe-east-01.service') && unit.includes('NoNewPrivileges=true'))
  for (const domains of [[], ['127.0.0.1'], ['app.internal'], ['site.com;id'], ['a.example/path'], ['*.example'], ['x.localhost'], ['a.local']]) {
    assert.equal(installCommand({ ...options, domains }), '')
  }
})

test('回环和未指定地址不能用作跨机安装来源', () => {
  const hashes = { installer: 'a'.repeat(64), amd64: 'b'.repeat(64), arm64: 'c'.repeat(64) }
  for (const origin of ['https://localhost', 'https://127.0.0.1:19443', 'https://127.1', 'https://0.0.0.0']) {
    assert.equal(quickCommand({ origin, action: 'install', scope: 'host', host: 'lab', hashes }), '')
    assert.equal(installCommand({ origin, mode: 'host', host: 'lab', hashes }), '')
  }
  const options = { origin: 'https://monitor.example', host: 'lab', hashes }
  for (const command of [quickCommand({ ...options, action: 'install', scope: 'host' }), installCommand({ ...options, mode: 'host' })]) {
    assert.match(command, /下载失败.*DNS.*证书信任链/)
    assert.doesNotMatch(command, /--insecure| -k\b/)
  }
})

test('站点分支保留同路由后端、托管绑定及共享资源，排除同机无关服务和视图外节点',()=>{
  const nodes=['site','site','domain','certificate','host','container','container','container','database','platform'].map((kind,i)=>
    ({kind,key:String(i),name:'node'+i,host:'A'}))
  const edges=[['2','0','route-domain'],['3','0','tls-site'],['0','5','route:a'],['1','5','route:b'],
    ['5','6','route:a'],['5','7','route:b'],['6','8','manual:db'],['7','8','manual:db'],
    ['8','outside','manual:db']].map(([from,to,evidence])=>({from,to,evidence}))
  const [a,b]=siteBranches(nodes,edges,[{left:nodes[1],right:nodes[9]}])
  assert.deepEqual([...a.keys].sort(),['0','2','3','4','5','6','8'])
  assert.deepEqual([...b.keys].sort(),['1','4','5','7','8','9'])
  assert.deepEqual([...siteBranches(nodes,[])[0].keys],['0'])
})

test('跳转只继承同机唯一目标的后端，跨机重名、证据缺失、歧义和循环均不推断',()=>{
  const site=(key,host,name,target)=>({key,host,name,kind:'site',evidence:target?'redirect-to:'+target:''})
  const alias=site('alias','A','www.shop.test','shop.test')
  const target=site('target','A','shop.test')
  const remote=site('remote','B','shop.test')
  const app={key:'app',kind:'container',host:'A'}
  const edges=[{from:'target',to:'app',evidence:'route:a'}]
  const get=nodes=>siteBranches([alias,remote,app,...nodes],edges).find(b=>b.site===alias)
  const branch=get([target])
  assert.deepEqual([...branch.keys],['alias','target','app'])
  assert.deepEqual(branch.redirects,[{from:'alias',to:'target'}])
  for(const nodes of [[],[target,{...target,key:'other'}],[{...target,evidence:'redirect-to:www.shop.test'}]]) {
    const b=get(nodes)
    assert.ok(b.unresolved)
    assert.ok(!b.keys.has('app') && !b.keys.has('remote'))
  }
})
