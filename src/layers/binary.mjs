// L5 binary layer: equal-length patching (marker idempotent, content-addressed original, auto-restore when verify fails)
import { existsSync, readFileSync, renameSync, copyFileSync, rmSync, chmodSync, openSync, readSync, closeSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { atomicWrite, sha256, writeJson } from '../util/fs.mjs'
import { log } from '../util/log.mjs'
import { applyEdits, diffRanges, changesWithin, resolveOverlaps } from '../util/bytes.mjs'
import { planEdits } from '../host/anchors.mjs'
import { guidelineEdits, renameEdits, scanGuidelines, rollbackTable } from './guidelines.mjs'
import { verifyBinary } from '../host/verify.mjs'
import { shapeGate, OWN_MARKER_DEFAULT } from '../host/profile.mjs'
import { saveOriginal, restoreOriginal, refreshStaleOriginal, getOriginal, originalKeyFor } from '../state/backups.mjs'
import { clearStamp, writeStamp } from '../state/stamp.mjs'
import { IS_MAC, adhocSignFile } from '../util/platform.mjs'
export const BINARY_LAYER = true

export function status(cfg, profile) {
  if (!existsSync(cfg.binaryPath)) return { layer: 'binary', pending: 1, notes: ['binary-missing'] }
  const buf = readFileSync(cfg.binaryPath)
  const g = shapeGate(cfg, profile, buf)
  const v = verifyBinary(cfg, profile)
  const notes = [...g.problems]
  if (g.shape === 'foreign') notes.push('need-reanchor')
  if (g.shape === 'foreign-armor') notes.push('foreign-armor')
  if (g.shape === 'armored-residual' && !v.clean) notes.push('residual:' + g.pending)
  // Not-yet-armored also counts as pending: verify's reasons are the gaps (marker missing / anchors still present)
  if (!v.clean && !['foreign', 'foreign-armor'].includes(g.shape)) notes.push(...v.reasons.slice(0, 3))
  // Armored but no original in the original store → uninstall can't restore, must be reported
  if (g.armored && !originalKeyFor(cfg, cfg.binaryPath)) notes.push('no-original')
  return { layer: 'binary', pending: notes.length, notes, shape: g.shape, covered: g.pending, total: g.total }
}

/** Liveness check: run `--stamp` on the patched file first; rc≠0 means the patch broke it */
export function stampCheck(exePath, { timeoutMs = 15000 } = {}) {
  let target = exePath
  let cleanupPath = null
  if (IS_MAC) {
    // The copy atomicWrite writes has no execute bit, add it first (this tmp is later renamed into the bundle, keep 755).
    try { chmodSync(exePath, 0o755) } catch {}
    // On arm64 the kernel kills a Mach-O with an invalid signature outright, so the self-check must run a signed copy;
    // but signing tmp directly would make the file longer (signature blob size differs) and break the repo-wide equal-length invariant, so verify would roll back on the spot.
    // Correct approach: sign a throwaway copy to run --stamp, keep tmp itself unsigned and equal-length, then sign everything at bundle level with codesign --deep.
    if (isMachO(exePath)) {
      cleanupPath = exePath + '.stamptest'
      try {
        copyFileSync(exePath, cleanupPath)
        chmodSync(cleanupPath, 0o755)
        adhocSignFile(cleanupPath)
        target = cleanupPath
      } catch { cleanupPath = null; target = exePath }
    }
  }
  try {
    const out = execFileSync(target, ['--stamp'], { timeout: timeoutMs, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    return { ok: true, out: String(out).trim().split('\n')[0] || 'ok' }
  } catch (e) {
    return { ok: false, err: (e.stderr || e.message || '').toString().slice(0, 200) }
  } finally {
    if (cleanupPath) { try { rmSync(cleanupPath, { force: true }) } catch {} }
  }
}

function isMachO(p) {
  let fd
  try {
    fd = openSync(p, 'r')
    const b = Buffer.alloc(4)
    readSync(fd, b, 0, 4, 0)
    const magics = ['feedfacf', 'cffaedfe', 'cafebabe', 'bebafeca']
    return magics.includes(b.toString('hex'))
  } catch { return false } finally { if (fd !== undefined) { try { closeSync(fd) } catch {} } }
}

function swapInto(cfg, tmp, { force = false } = {}) {
  // A running exe locks the file: retry rename first (the reference package's approach), then overwrite-write, and finally leave .new for after restart.
  // 2026-12-10: retries raised from 8×400ms to 20×700ms (about 14 seconds). The Electron child process tree often releases the exe handle
  // several seconds after the main process; the old 3.2-second window was not enough on slow machines, so it hit locked and left
  // "an unarmored language_server.exe". With --force, kill leftover processes as a last resort, then retry.
  // On macOS rename can also EPERM when the file is in use; the same retry loop covers it.
  for (let i = 0; i < 20; i++) {
    try { renameSync(tmp, cfg.binaryPath); return 'renamed' } catch { sleepSync(700) }
    if (force && i === 6) killHostTree()
  }
  for (let i = 0; i < 8; i++) {
    try { copyFileSync(tmp, cfg.binaryPath); rmSync(tmp, { force: true }); return 'copied' } catch { sleepSync(700) }
  }
  return 'locked'
}

/** --force fallback: kill leftover host processes including the child process tree (dispatched per platform) */
function killHostTree() {
  if (process.platform === 'darwin') {
    for (const n of ['Antigravity', 'language_server']) {
      try { execFileSync('pkill', ['-9', '-f', n], { stdio: 'ignore', timeout: 15000 }) } catch { /* no such process (pkill returns 1 when nothing matches) */ }
    }
    return
  }
  for (const n of ['Antigravity.exe', 'language_server.exe']) {
    try { execFileSync('taskkill', ['/F', '/T', '/IM', n], { stdio: 'ignore', timeout: 15000 }) } catch { /* no such process */ }
  }
}

function sleepSync(ms) {
  try { execFileSync(process.execPath, ['-e', `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,${ms})`], { stdio: 'ignore' }) } catch { /* best effort */ }
}

export function install(cfg, { apply = false, profile, force = false } = {}) {
  const marker = profile?.binary?.marker || OWN_MARKER_DEFAULT
  let buf = readFileSync(cfg.binaryPath)
  let g = shapeGate(cfg, profile, buf)

  if (g.shape === 'foreign' && !force) { log.error('binary: shape foreign, reanchor first'); return { changed: false, reason: 'need-reanchor' } }
  if (g.shape === 'foreign-armor' && !force) { log.error('binary: foreign armor detected, --force-foreign required'); return { changed: false, reason: 'foreign-armor' } }
  if (g.shape === 'armored' && verifyBinary(cfg, profile).clean) {
    // Armored and intact → nothing to do. But confirm **the original store has the original of this exe on this machine**,
    // otherwise a future uninstall from a freshly extracted directory reports no-original and the exe stays armored (hit in v3.1.1).
    const hasOrig = Boolean(originalKeyFor(cfg, cfg.binaryPath))
    if (!hasOrig) {
      log.warn('binary: armored but no matching original in the original store — uninstall will not be able to restore the exe')
      log.warn('        fix: use 卸载.cmd to return to official first, then reinstall; or put the official language_server.exe back into resources\\bin')
      return { changed: false, reason: 'no-original', warning: true }
    }
    log.info('binary: already armored & clean (noop)')
    return { changed: false }
  }

  // Half-patched state: restore the original before re-patching (otherwise spaces get filled twice)
  let origKey = originalKeyFor(cfg, cfg.binaryPath)
  if (g.armored && !verifyBinary(cfg, profile).clean) {
    log.warn('binary: armored but with residual, restoring the original before re-patching')
    const orig = origKey ? getOriginal(cfg, origKey) : null
    if (!orig) { log.error('binary: original not found, run rollback --layer=binary first'); return { changed: false, reason: 'no-original' } }
    if (apply) { atomicWrite(cfg.binaryPath, orig.buf); buf = orig.buf; g = shapeGate(cfg, profile, buf) }
    else buf = orig.buf
  }

  const plan = planEdits(buf, profile)
  const r = plan.report

  // Official restriction clauses: blank whole sentences + disable the official system prompt template.
  // Merge with the anchor edits and resolve overlaps once, writing in a single pass (avoid filling twice where spaces were already filled).
  const gd = guidelineEdits(buf)
  const rn = renameEdits(buf)
  const merged = resolveOverlaps([...plan.edits, ...gd.edits, ...rn.edits])
  plan.edits = merged.edits
  plan.report.overlapsDropped += merged.dropped
  plan.report.overlapsClipped += merged.clipped
  log.info(`binary: clauses sentences=${gd.edits.length}(skipped ${gd.report.misses.length}) renames=${rn.edits.length}(skipped ${rn.report.misses.length})`)
  log.info(`binary: shape=${g.shape} block=${r.block.ok ? 'fit ' + r.block.span + 'B' : r.block.why}`)
  log.info(`binary: sentence ${r.sentences}(skipped ${r.sentenceSkipped})  fixed ${r.fixed}(skipped ${r.fixedSkipped})  line ${r.line}(skipped ${r.lineSkipped})`)
  log.info(`binary: overlaps dropped=${r.overlapsDropped} clipped=${r.overlapsClipped}  total edits ${plan.edits.length}`)
  if (r.misses.length) { log.warn('binary: missed ' + r.misses.length + ' entries: ' + r.misses.slice(0, 5).join(' / ')); }
  if (!plan.edits.length) { log.error('binary: no applicable edits'); return { changed: false, reason: 'no-edits' } }
  if (!apply) return { changed: false, planned: true, edits: plan.edits.length }

  const { out, applied, unfit } = applyEdits(buf, plan.edits)
  if (unfit) log.warn('binary: ' + unfit + ' entries do not fit after trimming')

  // Rollback table: record every blanked span so restoration can refill the original text from the table
  const gdRollback = rollbackTable(buf, plan.edits.filter((e) => e.label))
  try {
    writeJson(join(cfg.stateDir, 'guidelines-rollback.json'), {
      at: new Date().toISOString(), source: cfg.binaryPath, edits: gdRollback,
    })
  } catch (e) { log.warn('binary: rollback table write failed ' + e.message) }

  const gdScan = scanGuidelines(out)
  if (!gdScan.clean) log.warn('binary: clause residual ' + JSON.stringify(gdScan.sentencesLeft) + ' templates=' + gdScan.templatesLeft)
  const d = diffRanges(buf, out)
  if (!d.sameLength) { log.error('binary: length changed (equal-length invariant broken)'); return { changed: false, reason: 'length-changed' } }
  const outside = changesWithin(d, plan.edits)
  if (outside.length) { log.warn('binary: changed unplanned ranges at ' + outside.length + ' places') }

  // Original: save first when not armored (content-addressed); keep the existing original when armored
  if (!g.armored) {
    refreshStaleOriginal(cfg, cfg.binaryPath, marker)
    origKey = saveOriginal(cfg, cfg.binaryPath, buf, { why: 'pre-binary' }).key
  }

  const tmp = cfg.binaryPath + '.new'
  atomicWrite(tmp, out)

  // Before writing, prove this exe still runs (--stamp is the host's built-in build-info switch)
  const st = stampCheck(tmp)
  if (!st.ok) {
    log.error('binary: --stamp self-check failed, not replacing. ' + (st.err || ''))
    try { rmSync(tmp, { force: true }) } catch {}
    return { changed: false, reason: 'stamp-failed' }
  }
  log.ok('binary: --stamp self-check passed (' + st.out + ')')

  const how = swapInto(cfg, tmp, { force })
  if (how === 'locked') {
    log.error('binary: cannot write (language_server holds the exe) — quit Antigravity, then run ensure --apply')
    return { changed: false, reason: 'locked', staged: tmp }
  }
  log.ok(`binary: written (${how}), ${applied} places / ${d.bytes} bytes`)

  const v = verifyBinary(cfg, profile, { planned: { edits: plan.edits, original: buf } })
  if (!v.clean) {
    log.error('binary: verify failed — auto-restoring. ' + v.reasons.join(', '))
    const orig = origKey ? getOriginal(cfg, origKey) : null
    if (orig) { atomicWrite(cfg.binaryPath, orig.buf); log.warn('binary: rolled back to the original') }
    return { changed: true, reason: 'verify-failed', reasons: v.reasons }
  }
  writeStamp(cfg, { layers: { binary: { hash: sha256(out), version: profile.hostVersion } } })
  log.ok('binary: verify clean')
  log.warn('binary: restart Antigravity for it to take effect')
  return { changed: true, edits: applied }
}

export function rollback(cfg, profile) {
  const marker = profile?.binary?.marker || OWN_MARKER_DEFAULT
  const hit = restoreOriginal(cfg, cfg.binaryPath, marker)
  if (!hit) return { restored: false, reason: 'no-original' }
  // restoreOriginal uses atomicWrite: on macOS the execute bit is lost, add it back (bundle re-signing happens at the CLI layer)
  if (IS_MAC) { try { chmodSync(cfg.binaryPath, 0o755) } catch {} }
  clearStamp(cfg)
  return { restored: true }
}

function sha256OriginalKey(cfg) {
  const buf = existsSync(cfg.binaryPath) ? readFileSync(cfg.binaryPath) : null
  return buf ? sha256(buf).slice(0, 16) : ''
}
