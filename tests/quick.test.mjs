import test from 'node:test'
import assert from 'node:assert/strict'
import { space, website, project } from '../src/prototype/studio/model.js'
import { accounts, vendors, candidates, addChecks } from '../src/prototype/studio/dns.js'
const demo = () => ({
  ...space('演示', true),
  dnsAccounts: vendors.map(([name], i) => ({ id: String(i), name, account: accounts[i % 2], zone: 'example.com' })),
})
test('DNS 多厂商同名记录不重复建资源，预览无副作用，重新发现保留监控状态', () => {
  const s = demo()
  const rows = candidates(s)
  assert.equal(rows.length, 4)
  assert.equal(rows[0].sources.length, 7)
  assert.deepEqual(rows[0].types, ['A', 'AAAA'])
  assert.equal(s.nodes.length, 0)
  const entries = rows.map((n) => ({ ...n, scope: 'pine/' + n.env }))
  assert.deepEqual(addChecks(s, entries, [project('pine', '站点')]), ['pine/生产', 'pine/测试'])
  s.nodes[0].state = 'down'
  addChecks(s, entries, [])
  assert.equal(s.nodes.length, 12)
  assert.equal(s.nodes[0].state, 'down')
  assert.equal(s.edges.length, 8)
  s.dnsAccounts = []
  assert.deepEqual(candidates(s), [])
  assert.equal(s.nodes.length, 12)
})
test('不同账号的区域分开，已有站点复用。冲突和归档不能重复接入', () => {
  const s = demo()
  s.dnsAccounts[1].zone = 'example.org'
  assert.equal(candidates(s).length, 7)
  s.projects.push(project('p', '已有项目'))
  s.nodes = website('shop.example.com', 'p', '生产')
  const [row] = candidates(s)
  assert.equal(row.suggested, 'p/生产')
  const pick = [{ ...row, scope: 'p/生产' }]
  s.nodes[0].state = 'archived'
  assert.deepEqual(addChecks(s, pick, []), [])
  s.nodes[0].state = 'ok'
  s.nodes[2].env = '测试'
  assert.deepEqual(addChecks(s, pick, []), [])
  assert.equal(s.edges.length, 0)
})
