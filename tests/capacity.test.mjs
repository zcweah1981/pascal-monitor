import { test } from 'node:test'
import assert from 'node:assert/strict'
import { capacityRisks, diskEstimate, capacitySummary, growthLabel } from '../src/console/capacity.js'

const host=(key, hours=0)=>({key,name:key,host:key,kind:'host',checks:[{}],projects:[],latest:{State:'ok',At:1,Disk:64},
  capacity:{Disk:{Limit:90,Hours:hours,Change:hours ? 6 : null,Reason:hours?'':'short'}}})
test('持续压力与突发消耗区分，优先呈现临近耗尽的主机，未知不补零',()=>{
  const a=host('one'), b=host('two',32)
  a.latest.CPU=99
  assert.deepEqual(capacityRisks(a),[])
  a.capacity.CPU={High:true,Mean:94,Change:28}
  assert.deepEqual(capacityRisks(a),['CPU 持续高负载'])
  a.capacity.Memory={High:false,Mean:70,Change:16}
  assert.match(capacityRisks(a).join(),/内存增长/)
  const offline={...host('unknown',8),latest:{State:'unknown'}}
  const data=capacitySummary({resources:[a,b,offline],edges:[]})
  assert.deepEqual(data.map(x=>x.node.key),['two','one'])
  assert.match(diskEstimate(a.capacity.Disk),/不足/)
})
test('磁盘突增时不承诺耗尽日期，已接近阈值仍预警',()=>{
  const a=host('a')
  a.latest.Disk=88
  a.capacity.Disk={Limit:90,Reason:'unstable',Change:3,Hours:0}
  assert.match(capacityRisks(a)[0],/接近/)
  assert.match(diskEstimate(a.capacity.Disk),/波动/)
  assert.match(diskEstimate({Hours:48}),/2 天/)
  assert.match(diskEstimate({Hours:743}),/超过 30 天/)
  assert.match(growthLabel({CPU:12,MiB:130}),/12.*130/)
})
test('同机增长按资源列出，项目沿跨机依赖汇总去重，不混入其他主机',()=>{
  const h=host('a')
  const app={kind:'container',key:'app',name:'app',host:'a',projects:['A'],growth:{CPU:20},latest:{State:'ok'}}
  const more={...app,key:'more'}, other={...app,key:'other',host:'b',projects:['B']}
  const dep={...other,key:'dep',projects:['C'],growth:null}
  const [v]=capacitySummary({resources:[h,app,more,other,dep],edges:[{from:'dep',to:'app',evidence:'manual:cross-host'}]})
  assert.equal(v.growing.length,2)
  assert.deepEqual(v.projects.sort(),['A','C'])
})
