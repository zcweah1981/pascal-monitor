import test from 'node:test'
import assert from 'node:assert/strict'
import { businessCandidates, reviewScan } from '../src/console/discovery.js'

const node = (kind, name, projects, evidence) => ({ key: 'west/' + name, name, kind, projects, evidence, recommended:true })
const host=node('host','west',['shop','supabase','daemon'],'host')
const web=node('site','shop.example',['shop'],'route:edge/front/web/shop.example/default')
const photo=node('site','photo.example',['photo'],'route:edge/front/photo/photo.example/default')
const edge=node('container','edge',['shop','photo'],'proxy-routes')
const store=node('database','sql',['supabase'],'compose:supabase/db')
const unit=node('systemd','daemon.service',['daemon'],'systemd-local')
const graph={host:'west',docker:'ok',proxy:'ok',candidates:[host,web,photo,edge,store,unit],edges:[]}
const catalog={resources:[],ignored:[],edges:[],projects:[]}
test('单台主机可独立接入，服务、共享代理、Supabase 不单独建项',()=>{
 assert.deepEqual(reviewScan({graph:{...graph,candidates:[host]}},catalog).rows[0].projects,[])
 assert.deepEqual(businessCandidates(graph,catalog).map(p=>p.title).sort(),['photo','shop'])
 assert.deepEqual(reviewScan({graph},catalog).rows[0].projects.sort(),['photo','shop'])
})
test('按业务预览仅选中该业务与必要共享节点，保留原归属及已暂停检查',()=>{
 const prior={...host,host:'west',projects:['shop'],checks:[]}
 const c={...catalog,resources:[prior,{...web,host:'west',checks:[]}],ignored:[store.key]}
 const [p]=businessCandidates(graph,c)
 assert.equal(p.title,'photo')
 const {rows}=reviewScan({graph,business:p.title},c)
 assert.equal(rows[0].mode,'record')
 assert.deepEqual(rows[0].projects,['shop','photo'])
 assert.equal(rows[1].mode,'defer')
 assert.equal(rows[2].mode,'monitor')
 assert.deepEqual(rows[3].projects,['photo'])
 assert.equal(rows[4].mode,'defer')
 assert.equal(rows[5].mode,'defer')
})

import { classifyBusinesses, bindingProofs, dependencyHints, deploymentRows } from '../src/console/business.js'

const group = (title, site, service='web', machine='east') => ({
  title, host:machine, sites:site ? [site] : [], services:[service], roles:[service],
})
test('同名不同环境保留线索，组件只提供归属建议，基础设施不以入口冒充业务', () => {
  const items = classifyBusinesses([
    group('studio','studio.example'),group('studio-staging','staging.studio.example'),
    group('studio-staging-infra','','postgres'),group('studio-collector-live','','worker'),
    group('studiox','','worker'),group('search','search.example','searxng'),
    group('studio','studio.example','web','west'),group('demo','dev.demo.example'),
  ], {...catalog,projects:[{title:'Studio'}]})
  assert.deepEqual(items.map(i=>i.category), ['已有项目组件','测试环境','基础设施','已有项目组件','待核对','基础设施','已有项目组件','测试环境'])
  assert.equal(items[0].duplicates,2)
  assert.equal(items[1].owner,'Studio')
  assert.equal(items[2].environment,'测试')
  assert.equal(items[3].environment,'生产候选')
  assert.equal(items[4].owner,'')
  assert.equal(items[5].owner,'')
  assert.equal(items[6].host,'west')
  assert.equal(items[7].owner,'')
})
test('归属歧义、非业务组件与共享代理不预建项目', () => {
  const items=classifyBusinesses([group('my-app','','worker')],{...catalog,projects:[{title:'My App'},{title:'my-app'}]})
  assert.equal(items[0].owner,'')
  const panel=node('container','panel',['tools'],'compose:tools/pgadmin')
  const g = {...graph,candidates:[host,web,panel,edge]}
  const {rows}=reviewScan({graph:g},catalog)
  assert.deepEqual(rows[0].projects,['shop'])
  assert.equal(rows[2].mode,'defer')
  const scoped=reviewScan({graph:g,business:'tools'},catalog).rows
  assert.deepEqual(scoped[2].projects,[])
  assert.deepEqual(scoped[0].projects,[])
})
test('平台证据限定当前项目、准确域名和平台标识，失效授权和异环境不参与',()=>{
  const apps=['vercel','railway','railway','supabase','supabase_public'].map((Provider,i)=>({
    ID:String(i),Project:'p',Provider,Snapshot:{ID:Provider==='railway'?String(i):'ref',Project:'scope',Name:'service'+i,Env:'production',Domains:i===0?['shop.example']:[]},
  }))
  const list=apps.map(a=>({kind:'platform',key:'@web/platform/'+a.ID,provider:a.Provider,name:a.Snapshot.Name}))
  list.push(web,node('site','shop.example.bad',[],'public-url'),node('site','ref.supabase.co',[],'public-url'))
  const proofs = () => bindingProofs(list,apps,'p')
  assert.deepEqual(proofs().map(p=>p.type).sort(),['Railway 同项目同环境','Supabase 同一实例','公开接口域名','绑定域名'].sort())
  apps[0].Issue='denied'
  apps[1].Snapshot.Env='preview'
  apps[3].Snapshot.ID='other'
  apps[4].Project='another'
  assert.deepEqual(proofs(),[])
  apps[0].Issue=''
  apps[1].Snapshot.Env='production'
  apps[1].Snapshot.Project='other'
  list.splice(5,1)
  assert.deepEqual(proofs(),[])
})

test('跨机线索只按相同业务且域名配对识别生产候选，平台精确绑定需复核',()=>{
  const items=classifyBusinesses([
    group('studio','studio.example'),group('studio-staging','staging.studio.example'),
    group('studio-worker','','worker'),group('other','studio.example.bad'),
  ],{...catalog,projects:[{id:'p',title:'Online'}],hosted:[{
    Provider:'vercel',Project:'p',Snapshot:{Domains:['Studio.example'],Label:'生产'},
  }]})
  assert.equal(items[0].environment,'生产候选')
  assert.deepEqual(items[0].platforms,['vercel · Online · 生产'])
  assert.equal(items[0].needsOwner,true)
  assert.equal(items[2].peer,'studio')
  assert.equal(items[2].category,'组件候选')
  assert.deepEqual(items[3].platforms,[])
  assert.deepEqual(reviewScan({graph,business:'shop',needsOwner:true},catalog).rows[1].projects,[])
  const db=node('database','db',['store'],'compose:store/db')
  const standalone=reviewScan({graph:{...graph,candidates:[host,db]}},catalog)
  assert.equal(standalone.rows[1].mode,'defer')
  assert.deepEqual(standalone.rows[0].projects,[])
})

test('同机部署沿用用户归属，冲突、异机、空空间不套用记忆',()=>{
  const local={...store,host:'east',projects:['Renamed'],evidence:'compose:api/db'}
  const remote={...local,host:'west',projects:['Other']}
  const review=resources=>classifyBusinesses([group('api','api.example')],{...catalog,resources})[0]
  assert.equal(review([local,remote]).remembered,'Renamed')
  assert.equal(review([remote]).remembered,undefined)
  assert.equal(review([]).remembered,undefined)
  assert.equal(review([local,{...remote,host:'east'}]).owner,'')
  assert.equal(deploymentRows([local,remote]).length,2)
})

test('只给出同环境唯一精确入口，已纠正、歧义和失效绑定均不推荐',()=>{
  const scope={id:'p',stage:'production'}
  const app={Provider:'vercel',ID:'1',Project:'p',Snapshot:{ID:'api',Domains:['shop.example']}}
  const list=[web,...['1','2'].map(id=>({key:'@web/platform/'+id,provider:'vercel',environment:'production'}))]
  const hints=(hosted,edges=[])=>dependencyHints(list,{hosted,edges},scope)
  assert.equal(hints([app]).length,1)
  assert.deepEqual(dependencyHints(list,{hosted:[app],edges:[],dismissed:[[web.key,list[1].key]]},scope),[])
  assert.equal(hints([app,{...app,ID:'2'}]).length,0)
  assert.equal(hints([{...app,Issue:'denied'}]).length,0)
  assert.equal(hints([app],[{from:web.key,to:'manual'}]).length,0)
  scope.stage='testing'
  assert.equal(hints([app]).length,0)
})

test('已独立登记的基础设施复扫不创建项目或开启检查',()=>{
  const n=node('container','proxy',['tools'],'compose:tools/worker')
  const saved={...n,host:'west',projects:[],checks:[]}
  const state={...catalog,resources:[saved]}
  const isolated={...graph,candidates:[n]}
  assert.deepEqual(businessCandidates(isolated,state),[])
  const [r]=reviewScan({graph:isolated},state).rows
  assert.equal(r.mode,'defer')
  assert.deepEqual(r.projects,[])
})
