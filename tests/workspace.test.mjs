import test from 'node:test'
import assert from 'node:assert/strict'
import { workspace, candidates, permissions, restoreRows, confirmRows } from '../src/prototype/workspace.js'

const selected = candidates(false).filter((r) => r.recommended)

test('one identity per resource across projects, no implicit sample or database dependency', () => {
  const { projects, resources } = workspace({ rows: selected })
  assert.equal(projects.length, 7)
  assert.equal(resources.length, 50)
  const pine = projects.find((p) => p.id === 'pine'),
    whale = projects.find((p) => p.id === 'whale')
  assert.equal(pine.nodes.length, 7)
  assert.equal(whale.nodes.length, 5)
  assert.equal(pine.nodes.filter((r) => whale.nodes.includes(r)).length, 2)
  assert.ok(pine.nodes.every((r) => r.status === 'pending' && !r.metric.length))
  assert.ok(!pine.edges.some((e) => e.to.endsWith('/postgres/1')))
  assert.ok(!projects[0].nodes.some((r) => r.key.startsWith('orion-01')))
  assert.equal(workspace({ empty: true }).projects.length, 0)
})
test('denied discovery keeps visible sites unresolved and only selects host', () => {
  const rows = candidates(true)
  assert.equal(rows.length, 6)
  assert.deepEqual(
    rows.filter((r) => r.recommended).map((r) => r.id),
    ['vps'],
  )
  assert.ok(rows.filter((r) => r.id !== 'vps').every((r) => r.group === 4 && r.confidence === 'low'))
  assert.equal(workspace({ empty: true, rows: rows.filter((r) => r.recommended) }).resources.length, 1)
})
test('loss of internal telemetry never replaces independent HTTP evidence', () => {
  const { projects } = workspace({ modes: { 2: 2 } })
  const p = projects[2]
  assert.equal(p.nodes[2].status, 'red')
  assert.equal(p.nodes[3].status, 'unknown')
  assert.equal(p.nodes[6].status, 'unknown')
  assert.equal(p.nodes[5].status, 'good')
  assert.deepEqual(p.nodes[3].metric, [])
})
test('quota pause, restore and first sample use one canonical resource', () => {
  const args = { rows: selected, sampled: selected.map((r) => r.key) }
  const original = workspace(args)
  const keep = original.hosts[0].key
  const paused = workspace({ ...args, free: true, keep })
  assert.equal(paused.hosts.filter((r) => r.status === 'paused').length, 4)
  assert.equal(paused.projects.find((p) => p.id === 'pine').nodes.find((r) => r.id === 'web').status, 'paused')
  assert.equal(paused.resources.find((r) => r.id === 'http').status, 'good')
  assert.equal(original.resources.find((r) => r.id === 'web').status, 'good')
})
test('permissions guard writes, old demo rows cannot inject status or readings', () => {
  const old = restoreRows([
    { id: 'vps', status: 'good' },
    { id: 'web', group: 2, frequency: '5', value: 'untrusted' },
  ])
  assert.equal(old[1].group, 2)
  assert.notEqual(old[1].value, 'untrusted')
  for (const role of ['只读成员', '平台管理员']) {
    assert.equal(permissions(role).edit, false)
    assert.equal(confirmRows(old, selected, role), old)
  }
  assert.equal(permissions('平台管理员').workspace, false)
  assert.equal(permissions('管理员').billing, false)
  assert.equal(confirmRows(old, selected, '管理员').length, 10)
  assert.equal(confirmRows(old, selected, '管理员').find((r) => r.id === 'web').group, 2)
})

test('manual assignments survive restore without fabricating dependencies', () => {
  const rows = restoreRows(selected.map((r) => ({ ...r, group: r.id === 'web' ? 2 : r.group })))
  const { projects } = workspace({ rows })
  const pine = projects.find((p) => p.id === 'pine')
  const whale = projects.find((p) => p.id === 'whale')
  assert.ok(!pine.nodes.some((r) => r.id === 'web'))
  assert.ok(whale.nodes.some((r) => r.id === 'web'))
  assert.equal(rows.length, 10)
  assert.equal(
    confirmRows(
      rows,
      candidates().filter((r) => r.group === 4),
      '工作空间所有者',
    ),
    rows,
  )
})

test('revoked access leaves resources and external samples intact', () => {
  const sampled = selected.map((r) => r.key)
  const { resources } = workspace({ rows: selected, denied: true, sampled })
  assert.equal(resources.length, 50)
  assert.equal(resources.find((r) => r.id === 'http').status, 'good')
  for (const id of ['web', 'db', 'edge', 'img']) {
    const r = resources.find((n) => n.id === id)
    assert.equal(r.status, 'denied')
    assert.deepEqual(r.metric, [])
  }
})

test('excluded tasks remain paused after sampling and restoring the plan', () => {
  const rows = candidates().map((r) => (r.group === 4 ? { ...r, group: 2 } : r))
  const args = { rows, sampled: rows.map((r) => r.key) }
  for (const free of [true, false]) {
    const { resources } = workspace({ ...args, free })
    for (const id of ['stage', 'task']) assert.equal(resources.find((r) => r.id === id).status, 'paused')
  }
})
