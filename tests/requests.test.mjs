import { test } from 'node:test'
import assert from 'node:assert/strict'
import { requestPairs } from '../src/console/requests.js'

const project = {id:'p',stage:'production'}
const right = {key:'@web/platform/api',kind:'platform',provider:'supabase_public'}
const left = {key:'site',kind:'site',name:'shop.example'}
const app = {ID:'api',Provider:'supabase_public',Snapshot:{ID:'shop'},Project:'p'}
const event = {_resourceType:'fetch',startedDateTime:'2026-01-02T00:00:00Z',request:{
  headers:[{name:'Referer',value:'https://shop.example/?token=private'}],method:'GET',
  url:'https://shop.supabase.co/auth/v1/authorize?secret=private'},response:{status:302}}
const match = (entries, nodes=[left,right], hosted=[app]) =>
  requestPairs({log:{entries}},nodes,{hosted},project,Date.parse('2026-01-02T01:00:00Z'))
test('请求只保留节点、时间、次数与状态，不保留查询参数，失败响应仍是调用线索', () => {
  const pairs = match([{...event,response:{status:502},startedDateTime:'2026-01-02T00:01:00Z'},event])
  assert.equal(pairs[0].status,502)
  assert.equal(pairs[0].count,2)
  assert.equal(pairs[0].right,right)
  assert(!JSON.stringify(pairs).includes('private'))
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
