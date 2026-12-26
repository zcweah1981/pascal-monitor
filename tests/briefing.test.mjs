import test from 'node:test'
import assert from 'node:assert/strict'
import { briefing, consoleLink } from '../src/console/briefing.js'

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

test('定位链接只恢复当前空间允许的页面和对象', () => {
  assert.deepEqual(consoleLink('#space=a&page=resources&id=k%3Aa%2Bb','a'),{page:'resources',focus:'k:a+b'})
  for (const hash of ['#space=b&page=projects&id=p','#space=a&page=notifications&id=x','#space=a&page=events']) {
    assert.deepEqual(consoleLink(hash,'a'),{page:'daily',focus:''})
  }
})
