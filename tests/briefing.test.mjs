import { describe as describeResource } from '../src/console/discovery.js'
import { projectCount, scopeActivity, currentCatalog, normalBeforeClose, projectNodes, projectReadings, referenceGrade, siteReading, summary } from '../src/console/projectHealth.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { briefing, consoleLink, coverageLabel } from '../src/console/briefing.js'

test('项目和简报使用同一台承载主机，不影响其他环境，也不改变归属', () => {
  const item = (kind, host, projects, latest) => ({kind, host, projects, checks:[{}], latest})
  const site = item('site','one',['生产'],{State:'ok',MS:1500})
  const host = item('host','one',[],{State:'ok',CPU:82})
  const testHost = item('host','two',['测试'],{State:'bad'})
  const resources = [site,host,testHost]
  const prod = projectReadings(projectNodes(resources,{title:'生产'}))
  assert.equal(prod.internal,'超出参考范围')
  assert.equal(prod.status,'访问偏慢')
  assert.equal(prod.target,host)
  assert.equal(projectReadings(projectNodes(resources,{title:'测试'})).internal,'异常')
  assert.deepEqual(host.projects,[])
  assert.equal(summary([item('job','one',[],{State:'unknown',Text:'按需任务'})]),'按需等待')
  assert.equal(summary([item('host','one',[],null)]),'待验证')
})

test('参考线只解释有效读数，网站与证书方向相反，外部失败优先', () => {
  const site={kind:'site',checks:[{}],latest:{State:'ok',MS:1000}}
  assert.equal(referenceGrade(site).grade,2)
  assert.equal(siteReading(site),'严重偏慢')
  assert.equal(siteReading({...site,latest:{State:'ok',MS:500}}),'轻微偏慢')
  assert.equal(siteReading({...site,latest:{State:'bad',MS:500}}),'异常')
  assert.equal(referenceGrade({kind:'job'},'MS',1500),null)
  assert.equal(projectReadings([{...site,latest:{State:'ok',MS:800}},site]).target,site)
  assert.equal(referenceGrade({...site,latest:{State:'ok',MS:500}}).grade,1)
  assert.equal(summary([{...site,vantages:[{State:'online',Latest:{State:'bad'}}]}]),'外部异常')
  assert.equal(referenceGrade({kind:'certificate',latest:{Days:7}}).grade,2)
  assert.equal(referenceGrade({kind:'certificate',latest:{Days:31}}).grade,0)
  assert.equal(referenceGrade({kind:'container',latest:{State:'unknown',CPU:99}}),null)
})

test('用户可见故障优先，同组按项目去重，恢复不占待办', () => {
  const resources = [
    {key:'site', kind:'site', projects:['首页']},
    {key:'db', kind:'database', projects:['首页','周报']},
    {key:'task', kind:'job', projects:['周报']},
  ]
  const row = (ID, Key, Cluster, Opened, Rule = 'check') => ({ID, Key, Cluster, Rule, Opened, Phase:'open'})
  const events = [
    row('3','db','',99999,'expiry'), row('2','db','a',99000),
    row('1','site','a',1), row('4','task','',90000),
    {...row('5','task','b',1), Ended:99999},
  ]
  const result = briefing({resources,events},100000)
  assert.deepEqual(result.pending.map(m=>[m.event.ID,m.count,m.projects.size]),[['1',2,2],['4',1,1],['3',1,2]])
  assert.deepEqual([result.opened,result.recovered,result.ongoing,result.expiry],[3,1,1,1])
  assert.deepEqual(briefing({resources,events:events.reverse()},100000),result)
})

test('多站 TLS 提示按不同主机名统计，排除旧结果、已恢复和未监控入口', () => {
  const site = (name, At = 980, State = 'bad') => ({
    name, kind:'site', key:name, projects:[], checks:[{}], latest:{State,At,Text:'TLS 证书校验失败'},
  })
  const resources = [site('a.example'),site('A.example/shop'),site('b.example'),site('c.example',699),
    site('d.example',980,'ok'),{...site('e.example'),checks:[]}]
  assert.equal(briefing({resources,events:[]},1000).tlsFailures,2)
  assert.equal(briefing({resources,events:[]},1300).tlsFailures,0)
})

test('关联路径不能跨过共享代理的不同路由', () => {
  const resources = ['a','b','proxy','app'].map(key=>({key,projects:[key]}))
  const edges = [
    {from:'a',to:'proxy',evidence:'route:a'},
    {from:'b',to:'proxy',evidence:'route:b'},
    {from:'proxy',to:'app',evidence:'route:a'},
  ]
  const events = [{ID:'e',Key:'app',Rule:'check',Opened:1}]
  assert.deepEqual(briefing({resources,edges,events},2).pending[0].projects,new Set(['a','proxy','app']))
})

test('共享代理只传播相应入口的归属，代理自身和共享库保留全部使用方', () => {
  const resources = [
    { key:'proxy', kind:'container', projects:['a','b','c'] },
    { key:'shared', kind:'container', projects:['a','b'] },
    ...['a','b'].flatMap(p=>['site','api','query'].map(kind=>({ key:p+kind, kind, projects:[p] }))),
  ]
  const edges = ['a','b'].flatMap(p=>[
    {from:p+'site',to:'proxy',evidence:'route:'+p},
    {from:'proxy',to:p+'api',evidence:'route:'+p},
    {from:p+'api',to:p+'query',evidence:'manual:source:production'},
    {from:p+'query',to:'shared',evidence:'manual:source:production'},
  ])
  const affected = Key => briefing({resources,edges,events:[{ID:'e',Key,Rule:'check',Opened:1}]},2).pending[0].projects
  assert.deepEqual(affected('aquery'),new Set(['a']))
  assert.deepEqual(affected('shared'),new Set(['a','b']))
  assert.deepEqual(affected('proxy'),new Set(['a','b','c']))
})

test('列表刷新和浏览器返回保留空间与角色边界', () => {
  const hash = '#space=a&page=notifications&view=list'
  assert.equal(consoleLink(hash, 'a', 'owner').page, 'notifications')
  const log = '#space=a&page=notifications&id=e1'
  assert.deepEqual(consoleLink(log, 'a', 'admin'), {page:'notifications', focus:'e1'})
  assert.equal(consoleLink(log, 'a', 'viewer').page, 'daily')
  assert.equal(consoleLink(log, 'b', 'owner').page, 'daily')
  assert.equal(consoleLink(hash, 'a', 'viewer').page, 'daily')
  assert.equal(consoleLink(hash, 'b', 'owner').page, 'daily')
  assert.equal(consoleLink('#space=a&page=projects&view=list', 'a').page, 'projects')
  assert.equal(consoleLink('#space=a&page=login&view=list', 'a', 'owner').page, 'daily')
})

test('定位链接只恢复当前空间允许的页面和对象', () => {
  assert.deepEqual(consoleLink('#space=a&page=resources&id=k%3Aa%2Bb','a'),{page:'resources',focus:'k:a+b'})
  for (const hash of ['#space=b&page=projects&id=p','#space=a&page=notifications&id=x','#space=a&page=events']) {
    assert.deepEqual(consoleLink(hash,'a'),{page:'daily',focus:''})
  }
})

test('统计使用服务端全量计数，覆盖按项目去重，未知读数不算有效', () => {
  const catalog = {
    brief: { Opened: 1050, Recovered: 1030, Ongoing: 7, Expiry: 1 },
    resources: [
      {key:'db',projects:['首页','周报'],checks:[{}],latest:{At:42,State:'unknown'}},
      {key:'app',projects:['首页'],checks:[{}],latest:{At:42,State:'ok'}},
      {key:'extra',projects:['空项目'],checks:[]},
    ],
  }
  const b = briefing(catalog,100)
  assert.deepEqual([b.opened,b.recovered,b.ongoing,b.expiry],[1050,1030,7,1])
  assert.deepEqual([b.monitored,b.covered,b.unknown],[2,2,1])
  assert.equal(briefing({resources:[],events:[{Phase:'disabled',Opened:50,Ended:90}]},100).recovered,0)
})

test('跨越明细上限的组先合并再排名，同主机离线与性能告警分别计算影响', () => {
  const resources = [
    {key:'h', kind:'host', host:'vps', projects:['主机']},
    {key:'s', kind:'site', host:'vps', projects:['网站']},
    {key:'app', kind:'container', host:'vps', projects:[]},
    {key:'unlinked', kind:'site', host:'vps', projects:['同机但无依赖']},
    {key:'j', kind:'job', projects:['任务']},
  ]
  const events = Array.from({length:1001}, (_, i) => ({
    ID:String(i), Key:'h', Rule:'probe:'+i, Phase:'open', Opened:2000-i, Cluster:i ? '' : 'shared',
  }))
  events.push({ID:'old', Key:'j', Rule:'check', Phase:'open', Opened:1, Cluster:'shared'},
    {ID:'lost', Key:'h', Rule:'offline', Phase:'open', Opened:2})
  const {pending} = briefing({resources,events,edges:[{from:'s',to:'app',evidence:'route:confirmed'}]}, 3000)
  assert.equal(pending.length,1002)
  assert.equal(pending[0].event.ID,'old')
  assert.equal(pending[0].count,2)
  assert.deepEqual(pending[0].projects,new Set(['主机','网站','任务']))
  assert.deepEqual(pending[1].projects,new Set(['主机']))
})

test('覆盖分类保留实测异常，按需空闲与中断分开', () => {
  const label = (State, Text) => coverageLabel({ checks: [{}], latest: { At: 1, State, Text } })
  const missing = { checks: [{}], latest: { State: 'unknown', Text: 'HTTP 302 · 未跟随跳转' } }
  assert.equal(coverageLabel({...missing,kind:'site'}), '跳转待核实')
  assert.equal(coverageLabel({...missing,kind:'domain',dns:{State:'ok'}}), 'DNS 正常 · 到期待核实')
  assert.equal(coverageLabel({...missing,kind:'domain'}), '状态未知')
  assert.equal(coverageLabel({ checks: [] }), '仅登记')
  assert.equal(coverageLabel({ checks: [{}] }), '等待首检')
  assert.equal(label('bad','响应异常'), '有检测结果')
  assert.equal(label('unknown','设备离线'), '读数中断')
  assert.equal(label('unknown','按需任务 · 无完成记录'), '按需等待')
  assert.equal(label('unknown','已撤销'), '授权受限')
})

test('证书当前整天数按到期时间计算，保留历史样本、未知状态及非证书指标',()=>{
  const latest={TLSExpires:86400*4,Days:4,State:'ok'}
  const resources=[{kind:'certificate',latest},{kind:'site',latest},{kind:'certificate',latest:{...latest,State:'unknown'}}]
  assert.deepEqual(currentCatalog({resources},1).resources.map(n=>n.latest.Days),[3,4,4])
  const cert={...resources[0],checks:[{}],latest:{...latest,Text:'剩余 4 天'}}
  assert.equal(describeResource(currentCatalog({resources:[cert]},1).resources[0]),'当前剩余 3 天')
  assert.equal(cert.latest.Text,'剩余 4 天')
  assert.equal(describeResource({...cert,latest:{...latest,State:'bad',Text:'验证失败'}}),'验证失败')
  assert.equal(latest.Days,4)
})

test('解除依据只看本事件结束前同实例连续正常采样，排除补传、断档和随后反弹',()=>{
  const event={Rule:'check',Opened:100,Ended:162,Phase:'resolved'}
  const rows=[100,130,160,190,220].map(At=>({At,State:At===190?'warn':'ok',Seconds:30}))
  assert.deepEqual(normalBeforeClose(rows,event),rows.slice(1,3))
  for (const delta of [{State:'warn'},{Replayed:true},{Instance:'old'}]) {
    assert.deepEqual(normalBeforeClose([{...rows[1],...delta},rows[2]],event),[rows[2]])
  }
  assert.deepEqual(normalBeforeClose([rows[1]],{...event,Ended:400}),[])
  assert.deepEqual(normalBeforeClose(rows,{...event,Rule:'offline'}),[])
})

test('简报项目去重，环境内共享资源只计一次，不漏掉全空间前三以外的告警',()=>{
  const rows=[{p:{id:'shop'}},{p:{id:'test',parent:'shop'}},{p:{id:'api'}}]
  assert.equal(projectCount(rows),'2 个项目的 3 个环境')
  assert.equal(projectCount(rows.slice(1)),'2 个项目')
  const brief={Activity:[{Key:'dev',Recovered:3,RecoveryGroups:1,Recurring:[{Count:4}]},{Key:'prod',Recovered:8,RecoveryGroups:2,Recurring:[{Count:10}]}]}
  assert.deepEqual(scopeActivity(brief,new Set(['dev','dev'])),{Recovered:3,RecoveryGroups:1,Recurring:[{Count:4}]})
  assert.equal(scopeActivity(brief,new Set()).Recovered,0)
  assert.equal(scopeActivity(brief,null),brief)
})
