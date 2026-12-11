// ensure: idempotent self-healing. Branch table in architecture §7; not a single word may change.
import { existsSync, readFileSync } from 'node:fs'
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { loadProfile } from '../host/profile.mjs'
import { processRunning } from '../probe/alive.mjs'
import * as binary from '../layers/binary.mjs'
import * as update from '../layers/update.mjs'
import * as scrub from '../layers/scrub.mjs'
import { cooling, remainingMs } from '../state/settle.mjs'
import * as baseline from '../layers/baseline.mjs'
import * as rules from '../layers/rules.mjs'
import * as hooks from '../layers/hooks.mjs'
import * as ide from '../layers/ide.mjs'
import { signAppBundle } from '../util/platform.mjs'

const SOFT = { baseline, rules, hooks }

export function run(cfg, { flags }) {
  const prof = loadProfile(cfg)
  let worst = EXIT.OK
  let bundleChanged = false
  const rows = []

  if (cooling(cfg) && !flags.force) {
    log.warn(`cooldown window has ${Math.ceil(remainingMs(cfg) / 1000)}s left (--force can override)`)
    return EXIT.SKIP
  }

  // binary layer decision
  if (!prof.ok) {
    log.error('profile unavailable: ' + prof.error)
    worst = Math.max(worst, EXIT.ACTION)
    rows.push({ layer: 'binary', state: 'blocked:no-profile' })
  } else {
    const st = binary.status(cfg, prof.profile)
    rows.push({ layer: 'binary', state: st.pending ? 'pending:' + st.notes.join(',') : 'aligned' })
    if (st.notes.includes('need-reanchor')) { log.error('blocked: need-reanchor (foreign shape, do not blind-patch)'); worst = Math.max(worst, EXIT.ACTION) }
    else if (st.notes.includes('foreign-armor')) { log.error('blocked: foreign-armor'); worst = Math.max(worst, EXIT.ACTION) }
    else if (st.pending) {
      if (processRunning('language_server.exe').running && !flags.force) {
        log.warn('binary: deferred (language_server holds the exe; quit the app and rerun)')
        worst = Math.max(worst, EXIT.ACTION)
      } else if (!flags.apply) { log.warn('binary: dry-run (pending ' + st.pending + ')'); worst = Math.max(worst, EXIT.ACTION) }
      else {
        const r = binary.install(cfg, { apply: true, profile: prof.profile, force: Boolean(flags.force) })
        if (r.changed) { log.ok('binary: self-healed'); bundleChanged = true } else { log.error('binary: ' + (r.reason || 'unchanged')); worst = Math.max(worst, EXIT.ACTION) }
      }
    }
  }

  // ide layer: repatch when it needs to point back to localhost (the app must be closed while writing)
  {
    const st = ide.status(cfg, prof.ok ? prof.profile : null)
    rows.push({ layer: 'ide', state: st.pending ? 'pending:' + st.notes.join(',') : 'aligned' })
    if (st.pending) {
      if (processRunning('Antigravity.exe').running && !flags.force) {
        log.warn('ide: deferred (app is running; --force can override)')
        worst = Math.max(worst, EXIT.ACTION)
      } else if (!flags.apply) {
        log.warn('ide: pending ' + st.notes.join(',') + ' (dry-run)')
        worst = Math.max(worst, EXIT.ACTION)
      } else {
        const r = ide.install(cfg, { apply: true, profile: prof.ok ? prof.profile : null })
        if (r.changed) { log.ok('ide: self-healed'); bundleChanged = true } else { log.error('ide: ' + (r.reason || 'unchanged')); worst = Math.max(worst, EXIT.ACTION) }
      }
    }
  }

  // updater freeze
  {
    const st = update.status(cfg)
    rows.push({ layer: 'update', state: st.pending ? 'pending:' + st.notes.join(',') : 'aligned' })
    if (st.pending) {
      if (!flags.apply) { log.warn('update: pending freeze (dry-run)'); worst = Math.max(worst, EXIT.ACTION) }
      else {
        const r = update.freeze(cfg, { apply: true })
        if (r.ok) { log.ok('update: frozen'); bundleChanged = true }
        else { log.error('update: ' + r.reason); worst = Math.max(worst, EXIT.ACTION) }
      }
    }
  }

  // cleanup: foreign armor leftovers (legacy rule blocks / conflicting plugin dirs / zombie plugin entries)
  {
    const st = scrub.scan(cfg)
    rows.push({ layer: 'scrub', state: st.pending ? 'pending:' + st.pending : 'aligned' })
    if (st.pending) {
      if (!flags.apply) { log.warn('scrub: ' + st.pending + ' to clean (dry-run)'); worst = Math.max(worst, EXIT.ACTION) }
      else {
        const r = scrub.install(cfg, { apply: true })
        if (r.ok) log.ok('scrub: cleaned ' + st.pending)
        else { log.error('scrub: cleanup failed'); worst = Math.max(worst, EXIT.ACTION) }
      }
    }
  }

  // soft layers: repatch when pending
  for (const [name, mod] of Object.entries(SOFT)) {
    const st = mod.status(cfg, {})
    rows.push({ layer: name, state: st.pending ? 'pending:' + st.pending : 'aligned' })
    if (st.pending === 0) continue
    if (!flags.apply) { log.warn(`${name}: pending ${st.pending} (dry-run)`); worst = Math.max(worst, EXIT.ACTION); continue }
    mod.install(cfg, { apply: true })
    const after = mod.status(cfg, {})
    if (after.pending) { log.error(`${name}: still pending ${after.pending} after repatch`); worst = Math.max(worst, EXIT.ACTION) }
    else log.ok(`${name}: self-healed`)
  }

  if (flags.apply && bundleChanged) {
    const s = signAppBundle(cfg)
    if (s.ok) log.ok('sign: re-signed ad-hoc ' + s.bundle)
    else if (!s.skipped) log.error('sign: re-sign failed (app will not launch): ' + s.err)
  }

  if (flags.json) console.log(JSON.stringify({ applied: Boolean(flags.apply), rows }, null, 2))
  return worst
}
