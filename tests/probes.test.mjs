import test from 'node:test'
import assert from 'node:assert/strict'
import { compareChecks, probeOverview } from '../src/console/vantage.js'
import { publicDomain, installCommand } from '../src/console/install.js'

test('多点判断只使用在线的新读数，离线和证书风险不等于网站故障', () => {
  const point = (State, At = 500) => ({ State, At })
  const sample = (state, value = 'online') => ({ Host: 'east', State: value, Latest: point(state) })
  const site = { kind: 'site', checks: [{ kind: 'http', seconds: 60 }], latest: point('ok') }
  const pending = { State: 'online', Latest: null }
  assert.equal(compareChecks(site), '')
  assert.equal(compareChecks({...site,vantages:[sample('bad','offline'),pending]}),'外部读数不足')
  assert.equal(compareChecks({...site,vantages:[sample('bad'),sample('ok')],latest:point('bad')}),'各地结果不一致')
  assert.equal(compareChecks({ ...site, vantages: [pending] }), '外部读数不足')
  assert.equal(compareChecks({ ...site, vantages: [pending, sample('ok')] }), '部分探针无同期读数')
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

test('双区实测时序：仅美国路径连续 503，欧洲与控制台正常，恢复后不沿用旧故障', () => {
  const point = (At, Code = 200) => ({ At, Code, Days: 59, State: Code === 200 ? 'ok' : 'bad' })
  const compare = (local, us, eu) => compareChecks({
    kind: 'site', checks: [{ kind: 'http', seconds: 60 }], latest: point(local),
    vantages: [
      { Host: 'us', State: 'online', Latest: us },
      { Host: 'eu', State: 'online', Latest: eu },
    ],
  })
  // 首次三点正常时控制台采样记为第 1 秒，保留实际采样间隔。
  assert.equal(compare(1, point(7), point(7)), '多点正常')
  assert.equal(compare(62, point(68, 503), point(70)), '各地结果不一致')
  assert.equal(compare(122, point(129, 503), point(133)), '各地结果不一致')
  assert.equal(compare(182, point(129, 503), point(133)), '各地结果不一致')
  assert.equal(compare(182, point(189), point(196)), '多点正常')
  assert.equal(compare(242, point(129, 503), point(196)), '部分探针无同期读数')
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

test('探针精确授权非根路径，不接受查询、转义、路径跳转和命令字符', () => {
  const cmd = target => installCommand({mode:'probe',domains:[target],host:'edge',origin:'https://app.example',
    hashes:{amd64:'a'.repeat(64),arm64:'b'.repeat(64)}})
  assert.ok(cmd('https://app.example/status/live').includes('-domains https://app.example/status/live'))
  for (const target of ['app.example/path','https://app.example/a/../b','https://app.example/%2f','https://app.example/a?x','https://app.example/a;id','https://app.example//b','https://app.example/a#b']) {
    assert.equal(cmd(target),'')
  }
})
