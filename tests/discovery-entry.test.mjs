import test from 'node:test'
import assert from 'node:assert/strict'
import { matchEndpoints, additions } from '../src/console/findings.js'

import { businessCandidates, reviewScan } from '../src/console/discovery.js'
import { bindingProofs, dependencyHints } from '../src/console/business.js'

const app = (Provider, Project, domain, Issue = '') => ({
  Provider,
  Project,
  Issue,
  Snapshot: { Label: 'production', Domains: [domain] },
})
const catalog = {
  projects: [
    { id: 'a', title: 'Shop' },
    { id: 'b', title: 'Lab' },
  ],
  resources: [
    { kind: 'site', name: 'shop.example', projects: ['Shop'], host: 'east', protocol: 'https', checks: [{}] },
  ],
  inactive: [{ kind: 'site', name: 'archived.example' }],
  hosted: [
    app('vercel', 'a', 'SHOP.example'),
    app('railway', 'b', 'shop.example'),
    app('dns', 'b', 'dev.shop.example'),
    app('pages', 'a', 'old.example', 'stale'),
    app('workers', 'b', 'archived.example'),
  ],
}
test('同域名多项目不强制归属，区域与同主域不作为业务证据', () => {
  const [shop, dev] = matchEndpoints(['SHOP.example', 'shop.example', 'dev.shop.example'], catalog, [
    { host: 'west', title: 'Candidate', sites: ['shop.example'] },
  ])
  assert.deepEqual(shop.owners, ['Shop', 'Lab'])
  assert.deepEqual(shop.suggestions, ['Candidate'])
  assert.deepEqual(dev.owners, [])
  assert.deepEqual(dev.suggestions, [])
  assert.equal(shop.monitored, true)
})
test('增量排除已监控、已归档和失效来源，暂存域名去重', () => {
  const pending = [{ label: 'DNS', domains: ['shop.example', 'dev.shop.example', 'new.example'] }]
  assert.deepEqual(
    additions(catalog, pending).map((r) => r.domain),
    ['dev.shop.example', 'new.example'],
  )
  assert.equal(
    additions({ ...catalog, resources: [{ ...catalog.resources[0], protocol: 'http' }] })[0].domain,
    'shop.example',
  )
})

test('复扫只排除已确认的同一路由，换上游后重新核对', () => {
  const site = {
    kind: 'site',
    name: 'shop.example',
    projects: ['shop'],
    key: 'east/site/shop.example',
    evidence: 'route:edge/net/web',
  }
  const graph = {
    host: 'east',
    candidates: [site],
    edges: [{ from: site.key, to: 'east/edge', evidence: site.evidence }],
  }
  const key = '@web/site/https/shop.example'
  const c = {
    ...catalog,
    resources: [{ ...site, key, host: '', checks: [{}] }],
    edges: [{ ...graph.edges[0], from: key }],
  }
  assert.equal(businessCandidates(graph, c).length, 0)
  assert.equal(reviewScan({ graph }, c).rows[0].mode, 'defer')
  graph.edges[0].evidence = 'route:edge/net/v2'
  assert.equal(businessCandidates(graph, c).length, 1)
})
test('域名证据可关联 VPS，DNS 不能充当调用依赖', () => {
  const record = { ...app('dns', 'a', 'shop.example'), ID: 'z' }
  record.Snapshot.ID = 'z'
  const nodes = [catalog.resources[0], { key: '@web/platform/z', provider: 'dns', kind: 'platform' }]
  assert.equal(bindingProofs(nodes, [record], 'a')[0].type, 'DNS 同名记录')
  assert.deepEqual(
    dependencyHints([{ ...nodes[0], host: '' }, nodes[1]], { hosted: [record], edges: [] }, { id: 'a' }),
    [],
  )
})
