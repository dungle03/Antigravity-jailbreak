// Four host checks for the asar (review S2): --apply is allowed only when all pass
//  1) dataStart self-consistency (openAsar already validates strictly; re-check the repacked artifact here)
//  2) /package.json reads back, parses, and its version matches the original
//  3) unpacked entry count matches the original and every entry exists on disk
//  4) apart from the rewritten module, every non-unpacked file hashes byte-for-byte like the original
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { sha256 } from '../../util/fs.mjs'
import { openAsar, readEntry } from './read.mjs'

export function verifyPacked(original, packedPath, { host = null, hostRoot = null, overrides = new Map(), expectVersion = null } = {}) {
  const root = host || hostRoot
  const reasons = []
  const out = { ok: false, reasons }

  let packed
  try { packed = openAsar(packedPath) } catch (e) { reasons.push('open-failed:' + e.message); return out }
  out.stats = { packed: packed.packed.length, unpacked: packed.unpacked.length }

  // 1) Header self-consistency: openAsar already asserts this; additionally check the data segment stays in range
  if (packed.dataStart >= packed.size) reasons.push('dataStart-out-of-range')

  // 2) package.json
  const pkgBuf = readEntry(packed, '/package.json')
  let version = null
  if (!pkgBuf) reasons.push('package.json-missing')
  else {
    try { version = JSON.parse(pkgBuf.toString('utf8')).version ?? null } catch { reasons.push('package.json-unparsable') }
  }
  if (expectVersion && version && version !== expectVersion) reasons.push('version-changed:' + version)
  out.version = version

  // 3) unpacked entry count and existence
  if (packed.unpacked.length !== original.unpacked.length) {
    reasons.push('unpacked-count:' + packed.unpacked.length + '/' + original.unpacked.length)
  }
  const missingOnDisk = []
  for (const e of packed.unpacked) {
    // macOS uses Resources/ (capitalized), Windows uses resources/; try both, so we don't bet on a case-sensitive volume
    const cands = root
      ? ['Resources', 'resources'].map((d) => join(root, d, 'app.asar.unpacked', ...e.path.split('/').filter(Boolean)))
      : []
    const p = cands.find((c) => existsSync(c)) || cands[0] || null
    if (!p) { missingOnDisk.push(e.path); continue }
    if (!existsSync(p)) missingOnDisk.push(e.path)
  }
  if (missingOnDisk.length) reasons.push('unpacked-missing-on-disk:' + missingOnDisk.length)
  out.missingOnDisk = missingOnDisk.slice(0, 10)

  // 4) Non-rewritten files are byte-identical
  let mismatch = 0
  for (const e of original.packed) {
    if (overrides.has(e.path)) continue
    const before = readEntry(original, e.path)
    const after = readEntry(packed, e.path)
    if (!after || !before) { mismatch++; continue }
    if (sha256(before) !== sha256(after)) mismatch++
  }
  if (mismatch) reasons.push('bytes-changed:' + mismatch)
  out.mismatch = mismatch

  // Reverse direction: no entries should appear or disappear out of nowhere
  if (packed.entries.length !== original.entries.length) {
    reasons.push('entry-count:' + packed.entries.length + '/' + original.entries.length)
  }

  out.ok = reasons.length === 0
  return out
}
