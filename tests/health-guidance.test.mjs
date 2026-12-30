import { test } from 'node:test'
import assert from 'node:assert/strict'
import { observing, registrarLabel } from '../src/console/projectHealth.js'
import { describe } from '../src/console/discovery.js'
import { projectEffects, coverageMap, nodeImpact } from '../src/console/topologyHealth.js'
import { checkAdvice, planScope, pressurePeers, explainIssue } from '../src/console/checkAdvice.js'

const res = (key,kind,projects=[],host='one') => ({key,name:key,host,projects,kind,checks:[{kind}],latest:{At:100,State:'ok'}})
const edge = (from,to,evidence) => ({from,to,evidence})

test('推荐按确认范围区分单次服务、数据库和容器，空计划不能承诺采样',()=>{
  assert.match(checkAdvice({bucket:'单次任务',kind:'systemd'}),/执行结果/)
  assert.match(checkAdvice({kind:'database',host:'one'}),/查询/)
  assert.match(checkAdvice({kind:'site',stale:true}),/更新/)
  assert.match(planScope({checks:[]}),/仅登记/)
  assert.match(planScope({checks:[{kind:'dns',seconds:1800}]}),/DNS.*30 分钟/)
  assert.doesNotMatch(planScope({checks:[{kind:'http',seconds:60}],protocol:'http'}),/证书/)
})

test('已附加的 HTTP 不重复推荐，端口和容器自检与可用性区分，失效读数不可判成功',()=>{
  const app=res('app','container'), probe=res('check','job')
  app.latest.DockerState='running'
  app.latest.Options=[{Kind:'tcp',Port:80},{Kind:'http',Port:80,Path:'/healthz'}]
  const c={resources:[app,probe],edges:[edge('app','check','health_http')]}
  const info=()=>coverageMap(c).get('app').depth
  assert.equal(info().label,'仅存活')
  assert.match(info().text,/HTTP 80 .*healthz/)
  probe.job={Source:'health_http'}
  assert.equal(info().label,'含健康路径')
  app.latest.Text='容器运行中 · 仅存活检测'
  assert.match(describe(app),/无 Docker 自检/)
  probe.latest.State='bad'
  assert.match(info().text,/HTTP 检查异常/)
  assert.doesNotMatch(info().text,/建议|已通过/)
  probe.latest={State:'unknown'}
  assert.match(info().text,/待核实/)
  probe.job.Source='health_tcp'
  c.edges[0].evidence='health_tcp'
  assert.equal(info().label,'仅端口')
  assert.match(info().text,/建议.*HTTP/)
  app.latest.State='unknown'
  assert.equal(info(),undefined)
})

test('跨主机沿确认依赖追到入口，离线只看本机采集中断，排除同机无关网址',()=>{
  const host=res('h','host'), db=res('db','database',['B']), web=res('web','container',['A'],'two')
  const site=res('site','site',['A'],'two'), other=res('unrelated','site',['B'])
  other.latest.State='bad'
  const c={resources:[host,db,web,site,other],edges:[edge('web','db','manual:cross-host'),edge('site','web','route:a')]}
  const a=projectEffects(host,c).find(x=>x.title==='A')
  assert.equal(a.chain,'site → web → db → h')
  assert.equal(a.key,'site')
  assert.equal(a.status,'关联入口正常')
  const offline={Key:'h',Rule:'offline'}
  assert.deepEqual(nodeImpact(host,c,offline).projects,['B'])
  assert.equal(projectEffects(host,c,offline)[0].status,'暂无关联入口')
  assert.equal(projectEffects(host,c,{Key:'h',Rule:'authorization'}).length,0)
})

test('异常只列同机同期有效 CPU 样本，恢复事件不套当前指标',()=>{
  const host=res('h','host')
  host.latest={At:300,State:'warn',Text:'CPU 使用率 ≥ 90%',CPU:97.8}
  const a=res('a','container'), b=res('b','container'), c=res('c','container',[],'two')
  for(const n of [a,b,c]) n.latest.CPU=62
  a.latest.At=c.latest.At=300
  const catalog={resources:[host,a,b,c]}
  assert.deepEqual(pressurePeers(host,catalog),[a])
  assert.match(explainIssue(host),/97.8%/)
  assert.equal(explainIssue(host,{Ended:12}),null)
  assert.deepEqual(pressurePeers(host,catalog,{Ended:12}),[])
  assert.match(explainIssue({...host,latest:{Text:'根分区 等待回落至 85% 或以下',State:'warn',Disk:87}}),/回落.*镜像/)
  assert.match(explainIssue({...a,kind:'site',latest:{State:'bad',Code:503}}),/上游/)
})

test('恢复观察只接受同一检查告警之后的新鲜成功采样',()=>{
  const n=res('api','site'), e={Rule:'check',Key:'api',Opened:99}
  assert.equal(observing(e,n),true)
  for(const patch of [{Ended:101},{Key:'other'},{Opened:100},{Rule:'memory'}])
    assert.equal(observing({...e,...patch},n),false)
  for(const patch of [{Replayed:true},{State:'offline'},{At:98}])
    assert.equal(observing(e,{...n,latest:{...n.latest,...patch}}),false)
  assert.equal(observing(e,{...n,firstPending:true}),false)
})

test('注册商缺失时区分等待查询、未核实与平台子域名',()=>{
  assert.equal(registrarLabel({}),'等待注册信息查询')
  assert.equal(registrarLabel({registration:{Checked:1,State:'unknown'}}),'注册信息未核实')
  assert.equal(registrarLabel({registration:{Source:'provider'}}),'平台托管子域名')
  assert.equal(registrarLabel({public:{registrar:'Example'}}),'Example')
})
