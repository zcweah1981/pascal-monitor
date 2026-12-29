import test from 'node:test'
import assert from 'node:assert/strict'
import { incidents, inScope } from '../src/prototype/focus/incidents.js'

const projects = [0, 1, 2].map(i => ({ i, name: 'project-' + i, sources: ['服务器'] }))

test('shared failure appears once and only in its production projects and matching resource', () => {
  const events = incidents('issue', false, projects)
  assert.equal(events.filter(e => e.id === 'pg').length, 1)
  const [db, web] = events
  for (const project of projects.slice(0, 2)) {
    assert.ok(inScope(db, project, false, { type: '数据库', fields: { 实例: 'pg-shared' } }))
    assert.ok(!inScope(db, project, false, { type: '数据库', fields: { 实例: 'pg-main' } }))
    assert.ok(!inScope(db, project, true))
  }
  assert.ok(!inScope(db, projects[2], false))
  assert.ok(!inScope(web, projects[1], false))
  assert.ok(!inScope(db, projects[0], false, { type: '网站' }))
  assert.deepEqual(incidents('new', false, []), [])
})

test('acknowledgement does not restore a reading or invent a future snapshot', () => {
  const [active] = incidents('issue', true, projects)
  const [done, website] = incidents('restored', true, projects)
  assert.equal(active.done, false)
  assert.equal(active.frames.at(-1)[2], null)
  assert.deepEqual(done.frames.slice(0, -1), active.frames)
  assert.equal(done.frames.at(-1)[2], 8)
  for (const event of [active, done, website]) {
    for (const [time] of event.timeline) assert.ok(event.frames.some(f => f[0] === time))
    for (const frame of event.frames) assert.equal(frame.length, event.measures.length + 2)
  }
})
