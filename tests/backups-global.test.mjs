// Regression lock for the v3.1.1 patch: the originals store can be found across directories (uninstall still restores after switching kit directories)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveOriginal, originalKeyFor, getOriginal, listOriginals, globalBackupDir, restoreOriginal } from '../src/state/backups.mjs'

// Use an isolated directory so tests don't write junk originals into the real global store (%LOCALAPPDATA%\\agarmor\\host-backups)
const TEST_STORE = mkdtempSync(join(tmpdir(), 'agarmor-store-'))
process.env.AGARMOR_BACKUP_DIR = TEST_STORE

const mkCfg = () => {
  const root = mkdtempSync(join(tmpdir(), 'agarmor-bk-'))
  const backupDir = join(root, 'state', 'host-backups')
  mkdirSync(backupDir, { recursive: true })
  return { root, backupDir }
}

test('originals store: defaults to the user-level directory (isolated by AGARMOR_BACKUP_DIR in tests)', () => {
  // The test process is already isolated to a temp directory; this verifies the "override takes effect" contract
  assert.ok(process.env.AGARMOR_BACKUP_DIR, 'the test should set AGARMOR_BACKUP_DIR for isolation')
  assert.equal(globalBackupDir(), process.env.AGARMOR_BACKUP_DIR)
})

test('originals store: an original saved under directory A is found and restored from directory B (another cfg)', () => {
  const cfgA = mkCfg()
  const cfgB = mkCfg()
  // Real-world case: the exe path is identical (under Program Files); only the kit / state directories differ
  const hostDir = mkdtempSync(join(tmpdir(), 'agarmor-host-'))
  const exe = join(hostDir, 'language_server.exe')
  const orig = Buffer.from('ORIGINAL-BINARY-CONTENT-' + Date.now())
  writeFileSync(exe, orig)

  // Save the original during install under directory A
  saveOriginal(cfgA, exe, orig, { why: 'test' })

  // Directory B (a fresh kit) should find the original by the same path
  const key = originalKeyFor(cfgB, exe)
  assert.ok(key, 'directory B should see the original saved by directory A (matched by file path)')
  const got = getOriginal(cfgB, key)
  assert.equal(got.buf.toString(), orig.toString())

  // Simulate uninstall from directory B: restore the armored exe back to the original
  writeFileSync(exe, 'ARMORED-CONTENT')
  const r = restoreOriginal(cfgB, exe)
  assert.ok(r, 'directory B should be able to restore')
  assert.equal(readFileSync(exe).toString(), orig.toString(), 'the exe should be back to the original')
})

test('originals store: listOriginals dedupes across stores and does not double count', () => {
  const cfg = mkCfg()
  const f = join(cfg.root, 'x.exe')
  const buf = Buffer.from('DEDUPE-' + Date.now())
  writeFileSync(f, buf)
  saveOriginal(cfg, f, buf)
  const list = listOriginals(cfg)
  const keys = list.map((m) => m.key)
  assert.equal(new Set(keys).size, keys.length, 'there should be no duplicate keys')
  assert.ok(keys.length >= 1)
})
