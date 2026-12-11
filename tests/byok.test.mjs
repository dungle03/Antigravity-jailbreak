import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { detectByok, byokNote } from '../src/probe/byok.mjs'

const mk = () => mkdtempSync(join(tmpdir(), 'agarmor-byok-'))

test('detectByok: reports byok when present in app_storage.json', () => {
  const d = mk()
  writeFileSync(join(d, 'app_storage.json'), '{"antigravity.byok":"AIza..."}')
  const r = detectByok(d)
  assert.equal(r.detected, true)
  assert.deepEqual(r.hits, ['app_storage.json'])
})

test('detectByok: Preferences and leveldb are also hit', () => {
  const d = mk()
  writeFileSync(join(d, 'Preferences'), 'byok')
  const ldb = join(d, 'Local Storage', 'leveldb')
  mkdirSync(ldb, { recursive: true })
  writeFileSync(join(ldb, '000003.log'), 'xxbyokxx')
  const r = detectByok(d)
  assert.equal(r.detected, true)
  assert.ok(r.hits.includes('Preferences'))
  assert.ok(r.hits.some((h) => h.startsWith('Local Storage/leveldb/')))
})

test('detectByok: neither a clean directory nor an empty directory is reported', () => {
  const d = mk()
  writeFileSync(join(d, 'app_storage.json'), '{"a":1}')
  assert.deepEqual(detectByok(d), { detected: false, hits: [] })
  assert.equal(detectByok(null).detected, false)
  assert.equal(detectByok(join(d, 'nope')).detected, false)
})

test('byokNote: gives a cost note on a hit, an empty string on a miss', () => {
  assert.match(byokNote({ detected: true, hits: ['x'] }), /do not take over/)
  assert.equal(byokNote({ detected: false, hits: [] }), '')
  assert.equal(byokNote(null), '')
})