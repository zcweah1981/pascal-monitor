import test from 'node:test'
import assert from 'node:assert/strict'
import { reviewScan, changes } from '../src/console/discovery.js'

const n = (key, kind, rest = {}) => ({
  key, kind, name: key, projects: ['shop'], recommended: true, evidence: 'host', ...rest,
})
const make = (nodes, docker = 'ok', proxy = 'ok', edges = []) => ({
  graph: { candidates: nodes, docker, proxy, host: 'west', edges }, states: {},
})
const known = (node, monitor = true) => ({
  ...node, host: 'west', projects: ['手工调整'], checks: monitor ? [{ kind: node.kind }] : [],
})
const host = n('west/host', 'host')
const web = n('west/compose/shop/web/1', 'container', { instance: 'old' })
const db = n('west/compose/shop/db/1', 'database', { instance: 'db' })
const site = n('west/site/store.example', 'site')
const extra = n('west/compose/shop/new/1', 'container')
const catalog = { resources: [known(host), known(web, false), known(db), known(site), { ...known(host), host: 'east', key: 'east/host' }], edges: [], ignored: [] }

test('review keeps manual projects and distinct ignore, defer and record decisions on replacement', () => {
  const snap = make([host, { ...web, instance: 'new' }, db, site, extra])
  const { rows, absent } = reviewScan(snap, catalog)
  assert.equal(absent.length, 0)
  assert.deepEqual(rows.map((r) => r.mode), ['monitor','record','monitor','monitor','defer'])
  assert.deepEqual(rows[1].projects, ['手工调整'])
  assert.equal(rows[1].change, '实例替换')
  assert.equal(rows[1].prior.instance, 'old')
  assert.equal(rows[4].change, '新增待确认')
  const retry = reviewScan(snap, { ...catalog, ignored: [extra.key] }).rows[4]
  assert.equal(retry.mode, 'ignore')
  assert.equal(retry.change, '已跳过')
  const initial = reviewScan(snap, { ...catalog, resources: [catalog.resources.at(-1)] })
  assert.equal(initial.rows[4].mode, 'monitor')
})

test('review separates partial observation, disappearance and held configuration per module', () => {
  const limited = make([host], 'denied', 'unchecked')
  const { absent } = reviewScan(limited, catalog)
  assert.deepEqual(absent.map((r) => r.change), ['Docker 权限不足','Docker 权限不足','代理未检查'])
  assert.equal(changes(limited,make([host,web]))[0][1], 'Docker 权限不足')
  assert.deepEqual(reviewScan(make([host,web]), catalog).absent.map((r) => r.change), ['本次未见','本次未见'])
  assert.equal(reviewScan(make([host,site], 'denied'), catalog).rows[1].mode, 'defer')
})

test('review ignores unrelated cross-host links but identifies local route changes', () => {
  const graph = make([host,web,site,db])
  const linked = { ...catalog, edges: [{from:web.key,to:'east/db',evidence:'manual:cross-host'}] }
  assert.equal(reviewScan(graph,linked).rows[1].change, '未变化')
  graph.graph.edges.push({from:site.key,to:web.key,evidence:'route:edge/net/web'})
  assert.equal(reviewScan(graph,linked).rows[2].change, '依赖变化')
})

test('inactive keys require a fresh review even after archiving the entire host', () => {
  const snap = make([host, web, extra])
  const inactive = [
    { ...known(host), lifecycle: { Status: 'archived', Monitored: true, At: 100 } },
    { ...known(web), lifecycle: { Status: 'removed', At: 100 }, projects: [] },
  ]
  const review = reviewScan(snap, { ...catalog, resources: [], inactive })
  assert.equal(review.initial, false)
  assert.deepEqual(review.rows.map((r) => r.mode), ['defer', 'defer', 'defer'])
  assert.deepEqual(review.rows[0].projects, ['手工调整'])
  assert.deepEqual(review.rows[1].projects, ['shop'])
  assert.equal(review.rows[0].change, '已归档')
  assert.equal(review.rows[1].change, '已移除')
  assert.deepEqual(review.absent, [])
})
