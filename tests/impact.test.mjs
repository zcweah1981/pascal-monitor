import test from 'node:test'
import assert from 'node:assert/strict'
import { impactPaths } from '../src/console/discovery.js'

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
