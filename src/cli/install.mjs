// install: layered installation, dry-run by default. Each layer computes pending first; 0 means noop.
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { loadProfile } from '../host/profile.mjs'
import { processRunning } from '../probe/alive.mjs'
import { ensureFreePort } from '../util/net.mjs'
import * as baseline from '../layers/baseline.mjs'
import * as rules from '../layers/rules.mjs'
import * as hooks from '../layers/hooks.mjs'
import * as ide from '../layers/ide.mjs'
import * as binary from '../layers/binary.mjs'
import * as update from '../layers/update.mjs'
import { signAppBundle } from '../util/platform.mjs'

export const LAYERS = { baseline, rules, hooks, ide, binary, update }

export function parseLayers(opts) {
  if (!opts.layer) return ['baseline', 'rules', 'hooks', 'ide', 'binary', 'update']
  const want = String(opts.layer).split(',').map((s) => s.trim()).filter(Boolean)
  for (const w of want) if (!LAYERS[w]) throw new Error('unknown layer: ' + w + ' (available: ' + Object.keys(LAYERS).join('/') + ')')
  return want
}

export function run(cfg, { flags, opts }) {
  const layers = parseLayers(opts)
  const workspaces = opts.workspaces ? String(opts.workspaces).split(',').filter(Boolean) : []
  const prof = loadProfile(cfg)
  let pending = 0
  let worst = EXIT.OK
  const rows = []

  // before writing the asar divert, confirm the divert port is available:
  // if a third party occupies the port, changing the asar hangs immediately (proxy cannot start = logged out).
  // if occupied, move on to a free port and write it back to the config, so asar and proxy use the same new port.
  if (layers.includes('ide')) {
    return ensurePortThenInstall(cfg, { flags, opts, layers, workspaces, prof, pending, worst, rows })
  }
  return installLayers(cfg, { flags, layers, workspaces, prof, pending, worst, rows })
}

async function ensurePortThenInstall(cfg, ctx) {
  const { flags } = ctx
  const r = await ensureFreePort(cfg, { apply: Boolean(flags.apply) })
  if (!r.free) {
    log.error('divert: no free port found (' + (r.error || 'no-free-port') + ') -- close the program occupying the port first')
    ctx.worst = EXIT.ACTION
    return installLayers(cfg, ctx)
  }
  if (r.changed) {
    // the new port must take effect immediately for the remaining layers of this install
    cfg.divert = { ...(cfg.divert || {}), port: r.port }
    log.warn(`divert: port ${r.previous} occupied -> using ${r.port}${flags.apply ? ' (written back to config)' : ' (dry-run, not written)'}`)
  } else {
    log.info('divert: port ' + r.port + ' available')
  }
  return installLayers(cfg, ctx)
}

function installLayers(cfg, { flags, layers, workspaces, prof, pending, worst, rows }) {
  let bundleChanged = false
  for (const name of layers) {
    const mod = LAYERS[name]
    const st = (name === 'ide' || name === 'binary')
      ? mod.status(cfg, prof.ok ? prof.profile : null)
      : mod.status(cfg, { workspaces })
    rows.push({ layer: name, pending: st.pending, notes: st.notes })
    pending += st.pending
    if (st.pending === 0) { log.info(`${name}: aligned (noop)`); continue }

    // the app must be closed while writing exe/asar; --force can override (the exe may still be locked and hit the locked branch)
    const needsClosed = name === 'ide' || name === 'binary'
    if (needsClosed && processRunning('Antigravity.exe').running && !flags.force) {
      log.warn(`${name}: Antigravity is running -> deferred (--force can override)`)
      rows[rows.length - 1].deferred = true
      worst = Math.max(worst, EXIT.ACTION)
      continue
    }

    const r = name === 'update'
      ? mod.freeze(cfg, { apply: flags.apply, withHosts: Boolean(flags['with-hosts']) })
      : mod.install(cfg, {
        apply: flags.apply, workspaces,
        profile: prof.ok ? prof.profile : null,
        force: Boolean(flags.force),
        forceForeign: Boolean(flags['force-foreign']),
      })
    if (r?.reason) {
      rows[rows.length - 1].blocked = r.reason
      if (!['planned'].includes(r.reason)) worst = Math.max(worst, EXIT.ACTION)
    }
    // ide / binary / update write files inside the .app bundle; on macOS they must be re-signed after changes
    if (flags.apply && ['ide', 'binary', 'update'].includes(name) && (r?.changed || r?.ok)) bundleChanged = true
  }

  if (flags.apply && bundleChanged) {
    const s = signAppBundle(cfg)
    if (s.ok) log.ok('sign: re-signed ad-hoc ' + s.bundle)
    else if (!s.skipped) log.error('sign: re-sign failed (app will not launch): ' + s.err)
  }

  if (flags.json) { console.log(JSON.stringify({ applied: Boolean(flags.apply), pending, rows }, null, 2)); return pending && !flags.apply ? EXIT.ACTION : worst }
  if (!pending) { log.ok('all aligned'); return worst }
  if (!flags.apply) { log.warn(`${pending} pending -- add --apply to write`); return EXIT.ACTION }
  log.ok('written; run verify to double-check')
  return worst
}
