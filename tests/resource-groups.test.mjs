import assert from 'node:assert/strict'
import test from 'node:test'
import { groupOf, profileColumns } from '../src/console/resourceGroups.js'

test('按检查来源归类，名称和供应商不能替代资源类型', () => {
  assert.equal(groupOf({kind:'site',name:'redis'}),'site')
  assert.equal(groupOf({kind:'platform',provider:'supabase'}),'database')
  assert.equal(groupOf({kind:'platform',provider:'vercel'}),'platform')
  assert.equal(groupOf({kind:'job',job:{Source:'redis'}}),'database')
  assert.equal(groupOf({kind:'job',job:{Source:'health_udp'}}),'container')
  assert.equal(groupOf({kind:'systemd',evidence:'systemd-task'}),'job')
})

test('过期读数不填零，保留实测零值，注册与证书分开', () => {
  assert.deepEqual(profileColumns({kind:'host',latest:{State:'unknown',CPU:20,Disk:40}},String),['未知 / 未知','未知'])
  assert.deepEqual(profileColumns({kind:'certificate',latest:{Days:0,TLSExpires:10}},String),['0 天','10'])
  assert.deepEqual(profileColumns({kind:'domain',registration:{State:'unknown',Expires:10}},String),['待验证','未知'])
})
