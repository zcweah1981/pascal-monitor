import test from 'node:test'
import assert from 'node:assert/strict'
import { impactPaths, incidentScope, rankCauses, websiteSignals } from '../src/console/discovery.js'

test('共享依赖沿确认路径反查，自动路由不能串联不同环境', () => {
  const edges = [
    { from: 'a', to: 'shared', evidence: 'manual:source:production' },
    { from: 'b', to: 'shared', evidence: 'manual:source:production' },
    { from: 'proxy', to: 'a', evidence: 'route:site/api' },
    { from: 'other', to: 'proxy', evidence: 'manual:source:preview' },
  ]
  const paths = impactPaths(edges, 'shared', true)
  assert.deepEqual([...paths.keys()], ['a', 'b', 'proxy'])
  assert.deepEqual(paths.get('proxy'), ['shared', 'a', 'proxy'])
})

test('内容失败不传播到域名和兄弟网址，证书异常可定位关联网址', () => {
  const edges = [
    { from: 'dns', to: 'site', evidence: 'route-domain' },
    { from: 'tls', to: 'site', evidence: 'tls-site' },
    { from: 'tls', to: 'api', evidence: 'tls-site' },
    { from: 'site', to: 'proxy', evidence: 'route:web' },
  ]
  assert.deepEqual([...websiteSignals(edges, 'site').context], ['dns', 'tls'])
  assert.equal(websiteSignals(edges, 'site').affected.size, 0)
  assert.deepEqual([...websiteSignals(edges, 'tls').affected], ['site', 'api'])
})

test('共享代理只沿匹配的上游证据传播影响，离开入口后可追溯域名', () => {
  const edges = [
    { from: 'dns', to: 'site', evidence: 'route-domain' },
    { from: 'site', to: 'proxy', evidence: 'route:p/net/web' },
    { from: 'other', to: 'proxy', evidence: 'route:p/net/other' },
    { from: 'proxy', to: 'web', evidence: 'route:p/net/web' },
    { from: 'proxy', to: 'worker', evidence: 'route:p/net/other' },
  ]
  const upstream = impactPaths(edges, 'web', true)
  assert.deepEqual(upstream.get('dns'), ['web', 'proxy', 'site', 'dns'])
  assert.equal(upstream.has('other'), false)
  assert.equal(impactPaths(edges, 'site').has('worker'), false)
  assert.equal(impactPaths(edges, 'proxy', true).size, 3)
  assert.equal(impactPaths([...edges, { from: 'site', to: 'dns', evidence: 'loop' }], 'dns').has('dns'), false)
})

test('优先排查更早失效的直接依赖，排除共享代理后未匹配的服务', () => {
  const event = { Key: 'site', Rule: 'check', Opened: 20 }
  const catalog = {
    resources: ['site', 'proxy', 'web', 'other'].map(key => ({
      key, kind: key === 'site' ? 'site' : 'container', host: 'a',
      latest: { State: key === 'proxy' ? 'ok' : 'bad', Text: '异常' },
    })),
    edges: [
      { from: 'site', to: 'proxy', evidence: 'route:p/web' },
      { from: 'proxy', to: 'web', evidence: 'route:p/web' },
      { from: 'proxy', to: 'other', evidence: 'route:p/other' },
    ],
    events: [event, { Key: 'web', Rule: 'check', Opened: 10 }, { Key: 'other', Rule: 'check', Opened: 9 }],
  }
  const ranked = rankCauses(event, catalog)
  assert.deepEqual(ranked.map(r => r.node.key), ['web', 'site'])
  assert.ok(ranked[0].score > ranked[1].score)
  assert.ok(ranked[0].reasons.includes('先于所选故障触发'))
  catalog.events[1].Opened = 40
  assert.equal(rankCauses(event, catalog)[0].node.key, 'site')
  catalog.events.push({ Key: 'other', Rule: 'offline', Opened: 1 })
  assert.equal(rankCauses(event, catalog).some(r => r.node.key === 'other'), false)
  assert.equal(rankCauses(catalog.events[1], catalog)[0].node.key, 'other')
})

test('托管授权失效只影响同步，不能作为网站停机原因', () => {
  const site = {key:'site',kind:'site',projects:['网站'],latest:{State:'bad',Text:'HTTP 503'}}
  const api = {key:'api',kind:'platform',projects:['托管'],latest:{State:'unknown',Text:'授权失效'}}
  const auth = {Key:'api', Rule:'authorization', Opened:10}
  const outage = {Key:'site', Rule:'check', Opened:20}
  const catalog = {resources:[site,api],edges:[{from:'site',to:'api',evidence:'manual:source:production'}],events:[auth,outage]}
  const index = new Map(catalog.resources.map(n=>[n.key,n]))
  assert.deepEqual(incidentScope(auth,catalog,index).compare, [site])
  assert.deepEqual(incidentScope(outage,catalog,index).compare, [api])
  assert.deepEqual([...incidentScope(auth,catalog,index).projects], ['托管'])
  assert.deepEqual(rankCauses(outage,catalog).map(r=>r.node.key), ['site'])
  assert.deepEqual([...incidentScope({...auth,Rule:'check'},catalog,index).projects].sort(), ['托管','网站'].sort())
})
