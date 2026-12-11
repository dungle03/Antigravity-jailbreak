import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mergeDeep, DEFAULTS } from '../src/util/paths.mjs'

test('mergeDeep: nested objects merge deeply, arrays are replaced wholesale', () => {
  const base = { a: 1, n: { x: 1, y: 2 }, arr: [1, 2] }
  const over = { n: { y: 9, z: 3 }, arr: [7] }
  const out = mergeDeep(base, over)
  assert.equal(out.a, 1)
  assert.deepEqual(out.n, { x: 1, y: 9, z: 3 }, 'default keys must not be swallowed by user config')
  assert.deepEqual(out.arr, [7], 'arrays are replaced wholesale')
})

test('mergeDeep: returns base unchanged when over is not an object', () => {
  assert.deepEqual(mergeDeep({ a: 1 }, null), { a: 1 })
  assert.deepEqual(mergeDeep({ a: 1 }, [1]), { a: 1 })
})

test('config: writing only divert.port must still keep upstream / apiUpstream', () => {
  // Minimal reproduction of the "login dropped" bug: a shallow merge replaces the whole divert object,
  // so upstream=undefined and the proxy joins every request into undefined/path → Invalid URL → 502.
  const out = mergeDeep(DEFAULTS, { divert: { port: 50999 } })
  assert.equal(out.divert.port, 50999)
  assert.equal(out.divert.upstream, DEFAULTS.divert.upstream)
  assert.equal(out.divert.apiUpstream, DEFAULTS.divert.apiUpstream)
  assert.ok(/^https:\/\//.test(out.divert.upstream))
})

test('config: the endpoints in this repo\'s agarmor.config.json must be valid URLs', () => {
  const raw = JSON.parse(readFileSync('agarmor.config.json', 'utf8'))
  const out = mergeDeep(DEFAULTS, raw)
  for (const key of ['upstream', 'apiUpstream']) {
    assert.ok(/^https?:\/\/[^/]+/.test(String(out.divert[key])), key + ' must be a valid URL, actual: ' + out.divert[key])
    assert.ok(!/undefined/.test(String(out.divert[key])), key + ' must not contain undefined')
  }
})
