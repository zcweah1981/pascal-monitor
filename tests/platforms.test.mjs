import test from 'node:test'
import assert from 'node:assert/strict'
import { assign, space, project, impact, snapshot, resource, check } from '../src/prototype/studio/model.js'
import {
  sampleBridge,
  discover,
  authorize,
  catalog,
  propose,
  commitPlan,
  recommend,
  forget,
  keyFor,
} from '../src/prototype/studio/platforms.js'
const live = (k) => keyFor('生产', k)
const rows = () => catalog('生产').map((n) => assign(n, ['shop/生产']))
const empty = () => space('演示', true)
test('逐个平台只读授权，按上游环境过滤，撤销保留已确认关系与独立公网结果', () => {
  const s = empty()
  assert.deepEqual(discover(s, '生产'), [])
  authorize(s, 'Vercel', true, '生产')
  assert.deepEqual(
    discover(s, '生产').map((x) => x.provider),
    ['Vercel'],
  )
  assert.deepEqual(discover(s, '测试'), [])
  const linked = sampleBridge()
  const count = linked.edges.length
  authorize(linked, 'Cloudflare', false)
  assert.equal(linked.edges.length, count)
  assert.equal(linked.nodes.find((n) => n.id === live('site')).state, 'ok')
  assert.equal(linked.nodes.find((n) => n.id === live('edge')).state, 'denied')
  assert.equal(impact(linked.nodes, linked.edges, live('db')).length, 3)
  authorize(linked, 'Cloudflare', true, '测试')
  assert.equal(linked.nodes.find((n) => n.id === live('edge')).state, 'denied')
  assert.equal(linked.nodes.find((n) => n.id === keyFor('测试', 'edge')).state, 'pending')
})
test('同一平台项目跨环境推荐，重名与其他平台同标识不触发合并', () => {
  const s = empty()
  const front = rows().find((n) => n.provider === 'Vercel')
  s.nodes.push(front)
  const test = catalog('测试')
  assert.deepEqual(recommend(s, test), ['shop'])
  front.provider = 'Railway'
  assert.deepEqual(recommend(s, test), [])
  front.provider = 'Vercel'
  front.state = 'denied'
  assert.deepEqual(recommend(s, test), [])
})
test('唯一同网址检查可复用，域名后缀、重复证据和跨环境不建立关联', () => {
  const s = empty()
  const site = resource('my-check', '我的站点', '网站', 'shop', 'HTTP 200', { url: 'https://shop.example.com/' })
  s.nodes.push(site)
  authorize(s, 'Cloudflare', true)
  const entries = discover(s, '生产')
  assert.equal(entries[0], site)
  const edge = assign(entries[1], ['shop/生产'])
  assert.equal(propose(s, entries)[0].kind, '关联')
  assert.equal(propose(s, [...entries, { ...site, id: 'duplicate' }]).length, 0)
  assign(edge, ['shop/测试'])
  assert.equal(propose(s, entries).length, 0)
  assign(edge, ['shop/生产'])
  site.url = 'https://test.shop.example.com/'
  assert.equal(propose(s, entries).length, 0)
})
test('已有 Vercel 公网检查按网址与环境复用，重复记录保留待核对', () => {
  const s = empty()
  authorize(s, 'Vercel', true)
  const site = resource('web', '我的站点', '网站', 'shop', 'HTTP 200', { url: 'https://www.shop.example.com/' })
  s.nodes.push(site, { ...site, id: 'duplicate' }, { ...site, id: 'qa', env: '测试' })
  const list = discover(s, '生产').map((n) => assign(n, ['shop/生产']))
  assert.equal(list.length, 3)
  assert.equal(propose(s, list).length, 0)
  assert.equal(propose(s, list.slice(1))[0].kind, '关联')
})
test('确认与纠正按环境保存，跳过和未提交的修改不创建依赖，复扫不会重复入库', () => {
  const s = empty(),
    nodes = rows(),
    projects = [project('shop', '星桥商城')]
  const links = propose(s, nodes)
  assert.equal(links.length, 6)
  links[0].action = 'ignore'
  links[1].action = 'review'
  Object.assign(
    links.find((x) => x.from === live('worker') && x.to === live('db')),
    { action: 'accept', target: live('api') },
  )
  for (let i = 0; i < 2; i++) commitPlan(s, projects, nodes, links)
  assert.equal(s.projects.length, 1)
  assert.equal(s.nodes.length, 7)
  assert.ok(s.nodes.every((n) => n.state === 'pending'))
  assert.equal(s.edges.length, 1)
  assert.deepEqual(s.edges[0].slice(0, 3), [live('worker'), live('api'), 'shop/生产'])
  assert.equal(propose(s, nodes).filter((x) => x.ignored).length, 2)
})
test('故障反查不经过域名绑定，环路不重复。纠正实时依赖不改历史证据', () => {
  const s = sampleBridge(true),
    event = s.events[0]
  const users = event.paths[0].users
  assert.deepEqual([...users].sort(), ['Shop Web', 'Shop Edge', 'Orders API', '订单队列'].sort())
  assert.match(event.paths[0].entry, /HTTP 200/)
  const db = s.nodes.find((n) => n.id === live('db'))
  check(s, db, true)
  forget(
    s,
    s.edges.find((e) => e[0] === live('api') && e[1] === db.id),
    'shop/生产',
  )
  assert.equal(impact(s.nodes, s.edges, db.id).length, 1)
  const graph = snapshot(event.frames[0], 'shop', '生产')
  graph.edges.push([db.id, live('edge'), 'shop/生产', '依赖'])
  assert.equal(impact(graph.nodes, graph.edges, db.id).length, 4)
  assert.equal(event.paths[0].users.length, 4)
  assert.equal(snapshot(event.frames[0], 'shop', '测试').nodes.length, 0)
})
test('共享资源解除一处承载，保留其他项目和环境的既有关系', () => {
  const s = empty()
  s.nodes = rows()
    .slice(-2)
    .map((n) => assign(n, ['shop/生产', 'other/测试']))
  s.edges = [[live('worker'), live('host')]]
  forget(s, s.edges[0], 'shop/生产')
  assert.equal(snapshot(s, 'shop', '生产').edges.length, 0)
  assert.equal(snapshot(s, 'other', '测试').edges.length, 1)
})
