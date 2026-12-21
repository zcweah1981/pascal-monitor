import test from 'node:test'
import assert from 'node:assert/strict'
import { compareChecks, probeOverview } from '../src/console/vantage.js'
import { publicDomain } from '../src/console/install.js'

test('多点判断只使用在线的新读数，离线和证书风险不等于网站故障', () => {
  const point = (State, At = 500) => ({ State, At })
  const sample = (state, value = 'online') => ({ Host: 'east', State: value, Latest: point(state) })
  const site = { kind: 'site', checks: [{ kind: 'http', seconds: 60 }], latest: point('ok') }
  assert.equal(compareChecks(site), '')
  assert.equal(compareChecks({ ...site, vantages: [sample('bad', 'offline')] }), '外部探针离线')
  assert.equal(compareChecks({ ...site, vantages: [sample('unknown')] }), '外部读数不足')
  assert.equal(compareChecks({ ...site, vantages: [sample('ok')] }), '多点正常')
  assert.equal(compareChecks({ ...site, vantages: [sample('warn')] }), '存在超限')
  assert.equal(compareChecks({ ...site, vantages: [sample('bad')] }), '外部路径异常')
  assert.equal(compareChecks({ ...site, latest: point('bad'), vantages: [sample('ok')] }), '控制台路径异常')
  assert.equal(compareChecks({ ...site, latest: point('bad'), vantages: [sample('bad')] }), '多点异常')
  assert.equal(
    compareChecks({ ...site, latest: point('unknown'), vantages: [sample('ok')] }),
    '控制台读数不足',
  )
  assert.equal(
    compareChecks({ ...site, latest: point('ok', 100), vantages: [sample('bad')] }),
    '采样时间不一致',
  )
  assert.equal(
    compareChecks({
      ...site,
      latest: point('bad'),
      dns: point('ok'),
      kind: 'domain',
      vantages: [sample('ok')],
    }),
    '多点正常',
  )
  assert.equal(
    compareChecks({ ...site, latest: { ...point('bad'), Days: 5, Code: 200 }, vantages: [sample('ok')] }),
    '存在超限',
  )
  assert.equal(
    compareChecks({ ...site, latest: point('bad'), vantages: [sample('bad'), sample('ok')] }),
    '各地结果不一致',
  )
})

test('简报单列探针状态和控制台连通性，区分待配对与失联', () => {
  const active = { State: 'online', Control: 'ready' }
  assert.equal(probeOverview(), '')
  assert.equal(probeOverview([active]), '1 / 1 在线')
  assert.equal(
    probeOverview([active, { State: 'pending' }, { State: 'paired' }]),
    '1 / 3 在线 · 1 待配对 · 1 等待心跳',
  )
  assert.equal(
    probeOverview([
      active,
      { State: 'offline', Control: 'unready' },
      { State: 'online', Control: 'unreachable' },
    ]),
    '2 / 3 在线 · 1 离线 · 1 处控制台检查未通过',
  )
  for (const addr of ['127.1', '010.0.1.1', 'intranet.internal', 'a.example/login'])
    assert.equal(publicDomain(addr), false)
  assert.equal(publicDomain('site-2.example'), true)
})
