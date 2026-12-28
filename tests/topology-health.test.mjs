import test from 'node:test'
import assert from 'node:assert/strict'
import { projectHealth, nodeImpact, inventoryHint } from '../src/console/topologyHealth.js'
import { deskRows, signature, runLabel } from '../src/console/desk.js'

test('仅登记节点只匹配同项目同类型的唯一公网检查，包括其他主机发现的入口', () => {
  const n = { ...resource('a','site','shop'), checks: [] }
  const publicSite = { ...n, key:'b', host:'', checks:[{kind:'http'}] }
  const hint = (...resources) => inventoryHint(n, {resources})
  assert.equal(hint(publicSite).peer, publicSite)
  assert.equal(hint({...publicSite,host:'other'}).peer.host,'other')
  for (const alt of [{kind:'domain'}, {projects:['other']}, {checks:[{kind:'tls'}]}, {checks:[]}])
    assert.equal(hint({...publicSite,...alt}).peer, undefined)
  assert.equal(hint(publicSite, {...publicSite,key:'c'}).peer, undefined)
  n.projects = []
  assert.equal(hint().title,'需核对归属')
  n.evidence = 'proxy-routes'
  assert.equal(hint().title,'共享依赖')
  assert.match(runLabel({state:'success',next:100}), /计划触发/)
})

const resource = (key, kind, project) => ({ key, name: key, kind, projects: [project], checks: [{}], host: 'h' })
test('拓扑按资源键去重，分开登记、缺读数、告警和恢复', () => {
  const a = resource('a', 'container', 'shop'),
    b = resource('b', 'container', 'shop'),
    c = resource('c', 'site', 'shop')
  a.latest = { At: 20, State: 'bad' }
  b.latest = { At: 21, State: 'unknown' }
  c.checks = []
  const v = projectHealth(
    [a, b, c],
    [
      { Key: 'a', Ended: 0 },
      { Key: 'a', Ended: 0 },
      { Key: 'b', Ended: 12 },
    ],
  )
  assert.deepEqual([v.issues, v.gaps, v.inventory, v.checked], [[a], [b], [c], 1])
})
test('故障路径不跨共享代理串到其他站点，失联时保留独立公网结论', () => {
  const a = resource('a', 'site', 'a'),
    b = resource('b', 'site', 'b'),
    proxy = resource('proxy', 'container', 'a'),
    app = resource('app', 'container', 'a')
  proxy.projects.push('b')
  const catalog = {
    resources: [a, b, proxy, app],
    events: [],
    edges: [
      { from: 'a', to: 'proxy', evidence: 'route:a' },
      { from: 'b', to: 'proxy', evidence: 'route:b' },
      { from: 'proxy', to: 'app', evidence: 'route:a' },
    ],
  }
  const v = nodeImpact(app, catalog)
  assert.deepEqual(v.projects, ['a'])
  assert.equal(v.paths.find((p) => p.node === a)?.chain, 'a → proxy → app')
  assert(!v.paths.some((p) => p.node === b))
  assert(!nodeImpact(app, catalog, { Key: 'app', Rule: 'offline' }).paths.some((p) => p.node.kind === 'site'))
})
test('任务状态与资源变化分别计算，升级不重复提醒已核对的服务', () => {
  const name = 'backup.service',
    key = 'h/systemd/' + name
  const row = (evidence, run) =>
    deskRows(
      { projects: [], resources: [] },
      [
        {
          items: [],
          scan: {
            revision: 1,
            graph: {
              host: 'h',
              candidates: [{ name, key, evidence, kind: 'systemd', projects: [] }],
              runs: { [name]: run },
            },
          },
        },
      ],
      [],
      { Decisions: { [key]: { Mode: 'task', Evidence: 'systemd-local' } } },
    )[0]
  const n = row('systemd-task', { state: 'failed', ended: 123 })
  assert.equal(n.bucket, '单次任务')
  assert.match(n.reason, /上次失败/)
  assert.equal(signature(n), signature(row('systemd-local')))
  assert.equal(runLabel({ state: 'unknown' }), '暂无执行结果')
})
