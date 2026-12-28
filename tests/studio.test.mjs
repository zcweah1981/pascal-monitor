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
    ['preview'],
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
