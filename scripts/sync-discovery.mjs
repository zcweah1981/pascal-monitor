// Offline prototype only. Keep its preview in sync with the Go contract.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const sample = JSON.parse(readFileSync('internal/discovery/testdata/orion.json', 'utf8'))
const preview = (s) =>
  JSON.parse(execFileSync('go', ['run', './cmd/discovery-preview'], { input: JSON.stringify(s), encoding: 'utf8' }))
const result = { normal: preview(sample), limited: preview({ ...sample, docker: 'denied', services: [] }) }
const path = 'src/prototype/orion.json'
if (process.argv.includes('--check')) assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), result)
else writeFileSync(path, JSON.stringify(result, null, 2) + '\n')
