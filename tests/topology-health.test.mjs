import test from 'node:test'
import assert from 'node:assert/strict'
import { projectHealth, nodeImpact, inventoryHint, coverageMap, projectEffects } from '../src/console/topologyHealth.js'
import { deskRows, signature, runLabel } from '../src/console/desk.js'

test('仅登记节点只匹配同项目同类型的唯一公网检查，包括其他主机发现的入口', () => {
  const n = { ...resource('a','site','shop'), checks: [] }
  const publicSite = { ...n, key:'b', host:'', checks:[{kind:'http'}] }
  const hint = (...resources) => inventoryHint(n, {resources})
  assert.equal(hint(publicSite).peer, publicSite)
  assert.equal(hint({...publicSite,host:'other'}).peer.host,'other')
  for (const alt of [{kind:'domain'}, {protocol:'http'}, {projects:['other']}, {checks:[{kind:'tls'}]}, {checks:[]}])
    assert.equal(hint({...publicSite,...alt}).peer, undefined)
  assert.equal(hint(publicSite, {...publicSite,key:'c'}).peer, undefined)
  // The public check can include an extra response assertion. It still checks the same URL.
  assert.equal(hint({...publicSite,assertion:{Status:200}}).peer.key,'b')
  for (const name of ['a:8443','a/ready','a?check=1']) assert.equal(hint({...publicSite,name}).peer,undefined)
  n.projects = ['shop','second']
  assert.equal(hint(publicSite).peer,undefined)
  n.projects = []
  assert.equal(hint().title,'需核对归属')
  n.evidence = 'proxy-routes'
  assert.equal(hint().title,'共享依赖')
  assert.match(runLabel({state:'success',next:100}), /计划触发/)
})

const resource = (key, kind, project) => ({ key, name: key, kind, projects: [project], checks: [{}], host: 'h' })
test('拓扑按资源键去重，分开登记、缺读数、告警和恢复', () => {
  const a = resource('a', 'container', 'shop'),
    b = resource('b', 'container', 'shop'),
    c = resource('c', 'site', 'shop')
  a.latest = { At: 20, State: 'bad' }
  b.latest = { At: 21, State: 'unknown' }
  c.checks = []
  const v = projectHealth(
    [a, b, c],
    [
      { Key: 'a', Ended: 0 },
      { Key: 'a', Ended: 0 },
      { Key: 'b', Ended: 12 },
    ],
  )
  assert.deepEqual([v.issues, v.gaps, v.inventory, v.checked], [[a], [b], [c], 1])
})
test('故障路径不跨共享代理串到其他站点，失联时保留独立公网结论', () => {
  const a = resource('a', 'site', 'a'),
    b = resource('b', 'site', 'b'),
    proxy = resource('proxy', 'container', 'a'),
    app = resource('app', 'container', 'a')
  proxy.projects.push('b')
  const catalog = {
    resources: [a, b, proxy, app],
    events: [],
    edges: [
      { from: 'a', to: 'proxy', evidence: 'route:a' },
      { from: 'b', to: 'proxy', evidence: 'route:b' },
      { from: 'proxy', to: 'app', evidence: 'route:a' },
    ],
  }
  const v = nodeImpact(app, catalog)
  assert.deepEqual(v.projects, ['a'])
  assert.equal(v.paths.find((p) => p.node === a)?.chain, 'a → proxy → app')
  assert(!v.paths.some((p) => p.node === b))
  assert(!nodeImpact(app, catalog, { Key: 'app', Rule: 'offline' }).paths.some((p) => p.node.kind === 'site'))
})
test('任务状态与资源变化分别计算，升级不重复提醒已核对的服务', () => {
  const name = 'backup.service',
    key = 'h/systemd/' + name
  const row = (evidence, run) =>
    deskRows(
      { projects: [], resources: [] },
      [
        {
          items: [],
          scan: {
            revision: 1,
            graph: {
              host: 'h',
              candidates: [{ name, key, evidence, kind: 'systemd', projects: [] }],
              runs: { [name]: run },
            },
          },
        },
      ],
      [],
      { Decisions: { [key]: { Mode: 'task', Evidence: 'systemd-local' } } },
    )[0]
  const n = row('systemd-task', { state: 'failed', ended: 123 })
  assert.equal(n.bucket, '单次任务')
  assert.match(n.reason, /上次失败/)
  assert.equal(signature(n), signature(row('systemd-local')))
  assert.equal(runLabel({ state: 'unknown' }), '暂无执行结果')
})

test('覆盖以完整路由分组，分开工具、未检查入口、按需等待和失效的可复用检查', () => {
  const n = (name, kind) => ({ ...resource(name, kind, ''), checks: [], projects: [] })
  const proxy = {...n('router','container'), evidence:'proxy-routes'}
  const web = n('web','site'), app = n('app','container'), domain = n('name','domain')
  const other = n('other','container')
  const task = {...resource('task','job','test'), latest:{At:2,State:'unknown',Text:'按需任务'}}
  const entry = {...resource('a','site','test'), checks:[{kind:'http'}]}
  const alias = {...entry, key:'alias',checks:[]}
  const catalog = {resources:[proxy,web,app,domain,other,entry,alias,task],edges:[
    {from:'name',to:'web',evidence:'route-domain'},
    {from:'web',to:'router',evidence:'route:a'},
    {from:'router',to:'app',evidence:'route:a'},
    {from:'router',to:'other',evidence:'route:b'},
  ]}
  const map = coverageMap(catalog)
  for (const k of ['web','app','name']) {
    assert.equal(map.get(k).group,'监控盲区')
    assert.deepEqual(map.get(k).route.map(n=>n.key),['name','web','app'])
  }
  assert.equal(map.get('other').group,'待定范围')
  assert.equal(map.get('router').group,'监控盲区')
  assert.equal(map.get('task').group,'按需等待')
  assert.equal(map.get('alias').group,'监控盲区')
  entry.latest={State:'bad',At:1}
  assert.equal(coverageMap(catalog).get('alias').group,'可复用检查')
  assert.equal(coverageMap(catalog).get('a').group,'有检测结果')
})

test('项目影响仅统计匹配路径的公网证据，离线与入口异常分开', () => {
  const host = resource('host','host','P'), site = resource('site','site','P')
  const unrelated = resource('other','site','Q'), app = resource('app','container','P')
  const db = resource('db','database','P')
  db.projects.push('测试')
  site.latest = {At:3,State:'ok'}
  unrelated.latest={At:2,State:'bad'}
  const catalog={resources:[host,site,unrelated,app,db],edges:[
    {from:'site',to:'app',evidence:'route:direct'},
    {from:'app',to:'db',evidence:'manual:source:production'}
  ]}
  const effects = projectEffects(db,catalog)
  assert.equal(effects[1].key,db.key)
  const independent=resource('standalone','site','测试')
  independent.latest={At:3,State:'ok'}
  const other=projectEffects(db,{...catalog,resources:[...catalog.resources,independent]})[1]
  assert.equal(other.separate,'正常')
  assert.equal(other.count,0)
  assert.equal(other.key,db.key)
  assert.deepEqual(effects.map(x=>[x.title,x.status]),[['P','关联入口正常'],['测试','暂无关联入口']])
  assert.equal(projectEffects(host,catalog,{Key:'host',Rule:'offline'}).find(x=>x.title==='P').status,'关联入口正常')
  assert(!nodeImpact(host,catalog).projects.includes('Q'))
  site.latest.State='bad'
  assert.equal(projectEffects(db,catalog)[0].status,'关联入口异常')
})

test('单容器、共享容器与主机失联各自限定受影响项目，另一台同名容器不受牵连', () => {
  const host = resource('east','host','shop'), cache = resource('cache','container','shop')
  const web = resource('web','container','shop')
  for (const n of [host,cache]) n.projects.push('photos')
  const other = {...resource('west-cache','container','journal'),host:'west',name:cache.name}
  const catalog = {resources:[host,cache,web,other],edges:[]}
  for (const [node,rule,titles] of [[web,'check',['shop']],[cache,'check',['photos','shop']],[host,'offline',['photos','shop']]]) {
    const event = {Key:node.key,Rule:rule}
    assert.deepEqual(projectEffects(node,catalog,event).map(e=>e.title).sort(),titles)
    assert.deepEqual(nodeImpact(node,catalog,event).projects.sort(),titles)
  }
})

test('端口与健康路径独立判断，探针异常不改写公网入口健康度', () => {
  const site = resource('entry','site','P'), app = resource('app','container','P')
  const tcp = resource('tcp','job','P'), http = resource('http','job','P')
  site.latest = tcp.latest = {At:3,State:'ok'}
  http.latest = {At:3,State:'bad'}
  const catalog = {resources:[site,app,tcp,http],edges:[
    {from:'entry',to:'app',evidence:'route:direct'},
    {from:'app',to:'tcp',evidence:'health_tcp'},
    {from:'app',to:'http',evidence:'health_http'}
  ]}
  assert.equal(projectEffects(http,catalog)[0].status,'关联入口正常')
  site.latest={At:4,State:'ok',MS:1800}
  assert.equal(projectEffects(http,catalog)[0].status,'可访问 · 严重偏慢')
  assert.equal(coverageMap(catalog).get('http').group,'有检测结果')
  http.latest = null
  assert.equal(coverageMap(catalog).get('http').group,'监控盲区')
  assert.equal(coverageMap(catalog).get('tcp').group,'有检测结果')
})

test('共享代理可对照全部入口，每个无健康检查的容器仅关联匹配其转发证据的入口', () => {
  const proxy = {...resource('proxy','container','shared'),evidence:'proxy-routes'}
  const resources = [proxy]
  const edges = []
  for (const label of ['a','b']) {
    resources.push(resource(label,'site',label),resource('worker'+label,'container',label))
    edges.push({from:label,to:'proxy',evidence:'route:'+label},{from:'proxy',to:'worker'+label,evidence:'route:'+label})
  }
  const map = coverageMap({resources,edges})
  assert.deepEqual(map.get('proxy').entries.map(n=>n.name),['a','b'])
  assert.deepEqual(map.get('workera').entries.map(n=>n.name),['a'])
  assert.deepEqual(map.get('workerb').entries.map(n=>n.name),['b'])
})

test('首检窗口内没有读数时既不算正常也不计盲区',()=>{
 const n={name:'demo',key:'demo',kind:'site',projects:['demo'],checks:[{kind:'http'}],firstPending:true}
 const c={resources:[n],edges:[]}
 assert.equal(coverageMap(c).get(n.key).group,'等待首检')
 n.firstPending=false
 assert.equal(coverageMap(c).get(n.key).group,'监控盲区')
})
