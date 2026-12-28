import test from 'node:test'
import assert from 'node:assert/strict'
import { demoFindings, findings, confirmFindings } from '../src/prototype/studio/findings.js'
import { scopes } from '../src/prototype/studio/model.js'

const all = (s) => findings(s).list.map((g) => g.key)
test('发现只做预览，同一网址归并，冲突和未归类资源不进入批量确认', () => {
  const s = demoFindings()
  const { list, infra, loose } = findings(s)
  assert.deepEqual(
    list.map((g) => g.state),
    ['需确认', '可直接监控', '可直接监控'],
  )
  assert.equal(infra.length, 2)
  assert.deepEqual(
    loose.map((n) => n.name),
    ['worker-07', 'Shop DB'],
  )
  assert.equal(list[2].items.filter((n) => n.type === '网站').length, 4)
  assert.equal(s.nodes.length + s.projects.length, 0)
  confirmFindings(s, all(s))
  assert.deepEqual(
    s.projects.map((p) => p.name),
    ['蓝鲸相册', '星桥商城'],
  )
  assert.equal(s.nodes.length, 20)
  assert.ok(s.nodes.every((n) => n.state === 'pending'))
  assert.equal(s.edges.filter((e) => e[4] === '完整域名一致').length, 3)
  const before = structuredClone(s)
  confirmFindings(s, all(s))
  assert.deepEqual(s, before)
})
test('纠正、跳过和手动指定在复扫后保留，旧状态与跨环境边界不变', () => {
  const s = demoFindings()
  const {
    list: [pine, album, shop],
    loose: [worker],
  } = findings(s)
  const id = pine.conflicts[0].id
  const skip = pine.items[0].id
  s.picks = { [pine.key]: { env: { [id]: '测试' }, skip: [skip] }, [shop.key]: { ignore: true } }
  s.placement = { [worker.id]: { key: album.key, env: '测试' } }
  confirmFindings(s, [album.key])
  const host = s.nodes.find((n) => n.type === '服务器')
  host.state = 'paused'
  confirmFindings(s, all(s))
  s.expandedScan = true
  assert.deepEqual(
    findings(s).list.map((g) => [g.name, g.state, g.fresh.length]),
    [
      ['松果文档', '可直接监控', 1],
      ['蓝鲸相册', '已接入', 0],
      ['北辰笔记', '可直接监控', 1],
      ['星桥商城', '已忽略', 18],
    ],
  )
  confirmFindings(s, all(s))
  assert.equal(s.projects.length, 3)
  assert.equal(s.nodes.filter((n) => n.type === '服务器').length, 1)
  assert.equal(host.state, 'paused')
  assert.ok(
    findings(s)
      .list.find((g) => g.key === album.key)
      .known.some((n) => n.id === worker.id),
  )
  assert.equal(s.nodes.find((n) => n.id === id).env, '测试')
  assert.equal(s.nodes.find((n) => n.id === worker.id).env, '测试')
  assert.ok(!s.nodes.some((n) => n.id === skip))
  for (const [a, b, k] of s.edges)
    for (const i of [a, b]) assert.ok(scopes(s.nodes.find((n) => n.id === i)).includes(k))
  const proxy = s.nodes.find((n) => n.name === 'caddy-edge')
  assert.deepEqual(scopes(proxy).sort(), [album.pid + '/生产', pine.pid + '/生产', pine.pid + '/测试'].sort())
  for (const k of scopes(proxy))
    assert.ok(
      s.edges.some((e) => e[1] === host.id && e[2] === k && e[0] === pine.shared.find((n) => n.id !== host.id).id),
    )
})
test('没有匹配域名时，不把多家云平台的不同应用直接归在同一项目', () => {
  const s = demoFindings()
  s.findHosts = {}
  s.dnsAccounts = []
  const { list } = findings(s)
  assert.equal(list.length, 3)
  assert.ok(list.every((g) => g.items.filter((n) => n.type === '托管应用').length === 1))
})
