import test from 'node:test'
import assert from 'node:assert/strict'
import {
  active,
  archive,
  check,
  groupFor,
  groupNodes,
  health,
  merge,
  resourceGroups,
  space,
  visible,
  website,
} from '../src/prototype/workspace.js'

import {
  eventComparison,
  snapshot,
  projectEvents,
  tabs,
  applicableRules,
  layoutGraph,
  policyFor,
  probeRows,
  reading,
  relation,
} from '../src/prototype/studio/model.js'

test('按资源类型只计一次，项目与平台都是关联条件', () => {
  const s = space('示例')
  const types = Object.values(resourceGroups).flat()
  for (const node of s.nodes) {
    assert.equal(types.filter((type) => type === node.type).length, 1)
    assert.notEqual(groupFor(node), '全部资源')
  }
  const db = s.nodes.find((n) => n.provider === 'Supabase')
  assert.equal(groupFor(db), '数据库与缓存')
  assert.ok(!s.projects.some((p) => p.name === 'Supabase'))
  assert.equal(s.nodes.filter((n) => n.id === 'cache').length, 1)
  for (const p of ['agency', 'thread']) assert.ok(groupNodes(s, p).some((n) => n.id === 'cache'))
  assert.deepEqual(
    groupNodes(s, 'agency', '测试').map((n) => n.id),
    ['preview', 'stage'],
  )
  merge(s, 'thread', 'agency')
  assert.deepEqual(s.nodes.find((n) => n.id === 'cache').projects, ['agency'])
})

test('域名、网站和证书分别建档，明文网址无证书，拒绝夹带凭据的输入', () => {
  const categories = (url) => website(url, 'demo', '生产').map(groupFor)
  assert.deepEqual(categories('https://demo.example.com'), ['域名', '网站与接口', 'SSL 证书'])
  assert.deepEqual(categories('http://demo.example.com'), ['域名', '网站与接口'])
  for (const input of ['https://a@demo.example.com', 'demo.example.com/?key=x', 'foo', 'file:///x']) {
    assert.deepEqual(categories(input), [])
  }
})

test('主机断线只影响内部状态，恢复后需重新采样，暂停和仅登记不算健康', () => {
  const s = space('主机')
  const host = s.nodes.find((n) => n.id === 'sign')
  const container = s.nodes.find((n) => n.id === 'console')
  check(s, host, false)
  assert.equal(health([container]), 'unknown')
  assert.equal(s.nodes.find((n) => n.id === 'site').state, 'ok')
  check(s, host)
  assert.equal(health([container]), 'pending')
  for (const state of ['paused', 'registered', 'denied']) {
    assert.equal(active({ state }), false)
    assert.notEqual(health([{ state }]), 'ok')
  }
})

test('重复故障只通知一次，恢复留痕，维护期间不投递，归档后移除保留历史', () => {
  const s = space('告警')
  const web = s.nodes.find((n) => n.id === 'site')
  s.deliveries = []
  check(s, web, false)
  check(s, web, false)
  assert.equal(s.deliveries.length, 2)
  check(s, web)
  assert.equal(s.events[0].phase, '已恢复')
  assert.equal(s.deliveries.length, 4)
  s.windows.push({ target: web.id })
  check(s, web, false)
  check(s, web)
  assert.equal(s.deliveries.length, 4)
  archive(s, web)
  assert.equal(visible(web), false)
  assert.ok(!s.edges.some((e) => e.includes(web.id)))
  assert.deepEqual(web.projects, ['pascal'])
  archive(s, web, true)
  assert.deepEqual(web.projects, [])
  assert.equal(s.probes.length, 0)
  assert.equal(s.events[0].node, web.id)
  assert.equal(space('新空间', true).nodes.length, 0)
})

test('共享资源按字段合成更严格的策略，资源例外可恢复，工作空间默认值不变', () => {
  const s = space('策略')
  const shared = s.nodes.find((n) => n.id === 'east')
  s.overrides = {
    'agency/生产': { cpu: '75%', recovery: '1 次' },
    'thread/生产': { cpu: '85%', recovery: '3 次' },
    'resource/east': { cpu: '95%' },
  }
  assert.equal(policyFor(s, shared).cpu, '95%')
  assert.equal(policyFor(s, shared, true).cpu, '75%')
  assert.equal(policyFor(s, shared).recovery, '3 次')
  assert.equal(
    policyFor(
      s,
      s.nodes.find((n) => n.id === 'stage'),
    ).cpu,
    '90%',
  )
  assert.equal(applicableRules(shared).includes('tls'), false)
  assert.equal(applicableRules({ type: '证书' }).includes('tls'), true)
})

test('拓扑保留环路与孤立节点，区分承载、关联和依赖', () => {
  const nodes = [
    { id: 'a', type: '服务器' },
    { id: 'b', type: '容器' },
    { id: 'c', type: '缓存' },
    { id: 'd', type: '证书' },
  ]
  const edges = [
    ['b', 'a'],
    ['b', 'c'],
    ['c', 'b'],
  ]
  const { layout } = layoutGraph(nodes, edges)
  assert.equal(new Set(layout.map((x) => x.join(','))).size, nodes.length)
  assert.ok(layout.flat().every((v) => v > 0 && v < 100))
  assert.equal(relation(nodes[0], nodes[1]), '承载')
  assert.equal(relation(nodes[1], nodes[2]), '依赖')
  assert.equal(relation(nodes[1], nodes[3]), '关联')
})

test('缺失读数不补零，地区故障、探针离线与公网目标独立', () => {
  const s = space('探针')
  const site = s.nodes.find((n) => n.id === 'site')
  s.probes = [{ id: 'p', target: 'site', ms: 90, failed: true }]
  assert.equal(probeRows(s)[0].state, 'down')
  s.probes[0].offline = true
  assert.equal(probeRows(s)[0].state, 'offline')
  assert.equal(reading(probeRows(s)[0], 'ms'), undefined)
  assert.equal(reading(site, 'ms'), 59)
  assert.equal(reading(site, 'cpu'), undefined)
  assert.equal(reading({ state: 'ok', cpu: 0 }, 'cpu'), 0)
  assert.equal(reading({ state: 'pending', cpu: 25 }, 'cpu'), undefined)
})

test('工作台按环境筛选历史，旧快照不会跟随当前读数和拓扑变化', () => {
  const s = space('演练')
  assert.deepEqual(Object.values(tabs), ['拓扑图', '资源明细', '性能趋势', '事件记录'])
  const [incident] = projectEvents(s, 'agency', '生产')
  assert.equal(incident.id, 'slow')
  assert.deepEqual(
    projectEvents(s, 'agency', '测试').map((e) => e.id),
    ['preflight'],
  )
  const findings = eventComparison(incident, groupNodes(s, 'agency', '生产'))
  assert.equal(findings.find((f) => f.text.includes('agency-api')).at, '09:14')
  assert.ok(findings.some((f) => f.text === 'Redis 仍为 3 ms'))
  assert.deepEqual(eventComparison(incident, groupNodes(s, 'agency', '测试')), [])
  const past = incident.frames.find((f) => f.at === incident.at)
  s.nodes.find((n) => n.id === 'agencyweb').projects = []
  s.edges = []
  assert.equal(snapshot(past, 'agency', '测试').nodes.length, 0)
  const { nodes, edges } = snapshot(past, 'agency', '生产')
  assert.ok(edges.some(([a, b]) => a === 'agencyweb' && b === 'gateway'))
  assert.equal(
    reading(
      nodes.find((n) => n.id === 'agencyweb'),
      'ms',
    ),
    undefined,
  )
  assert.equal(
    reading(
      nodes.find((n) => n.id === 'gateway'),
      'cpu',
    ),
    94,
  )
  assert.equal(
    reading(
      nodes.find((n) => n.id === 'cache'),
      'ms',
    ),
    3,
  )
  assert.equal(snapshot(incident.frames.at(-1), 'agency', '生产').nodes.find((n) => n.id === 'agencyweb').state, 'ok')
})
test('共享节点故障按项目切分存档，复测恢复不能覆盖故障读数', () => {
  const s = space('演练')
  const shared = s.nodes.find((n) => n.id === 'east')
  check(s, shared, false)
  const e = s.events[0]
  check(s, shared, true)
  assert.equal(e.frames.length, 2)
  for (const p of ['agency', 'thread']) {
    const f = snapshot(e.frames[0], p, '生产')
    assert.equal(f.nodes.find((n) => n.id === 'east').state, 'offline')
    assert.doesNotMatch(f.nodes.find((n) => n.id === 'east').detail, /CPU 26%/)
    assert.equal(snapshot(e.frames[1], p, '生产').nodes.find((n) => n.id === 'east').state, 'ok')
    assert.ok(f.nodes.every((n) => n.projects.includes(p)))
    assert.ok(f.edges.every((edge) => edge.every((id) => f.nodes.some((n) => n.id === id))))
    assert.ok(!projectEvents(s, p, '测试').includes(e))
  }
})
