import test from 'node:test'
import assert from 'node:assert/strict'
import {
  seed,
  manualPlan,
  changeKey,
  changes,
  discover,
  combine,
  suspended,
} from '../src/prototype/focus/connections.js'

import { providers, belongs, vendorName } from '../src/prototype/focus/providers.js'

test('each external binding belongs to one provider with field-specific instructions', () => {
  assert.equal(providers.length, 11)
  for (const p of providers) {
    assert.ok(p.guide && p.url.startsWith('https://'))
    for (const [mode, ids, secret, scope] of p.modes) {
      assert.ok((ids || secret) && scope)
      assert.deepEqual(
        providers.filter((row) => belongs(row, { vendor: vendorName(p, mode) })),
        [p],
      )
    }
  }
  for (const c of seed().filter((c) => c.kind !== '服务器')) {
    assert.equal(providers.filter((p) => belongs(p, c)).length, 1)
  }
  const cf = providers.find((p) => p.name === 'Cloudflare')
  assert.deepEqual(
    cf.modes.map((m) => m[1]),
    ['Zone ID', 'Account ID', 'Account ID'],
  )
})

test('ignored additions stay hidden on rescan without altering the original monitoring plan', () => {
  const links = seed(),
    agent = links.at(-1)
  const [q] = changes([agent], [])
  const project = combine(q, [agent.id], q.name, false)
  const updated = { ...agent, worker: true }
  const [delta] = changes([updated], [project])
  const ignored = [changeKey(delta)]
  assert.equal(changes([updated], [project], ignored).length, 0)
  assert.equal(changes([updated], [project], []).length, 1)
  assert.equal(changes([links[0], updated], [project], ignored).length, 1)
  assert.deepEqual(project.refs, [agent.id])
  assert.equal(project.worker, false)
})

test('blank and saved-only connections do not create candidates', () => {
  assert.deepEqual(discover(seed('new'), []), [])
  assert.deepEqual(
    discover(
      seed().map((c) => ({ ...c, synced: false })),
      [],
    ),
    [],
  )
})

test('two account scopes remain separate and expired grants cannot discover', () => {
  const links = seed()
  links[3].synced = true
  const [pine, lake] = discover(links, [])
  assert.deepEqual(lake.bindings, [links[1]])
  assert.equal(pine.bindings.length, 5)
  links[3].status = '正常'
  assert.deepEqual(discover(links, [])[1].bindings, [links[1], links[3]])
})

test('confirmed scope excludes skipped sources and repeated discovery preserves identity', () => {
  const links = seed()
  const [pine] = discover(links, [])
  const ids = [links[0].id, links[6].id]
  const project = combine(pine, ids, 'Docs', true)
  assert.deepEqual(project.sources, ['网站', 'Vercel', '服务器'])
  assert.equal(project.hostName, links[6].name)
  const [again] = discover(links, [project])
  assert.equal(again.name, 'Docs')
  assert.deepEqual(combine(again, ids, again.name, false), project)
})

test('revocation and scope reduction affect only the associated grant', () => {
  const links = seed()
  const [pine] = discover(links, [])
  const project = combine(
    pine,
    pine.bindings.map((c) => c.id),
    pine.name,
  )
  links[0].status = '授权失效'
  assert.deepEqual(suspended(project, links), [links[0]])
  links[0].status = '正常'
  links[0].scopes = ['shop']
  assert.deepEqual(suspended(project, links), [links[0]])
  links[0].scopes = ['pine']
  assert.deepEqual(suspended(project, links), [])
})

test('explicit HTTP site stays HTTP when merged with DNS in either order', () => {
  const dns = seed()[2]
  const web = {
    ...dns,
    id: 'http',
    kind: '网站',
    vendor: '网站',
    domain: 'pine.example',
    name: '松果文档',
    http: true,
    path: '/',
  }
  for (const links of [
    [dns, web],
    [web, dns],
  ]) {
    const result = discover(links, [])
    assert.equal(result.length, 1)
    assert.equal(result[0].http, true)
  }
})

test('agent discovery accepts new service once and keeps confirmed resources', () => {
  const agent = seed().at(-1)
  const [initial] = changes([agent], [])
  const approved = combine(initial, [agent.id], 'Docs', true)
  assert.deepEqual(changes([agent], [approved]), [])
  const next = { ...agent, worker: true }
  const [delta] = changes([next], [approved])
  assert.equal(delta.old, approved)
  const updated = combine(delta, [agent.id], approved.name, false)
  assert.equal(updated.worker, true)
  assert.equal(updated.reader, true)
  assert.deepEqual(updated.refs, approved.refs)
  assert.deepEqual(changes([next], [updated]), [])
})

test('adding an account to an existing host proposes only the new binding', () => {
  const links = seed(),
    agent = links.at(-1)
  const [group] = changes([agent], [])
  const old = combine(group, [agent.id], 'Docs', false)
  const [delta] = changes([agent, links[0]], [old])
  assert.deepEqual(delta.bindings, [links[0]])
  const result = combine(delta, [links[0].id], delta.name, false)
  assert.deepEqual(result.sources, ['网站', '服务器', 'Vercel'])
  assert.deepEqual(changes([agent, links[0]], [result]), [])
})

test('one confirmation consumes matching manual, Agent and platform evidence only once', () => {
  const links = seed('issue')
  const web = {key:'home',label:'网站',type:'网站',domain:'pine.example',path:'/',http:false}
  const plan = manualPlan(web, [], changes(links, []))
  assert.ok(plan.covered)
  assert.equal(plan.project.siteKey, 'pine')
  assert.equal(plan.project.refs.length, 5)
  assert.deepEqual(changes(links, [plan.project]).map(q=>q.siteKey), ['lake','shop','notes'])
  assert.equal(manualPlan(web, [plan.project], []).duplicate, plan.project)
  const dns = {key:'v6', type:'域名', method:'AAAA', label:'域名与 DNS', domain:web.domain}
  assert.equal(manualPlan(dns,[plan.project],[]).covered,false)
  const api = {...web,key:'api',label:'API 接口',type:'服务',path:'/health'}
  const {project} = manualPlan(api,[plan.project],[])
  assert.equal(project.checks.length,1)
  assert.equal(project.name,plan.project.name)
  assert.equal(manualPlan(api,[project],[]).duplicate,project)
})

test('manual first keeps ownership when an Agent is added later', () => {
  const {project} = manualPlan({key:'dns',type:'域名',label:'域名与 DNS',domain:'pine.example'},[],[])
  const [group]=changes(seed('issue').filter(c=>c.kind==='服务器'),[project])
  assert.equal(group.old,project)
  const job = {key:'job',label:'定时任务',name:'备份',type:'服务'}
  assert.equal(manualPlan(job,[project],[]).old,undefined)
  assert.equal(manualPlan(job,[project],[],project.name).old,project)
})

test('shared Agent keeps new workers scoped to the selected project', () => {
  const agent = seed('issue').at(-1)
  const projects = discover([agent], []).map(q => combine(q, [agent.id], q.name, false))
  assert.equal(projects.length, 3)
  const next = {...agent, worker: true, workerSite: 'shop'}
  assert.deepEqual(changes([next], projects).map(q => q.siteKey), ['shop'])
})
