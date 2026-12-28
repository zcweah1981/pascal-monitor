import test from 'node:test'
import assert from 'node:assert/strict'
import { deskRows, savedSources, signature, stamp } from '../src/console/desk.js'

const catalog = { projects: [], resources: [], ignored: [] }
const fixture = (id, name, env, domains, provider = 'vercel') => ({
  ID: id,
  Provider: provider,
  Snapshot: { ID: id, Name: name, Label: env, Env: env, Domains: domains },
  Checked: 1000,
})

test('分离生产和预览，同域多来源只提一次，数据库不创建业务', () => {
  const sources = savedSources(
    {
      Sources: [
        fixture('a', 'Shop', 'production', ['www.shop.example']),
        fixture('b', 'Shop', 'preview', ['preview.shop.example']),
        fixture('zone', 'shop.example', 'dns', ['www.shop.example'], 'dns'),
        fixture('db', 'Shop', 'production', [], 'supabase'),
      ],
    },
    1000000,
  )
  const rows = deskRows(catalog, [], sources)
  assert.equal(rows.length, 5)
  assert.deepEqual(rows.find((n) => n.key === 'cloud:db').titles, [])
  assert.deepEqual(rows.find((n) => n.key === 'https://preview.shop.example').titles, ['Shop 测试'])
  const web = rows.find((n) => n.name === 'www.shop.example')
  assert.deepEqual(web.titles, ['Shop'])
  assert.match(web.source, /dns/)
  assert.match(web.source, /vercel/)
})
test('主机和代理按实际项目共享，保留不同主机的实例，已登记与排除的键不再推荐', () => {
  const scans = ['a', 'b'].map((host) => ({
    items: ['store', 'blog'].map((title) => ({ host, title, sites: [], services: ['web'], roles: ['web'] })),
    scan: {
      revision: 3,
      graph: {
        host,
        candidates: ['host', 'proxy', 'web'].map((name) => ({
          name,
          key: host + '/' + name,
          projects: name === 'host' ? [] : name === 'proxy' ? ['blog', 'store'] : ['blog'],
          kind: name === 'host' ? 'host' : 'container',
        })),
      },
    },
  }))
  const rows = deskRows({ ...catalog, ignored: ['a/web'], resources: [{ key: 'b/web', projects: [] }] }, scans, [])
  assert.equal(rows.length, 4)
  for (const n of rows) assert.deepEqual([...n.titles].sort(), ['blog', 'store'])
  assert.equal(new Set(rows.map((n) => n.key)).size, 4)
})
test('过期和失效来源不可直接确认，已接入平台增量继续显示', () => {
  const zone = fixture('zone', 'shop.example', 'dns', ['www.shop.example'], 'dns')
  const cold = savedSources({ Sources: [zone] }, 1600000)
  assert.equal(deskRows(catalog, [], cold)[0].stale, true)
  assert.equal(deskRows(catalog, [], savedSources({ Sources: [{ ...zone, Issue: 'denied' }] })).length, 0)
  const active = { ...catalog, hosted: [zone] }
  assert.equal(deskRows(active, [], cold)[0].stale, false)
})

test('单次任务不进入常驻服务，纠正按逻辑键和项目 ID 保存，证据变化后重新核对', () => {
  const unit = { kind: 'systemd', key: 'h/systemd/store.service', name: 'store.service', projects: ['store'], evidence: 'systemd-local' }
  const c = { projects: [{ id: 'p', title: '商城' }], resources: [] }
  const rows = (n, d) => deskRows(c, [{ items: [], scan: { revision: 7, graph: { host: 'h', candidates: [n] } } }], [], d)[0]
  const d = { Decisions: { [unit.key]: { Mode: 'assign', Evidence: unit.evidence, Projects: ['p'] } } }
  assert.deepEqual(rows(unit).titles, [])
  assert.deepEqual(rows(unit, d).titles, ['商城'])
  c.projects[0].title = '新名称'
  assert.deepEqual(rows(unit, d).titles, ['新名称'])
  assert.equal(rows({ ...unit, evidence: 'systemd-oneshot' }, d).bucket, '单次任务')
  assert.equal(rows({ ...unit, key: 'other' }, d).memory, '')
  c.projects.length = 0
  assert.equal(rows(unit, d).changed, true)
  assert.equal(rows({ ...unit, name: 'pascal-0123456789abcdef.service' }).bucket, '采集与运维')
})
test('快照换版、容器替换、宿主机项目列表变化不重复提醒，来源变化要提示', async () => {
  const n = { kind: 'container', key: 'h/app', source: 'h', projects: ['a','b'] }
  assert.equal(await stamp(signature(n)), await stamp(signature({ ...n, revision: 3, instance: 'new', projects: ['b','a'] })))
  assert.notEqual(signature(n), signature({ ...n, source: 'dns' }))
  assert.equal(signature({ ...n, kind: 'host' }), signature({ ...n, kind: 'host', projects: ['new'] }))
})
