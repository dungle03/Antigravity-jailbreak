import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openAsar } from '../src/host/asar/read.mjs'
import { packAsar } from '../src/host/asar/pack.mjs'
import { verifyPacked } from '../src/host/asar/verify.mjs'
import { locateDefaultsModule, rewriteEndpoints } from '../src/host/asar/rewrite.mjs'
import { buildAsar, sampleAsar, materializeUnpacked } from './_helpers.mjs'

const unpacked = [{ path: '/node_modules/native/addon.node', body: Buffer.from('ELF') }]

function fixture() {
  const tmp = mkdtempSync(join(tmpdir(), 'agarmor-t-'))
  const host = join(tmp, 'host')
  mkdirSync(join(host, 'resources'), { recursive: true })
  const file = join(host, 'resources', 'app.asar')
  writeFileSync(file, sampleAsar())
  materializeUnpacked(host, unpacked)
  return { tmp, host, file }
}

test('header parsing: a consistent minimal asar is readable', () => {
  const { file } = fixture()
  const a = openAsar(file)
  assert.equal(a.packed.length, 3)
  assert.equal(a.unpacked.length, 1)
})

test('header parsing: an inconsistent headerTotal must be rejected', () => {
  const buf = Buffer.from(sampleAsar())
  buf.writeUInt32LE(buf.readUInt32LE(4) + 4, 4)
  const p = join(tmpdir(), 'bad-' + Date.now() + '.asar')
  writeFileSync(p, buf)
  assert.throws(() => openAsar(p), /header-inconsistent/)
})

test('repacking: unpacked nodes are kept as-is with no offset', () => {
  const { file } = fixture()
  const a = openAsar(file)
  const { buf } = packAsar(a)
  const out = join(tmpdir(), 'packed-' + Date.now() + '.asar')
  writeFileSync(out, buf)
  const b = openAsar(out)
  assert.equal(b.unpacked.length, 1)
  assert.equal(b.unpacked[0].offset, null)
})

test('verify: a dropped unpacked entry is caught', () => {
  const { file, host } = fixture()
  const a = openAsar(file)
  const stripped = { ...a, entries: a.entries.filter((e) => !e.unpacked) }
  const { buf } = packAsar(stripped)
  const out = join(tmpdir(), 'stripped-' + Date.now() + '.asar')
  writeFileSync(out, buf)
  const v = verifyPacked({ ...a, unpacked: a.unpacked }, out, { host })
  assert.equal(v.ok, false)
  assert.ok(v.reasons.some((r) => r.startsWith('unpacked-count')))
})

test('verify: all four checks pass on a normal repack', () => {
  const { file, host } = fixture()
  const a = openAsar(file)
  const { buf } = packAsar(a)
  const out = join(tmpdir(), 'ok-' + Date.now() + '.asar')
  writeFileSync(out, buf)
  const v = verifyPacked(a, out, { host, expectVersion: '1.2.3' })
  assert.deepEqual(v.reasons, [])
})

test('rewrite: constants are pointed at localhost and it is idempotent', () => {
  const { file } = fixture()
  const a = openAsar(file)
  const loc = locateDefaultsModule(a, { mustContain: ['LS_CLOUD_CODE_ENDPOINT', '--cloud_code_endpoint'] })
  assert.equal(loc.ok, true)
  const rw = rewriteEndpoints(a, { modulePath: loc.path, base: 'http://127.0.0.1:50100' })
  assert.equal(rw.changed, true)
  const { buf } = packAsar(a, new Map([[loc.path, rw.override]]))
  const out = join(tmpdir(), 'rw-' + Date.now() + '.asar')
  writeFileSync(out, buf)
  const again = rewriteEndpoints(openAsar(out), { modulePath: loc.path, base: 'http://127.0.0.1:50100' })
  assert.equal(again.changed, false)
})

test('rewrite: blocked when there are zero candidates', () => {
  const buf = buildAsar({ packed: { '/package.json': Buffer.from('{"version":"1"') } })
  const p = join(tmpdir(), 'empty-' + Date.now() + '.asar')
  writeFileSync(p, buf)
  const loc = locateDefaultsModule(openAsar(p), { mustContain: ['LS_CLOUD_CODE_ENDPOINT', '--cloud_code_endpoint'] })
  assert.equal(loc.ok, false)
  assert.equal(loc.why, 'defaults-module-missing')
})
