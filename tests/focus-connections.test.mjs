import test from 'node:test'
import assert from 'node:assert/strict'
import { seed, discover, combine, suspended } from '../src/prototype/focus/connections.js'

test('blank and saved-only connections do not create candidates', () => {
  assert.deepEqual(discover(seed('new'), []), [])
  assert.deepEqual(
    discover(
      seed().map((c) => ({ ...c, synced: false })),
      [],
    ),
    [],
  )
})

test('two account scopes remain separate and expired grants cannot discover', () => {
  const links = seed()
  links[3].synced = true
  const [pine, lake] = discover(links, [])
  assert.deepEqual(lake.bindings, [links[1]])
  assert.equal(pine.bindings.length, 5)
  links[3].status = '正常'
  assert.deepEqual(discover(links, [])[1].bindings, [links[1], links[3]])
})

test('confirmed scope excludes skipped sources and repeated discovery preserves identity', () => {
  const links = seed()
  const [pine] = discover(links, [])
  const ids = [links[0].id, links[6].id]
  const project = combine(pine, ids, 'Docs', true)
  assert.deepEqual(project.sources, ['网站', 'Vercel', '服务器'])
  assert.equal(project.hostName, links[6].name)
  const [again] = discover(links, [project])
  assert.equal(again.name, 'Docs')
  assert.deepEqual(combine(again, ids, again.name, false), project)
})

test('revocation and scope reduction affect only the associated grant', () => {
  const links = seed()
  const [pine] = discover(links, [])
  const project = combine(
    pine,
    pine.bindings.map((c) => c.id),
    pine.name,
  )
  links[0].status = '授权失效'
  assert.deepEqual(suspended(project, links), [links[0]])
  links[0].status = '正常'
  links[0].scopes = ['shop']
  assert.deepEqual(suspended(project, links), [links[0]])
  links[0].scopes = ['pine']
  assert.deepEqual(suspended(project, links), [])
})

test('explicit HTTP site stays HTTP when merged with DNS in either order', () => {
  const dns = seed()[2]
  const web = {
    ...dns,
    id: 'http',
    kind: '网站',
    vendor: '网站',
    domain: 'pine.example',
    name: '松果文档',
    http: true,
    path: '/',
  }
  for (const links of [
    [dns, web],
    [web, dns],
  ]) {
    const result = discover(links, [])
    assert.equal(result.length, 1)
    assert.equal(result[0].http, true)
  }
})
