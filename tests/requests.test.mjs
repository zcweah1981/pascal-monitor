import { test } from 'node:test'
import assert from 'node:assert/strict'
import { groupEvidence, observedRoutes, requestPairs } from '../src/console/requests.js'

const project = {id:'p',stage:'production'}
const right = {key:'@web/platform/api',kind:'platform',provider:'supabase_public'}
const left = {key:'site',kind:'site',name:'shop.example'}
const app = {ID:'api',Provider:'supabase_public',Snapshot:{ID:'shop'},Project:'p'}
test('网关建议只接受当前项目、唯一绑定、同环境、近期双平台标记', () => {
  const src = {...right,key:'@web/platform/front',provider:'vercel',environment:'production'}
  const binding = {...app,ID:'front',Provider:'vercel',Snapshot:{ID:'front',Domains:[left.name]}}
  const latest = {At:Math.floor(Date.now()/1000),GatewayKey:right.key,ResponseVia:'vercel'}
  const find = (change={},target=app) => observedRoutes([{...left,latest:{...latest,...change}},src,right],{hosted:[binding,target]},project)
  assert.equal(find().find(r=>r.right===right)?.type.includes('转发关系'),true)
  for(const routes of [find({At:latest.At-601}),find({ResponseVia:'railway'}),find({}, {...app,Issue:'denied'}),find({}, {...app,Project:'q'})])
    assert.ok(!routes.some(r=>r.right===right))
  src.environment='preview'
  assert.deepEqual(find(),[])
})

const event = {_resourceType:'fetch',startedDateTime:'2026-01-02T00:00:00Z',request:{
  headers:[{name:'Referer',value:'https://shop.example/?token=private'}],method:'GET',
  url:'https://shop.supabase.co/auth/v1/authorize?secret=private'},response:{status:302}}
const match = (entries, nodes=[left,right], hosted=[app]) =>
  requestPairs({log:{entries}},nodes,{hosted},project,Date.parse('2026-01-02T01:00:00Z'))
test('平台响应标记需有效同项目绑定，实测跳转优先，无法匹配时不给建议',()=>{
  const n={...left,latest:{At:Math.floor(Date.now()/1000),State:'ok',Code:200,ResponseVia:'vercel'}}
  const target={...right,provider:'vercel',environment:'production'}
  const binding={...app,Provider:'vercel',Snapshot:{ID:'v',Domains:[n.name,'www.shop.example']}}
  const find=()=>observedRoutes([n,target],{hosted:[binding],edges:[]},project)
  assert.equal(find()[0].right,target)
  n.latest.ResponseVia='railway'
  assert.deepEqual(find(),[])
  n.assertion={Status:308,Contains:'https://www.shop.example/'}
  n.latest.Code=308
  assert.match(find()[0].type,/308/)
  n.latest.State='unknown'
  assert.deepEqual(find(),[])
  n.latest.State='ok'
  binding.Issue='revoked'
  assert.deepEqual(find(),[])
})
test('请求只保留节点、时间、次数与状态，不保留查询参数，失败响应仍是调用线索', () => {
  const pairs = match([{...event,response:{status:502},startedDateTime:'2026-01-02T00:01:00Z'},event])
  assert.equal(pairs[0].status,502)
  assert.equal(pairs[0].count,2)
  assert.equal(pairs[0].right,right)
  assert(!JSON.stringify(pairs).includes('private'))
})
test('跨平台请求精确定位已监控的 API 路径，预览来源不能关联生产端点', () => {
  const gateway={...right,provider:'railway',environment:'production'}
  const api={...left,key:'login',name:'api.example/signin'}
  const binding={...app,Provider:'railway',Snapshot:{ID:'gateway',Domains:['api.example']}}
  const frontend={...right,key:'@web/platform/ui',provider:'vercel',environment:'production'}
  const ui={...app,ID:'ui',Provider:'vercel',Snapshot:{ID:'front',Domains:[left.name]}}
  const hit={...event,request:{...event.request,url:'https://api.example/signin?code=private'},response:{status:503}}
  const nodes=[left,api,gateway,frontend]
  const [pair]=match([hit],nodes,[binding,ui])
  assert.equal(pair.right,api)
  assert.equal(pair.status,503)
  const slash={...api,key:'trailing',name:'api.example/signin/'}
  assert.equal(match([hit],[...nodes,slash],[binding,ui])[0]?.right,api)
  assert(!JSON.stringify(pair).includes('private'))
  assert.equal(match([hit],[left,gateway],[binding])[0].right,gateway)
  assert.deepEqual(match([hit],[...nodes,{...api,key:'duplicate'}],[binding,ui]),[])
  frontend.environment='preview'
  assert.deepEqual(match([hit],nodes,[binding,ui]),[])
  assert.deepEqual(requestPairs({log:{entries:[hit]}},nodes,{hosted:[binding,ui]},{id:'p'},Date.parse('2026-01-02T01:00:00Z')),[])
})

test('排除过期、伪后缀、预检、缓存、异项目、环境冲突与多义端点', () => {
  const req = request => ({...event,request:{...event.request,...request}})
  assert.deepEqual(match([{},req({method:'OPTIONS'}),req({headers:[]}),req({url:'https://shop.supabase.co.bad.example/auth/v1/'}),
    req({url:'https://shop.supabase.co/storage/v1/'}),{...event,_fromCache:'disk'},
    {...event,startedDateTime:'2026-01-01T00:00:00Z'}]),[])
  for(const change of [{Issue:'stale'},{Project:'q'},{Provider:'supabase'}])
    assert.deepEqual(match([event],undefined,[{...app,...change}]),[])
  assert.deepEqual(match([event],[left,{...right,environment:'preview'}]),[])
  assert.deepEqual(match([event],[left,right,{...left,key:'other'}]),[])
  assert.deepEqual(match([event],[left,right,{...right,key:'@web/platform/other'}],[app,{...app,ID:'other'}]),[])
})

test('服务端调用只关联同一链路、同环境、授权明确的直接下游，不保留原文', () => {
  const now = Date.now()
  const startTimeUnixNano = String(now-500)+'000000', endTimeUnixNano = String(now-1)+'000000'
  const traceId = 'a'.repeat(32), spanId = 'b'.repeat(16)
  const attr = (key,stringValue) => ({key,value:{stringValue}})
  const entry = {traceId,spanId,kind:2,startTimeUnixNano,endTimeUnixNano,attributes:[
    attr('url.scheme','https'),attr('server.address',left.name),attr('url.path','/')]}
  const client = {...entry,kind:'SPAN_KIND_CLIENT',parentSpanId:spanId,spanId:'c'.repeat(16),attributes:[
    attr('url.full',event.request.url),{key:'http.response.status_code',value:{intValue:'503'}}]}
  const src = {...right,key:'@web/platform/source',provider:'railway',environment:'production'}
  const binding = {...app,ID:'source',Provider:'railway',Snapshot:{ID:'gateway',Domains:[left.name]}}
  const find = (spans,hosted=[app,binding],time=now) =>
    requestPairs({resourceSpans:[{scopeSpans:[{spans}]}]},[left,right,src],{hosted},project,time)
  const spans = [client,entry]
  const [pair] = find(spans)
  assert.equal(pair.server,true)
  assert.equal(pair.status,503)
  assert.equal(pair.right,right)
  assert(!JSON.stringify(pair).includes('private'))
  assert.deepEqual(find([...spans,entry]),[])
  assert.deepEqual(find(spans,[app]),[])
  assert.deepEqual(find(spans,[binding,{...app,Issue:'denied'}]),[])
  assert.deepEqual(find(spans,undefined,now+86400000),[])
  assert.deepEqual(find(spans,undefined,now-1000),[])
  for (const patch of [{kind:2},{traceId:'d'.repeat(32)},{parentSpanId:'e'.repeat(16)},{attributes:[]}])
    assert.deepEqual(find([entry,{...client,...patch}]),[])
  src.environment='preview'
  assert.deepEqual(find(spans),[])
})

test('服务端回报需当前项目双方授权、精确端点、近十分钟和一致环境', () => {
  const src = {...right,key:'@web/platform/gateway',provider:'railway',environment:'production'}
  const binding = {...app,ID:'gateway',Provider:'railway',Snapshot:{ID:'gate',Domains:[left.name]}}
  const dest = {...left,key:'oidc',name:'shop.supabase.co/auth/v1/discovery'}
  const site = {...left,latest:{At:Math.floor(Date.now()/1000),State:'warn',Code:503,Calls:{oidc:200}}}
  const find = () => observedRoutes([site,src,right,dest],{hosted:[binding,app]},project)
  assert.equal(find()[0].right,dest)
  assert.match(find()[0].type,/下游 HTTP 200/)
  binding.Issue='denied'
  assert.deepEqual(find(),[])
  binding.Issue=''
  binding.Project='other'
  assert.deepEqual(find(),[])
  binding.Project='p'
  src.environment='preview'
  assert.deepEqual(find(),[])
  src.environment='production'
  site.latest.At-=601
  assert.deepEqual(find(),[])
  site.latest.At+=601
  dest.name='shop.supabase.co/private'
  assert.deepEqual(find(),[])
})

test('按方向合并证据，过期、歧义、环境未知的读数不作推荐',()=>{
  const t={...right,provider:'railway',environment:'prod'}
  const b={...app,Provider:t.provider,Snapshot:{ID:'s',Domains:[left.name]}}
  const n={...left,latest:{At:Math.floor(Date.now()/1000),ResponseVia:t.provider}}
  const find=()=>observedRoutes([n,t],{hosted:[b]},project)
  const route=find()[0]
  assert.equal(route.right,t)
  assert.equal(groupEvidence([route,route,{...route,type:'绑定域名'},{left:t,right:n,type:'反向'}]).length,2)
  const state=n.latest.State
  n.latest.State='unknown'
  assert.deepEqual(find(),[])
  n.latest.State=state
  n.latest.At-=601
  assert.deepEqual(find(),[])
  n.latest.At+=601
  t.environment=''
  assert.deepEqual(find(),[])
  t.environment='prod'
  assert.deepEqual(observedRoutes([n,t,{...t,key:'@web/platform/z'}],{hosted:[b,{...b,ID:'z'}]},project),[])
})
