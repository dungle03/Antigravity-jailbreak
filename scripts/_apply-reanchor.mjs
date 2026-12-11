// Bake the reanchor table into the current version profile, hard-validating each entry first (host read-only)
//
// Usage: node scripts/_apply-reanchor.mjs [--rebuild] [--apply]
// The table lives in profiles/_tables/<host version>.reanchor.mjs; no table means no work to do
// Without --apply it only validates and previews; the profile is not written.
import { readFileSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { loadConfig, profilePath } from '../src/util/paths.mjs'
import { readJson, writeJson } from '../src/util/fs.mjs'
import { lineBounds } from '../src/util/bytes.mjs'
import { hostVersion } from '../src/util/paths.mjs'
import { applyAccepted, saveProfile } from '../src/host/reanchor/accept.mjs'
import { getOriginal, originalKeyFor } from '../src/state/backups.mjs'


const cfg = loadConfig()
const apply = process.argv.includes('--apply')
const version = hostVersion(cfg.hostRoot)
const tableUrl = new URL('../profiles/_tables/' + version + '.reanchor.mjs', import.meta.url)
const { ENTRIES } = await import(tableUrl).catch(() => ({ ENTRIES: [] }))
if (!ENTRIES.length) { console.error('no reanchor table: profiles/_tables/' + version + '.reanchor.mjs'); process.exit(2) }
const path = profilePath(cfg, version)
// --rebuild: regenerate the profile from the carried table, then bucket it (idempotent, iterate as often as needed)
if (process.argv.includes('--rebuild')) {
  rmSync(path, { force: true })
  execFileSync(process.execPath, ['scripts/build-profile.mjs'], { stdio: 'inherit' })
}
const profile = readJson(path, null)
if (!profile) { console.error('no profile: ' + path); process.exit(2) }

// Validation always runs against the original (probes are already gone from an armored live file)
const marker = profile?.binary?.marker || '**[ARMOR v3]'
const live = readFileSync(cfg.binaryPath)
const origKey = originalKeyFor(cfg, cfg.binaryPath)
const orig = origKey ? getOriginal(cfg, origKey) : null
const buf = live.includes(Buffer.from(marker, 'utf8')) && orig ? orig.buf : live
console.log(buf === live ? 'validation baseline: live (not armored)' : 'validation baseline: content-addressed original (armored; compare against the original)')

const count = (s) => {
  const b = Buffer.from(s, 'utf8')
  let i = 0, n = 0
  for (;;) { const k = buf.indexOf(b, i); if (k < 0) break; n++; i = k + 1 }
  return n
}

const bad = []
const ok = []
const lineSeen = new Map()
let skippedDup = 0
for (const e of ENTRIES) {
  const n = count(e.probe)
  const pb = Buffer.byteLength(e.probe, 'utf8')
  const rb = Buffer.byteLength(e.repl, 'utf8')
  if (!n) { bad.push(`${e.id} probe not found: ${JSON.stringify(e.probe)}`); continue }
  if (e.kind === 'line') {
    if (e.probe.includes('\n')) { bad.push(`${e.id} line-level probe contains a newline`); continue }
    // Line width: the line containing the hit must have room for repl
    let i = buf.indexOf(Buffer.from(e.probe, 'utf8')), fit = true, span = 0
    for (; i >= 0; i = buf.indexOf(Buffer.from(e.probe, 'utf8'), i + 1)) {
      const [a, b] = lineBounds(buf, i)
      span = Math.max(span, b - a)
      if (rb > b - a) fit = false
    }
    if (!fit) { bad.push(`${e.id} line too narrow, need ${rb} have ${span}: ${JSON.stringify(e.probe)}`); continue }
    if (e.repl.includes(e.probe)) { bad.push(`${e.id} repl contains the probe itself; verify will judge it as not gone`); continue }
  } else {
    if (rb > pb) { bad.push(`${e.id} does not fit, need ${rb} have ${pb}: ${JSON.stringify(e.probe)}`); continue }
  }
  // A new anchor must not duplicate an existing probe in the profile (duplicates are skipped so the same profile can be iterated repeatedly)
  const dup = [profile.sentencePatches, profile.fixedPatches, profile.linePatches]
    .some((l) => (l || []).some((p) => p.probe === e.probe))
  if (dup) { skippedDup++; continue }
  // oldProbe must be in knownGone
  if (e.oldProbe && !(profile.verify.knownGone || []).some((g) => (typeof g === 'string' ? g : g.probe) === e.oldProbe)) {
    bad.push(`${e.id} oldProbe not in knownGone: ${JSON.stringify(e.oldProbe)}`)
    continue
  }
  // One replacement swaps a whole line; two entries landing on the same line would eat each other, so they must be merged into one
  if (e.kind === 'line') {
    let i = buf.indexOf(Buffer.from(e.probe, 'utf8'))
    for (; i >= 0; i = buf.indexOf(Buffer.from(e.probe, 'utf8'), i + 1)) {
      const [a, b] = lineBounds(buf, i)
      const key = a + '-' + b
      if (lineSeen.has(key) && lineSeen.get(key) !== e.id) {
        bad.push(`${e.id} and ${lineSeen.get(key)} land on the same line; merge them into one`)
      } else lineSeen.set(key, e.id)
    }
    if (bad.length && bad[bad.length - 1].startsWith(String(e.id) + ' ')) continue
  }
  ok.push(e)
}

console.log(`acceptable ${ok.length}/${ENTRIES.length} (skipped ${skippedDup} already in the profile)`)
for (const b of bad) console.log('  ✗ ' + b)
if (bad.length) { console.log('\nbad entries found; fix the table first'); process.exit(1) }

const { profile: next, skipped } = applyAccepted(profile, ok)
next.verify.mustVanish = [...new Set(next.verify.mustVanish)]
next.stats.entries = (next.blockReplacement ? 1 : 0) + next.sentencePatches.length + next.fixedPatches.length + next.linePatches.length
next.stats.dead = (next.verify.knownGone || []).length + (next.stats.blockFit?.ok ? 0 : 1)
next.stats.alive = next.stats.entries - next.stats.dead
next.stats.coverage = next.stats.alive / Math.max(1, next.stats.entries)
console.log(`accepted ${ok.length} entries (skipped duplicates ${skipped.length})  entries ${next.stats.entries} coverage ${next.stats.coverage.toFixed(3)}`)

if (!apply) { console.log('dry-run; add --apply to write the profile'); process.exit(0) }
saveProfile(path, next)
writeJson(path, next)
console.log('profile written to ' + path)
