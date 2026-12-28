import test from 'node:test'
import assert from 'node:assert/strict'
import { containerChecks, diagnosis } from '../src/console/containerHealth.js'
import { projectEffects } from '../src/console/topologyHealth.js'

test('isolates a failing health path, keeps UDP separate and follows only confirmed projects',()=>{
  const ports=[{Kind:'tcp',Port:8080},{Kind:'http',Port:8080,Path:'/healthz'}]
  const node={key:'a',kind:'container',projects:['Shop'],ports,latest:{DockerState:'running',Results:[
    {...ports[0],State:'ok'},{...ports[1],State:'bad',Code:503}
  ]}}
  const udp={key:'u',job:{Source:'health_udp',Phase:'missed'},latest:{State:'bad'}}
  const catalog={resources:[node,udp,{key:'b',kind:'container',projects:['Other']}],
    edges:[{from:'a',to:'u',evidence:'health_udp'}]}
  const rows=containerChecks(node,catalog)
  assert.equal(rows.length,3)
  const messages=diagnosis(node,rows).join()
  assert.match(messages,/同端口 TCP 可连/)
  assert.match(messages,/未按时上报/)
  assert.doesNotMatch(messages,/未找到 UDP/)
  assert.deepEqual(projectEffects(node,catalog).map(v=>v.title),['Shop'])
  node.ports=[{...ports[1],Port:9000}]
  assert.equal(containerChecks(node,catalog)[1].state,'unknown')
})

test('a failed UDP check does not assert an external outage',()=>{
  const hints=diagnosis({},[{kind:'udp',state:'bad'}])
  assert.match(hints.join(),/绑定/)
  assert.doesNotMatch(hints.join(),/公网不可达/)
})
