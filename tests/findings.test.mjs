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

test('从网址开始再接入 DNS 和部署，既有检查与用户修正保留，同域不同入口不合并', () => {
  const s = demoFindings()
  const dns = s.dnsAccounts,
    grants = s.grants
  s.dnsAccounts = []
  s.grants = {}
  s.findHosts = {}
  s.entries = ['https://www.shop.example.com/', 'https://other.example.com/']
  const [site, other] = findings(s).list
  assert.equal(site.items.length, 3)
  assert.notEqual(site.key, other.key)
  s.picks = { [site.key]: { name: '我的商城' } }
  confirmFindings(s, [site.key])
  const ids = s.nodes.map((x) => x.id)
  s.dnsAccounts = dns
  s.grants = grants
  const { list } = findings(s)
  const merged = list.find((g) => g.pid === site.pid)
  assert.equal(merged.name, '我的商城')
  assert.equal(merged.known.length, 3)
  assert.equal(merged.fresh.length, 12)
  assert.equal(list.length, 2)
  confirmFindings(s, [merged.key])
  assert.equal(s.nodes.length, 15)
  assert.ok(ids.every((id) => s.nodes.filter((x) => x.id === id).length === 1))
  assert.equal(s.projects.length, 1)
})
test('用户在拓扑预览取消连线后，确认和复扫均不能悄悄连回', () => {
  const s = demoFindings()
  const shop = findings(s).list[2]
  const [a, b] = shop.path.find((e) => e[3] === '完整域名一致')
  s.picks = { [shop.key]: { unlinked: [a + '|' + b] } }
  assert.equal(s.nodes.length, 0)
  confirmFindings(s, [shop.key])
  s.expandedScan = true
  confirmFindings(s, [shop.key])
  assert.equal(s.edges.filter((e) => e[4] === '完整域名一致').length, 2)
  assert.ok(!s.edges.some((e) => e[0] === a && e[1] === b))
})
test('手动网址补充已有 Caddy 入口不重复建项目和资源', () => {
  const s = demoFindings()
  s.entries = ['https://pine.example/']
  const { list } = findings(s)
  assert.equal(list.length, 3)
  assert.equal(list[0].items.length, 5)
  assert.ok(list[0].sources.includes('手动网址'))
})

test('先确认网址再安装 Agent，代理入口复用三项历史检查，复扫只新增服务', () => {
  const s = demoFindings()
  const hosts = s.findHosts
  s.findHosts = {}
  s.grants = {}
  s.dnsAccounts = []
  s.entries = ['https://pine.example/']
  const [site] = findings(s).list
  confirmFindings(s, [site.key])
  s.findHosts = hosts
  const [g] = findings(s).list
  assert.equal(g.pid, site.pid)
  assert.equal(g.known.length, 3)
  assert.equal(g.fresh.length, 2)
  s.picks[g.key] = { env: { [g.conflicts[0].id]: '生产' } }
  confirmFindings(s, [g.key])
  assert.equal(s.projects.length, 1)
  assert.equal(s.nodes.length, 7)
  const web = s.nodes.find((n) => n.type === '网站')
  const proxy = s.nodes.find((n) => n.name === 'caddy-edge')
  assert.ok(s.edges.some(([a, b]) => a === web.id && b === proxy.id))
})
