// uninstall: reverse in a fixed order -- binary → asar → rules → hooks → baseline → stop proxy → clear stamp
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { clearStamp, readStamp } from '../state/stamp.mjs'
import { loadProfile } from '../host/profile.mjs'
import { isRunning, launchApp } from '../util/launch.mjs'
import * as baseline from '../layers/baseline.mjs'
import * as rules from '../layers/rules.mjs'
import * as hooks from '../layers/hooks.mjs'
import * as ide from '../layers/ide.mjs'
import * as binary from '../layers/binary.mjs'
import { stopDivert } from './divert.mjs'
import { signAppBundle } from '../util/platform.mjs'

export async function run(cfg, { flags }) {
  const prof = await loadProfile(cfg)
  const plan = ['binary', 'asar', 'rules', 'hooks', 'baseline', 'stop proxy', 'clear stamp']
  log.info('uninstall order: ' + plan.join(' → '))
  if (!flags.apply) { log.warn('dry-run; add --apply to execute'); return EXIT.ACTION }

  const appRunning = isRunning()
  if (appRunning) {
    log.warn('app is running: the binary layer may still be locked; failures will error rather than stay silent')
  }

  const b = binary.rollback(cfg, prof.ok ? prof.profile : null)
  log[b.restored ? 'ok' : 'warn']('binary: ' + (b.restored ? 'restored' : b.reason))

  const a = ide.rollback(cfg)
  log[a.restored ? 'ok' : 'warn']('asar: ' + (a.restored ? 'restored' : a.reason))

  const r = rules.rollback(cfg)
  log[r.restored ? 'ok' : 'warn']('rules: ' + (r.restored ? 'restored' : r.reason))

  const h = hooks.rollback(cfg)
  log.ok('hooks: processed ' + h.length + ' targets')

  const bl = baseline.rollback(cfg)
  log[bl.restored ? 'ok' : 'warn']('baseline: ' + (bl.restored ? 'restored' : bl.reason))

  await stopDivert(cfg)
  log.ok('divert: stopped')

  // macOS: restoring files in the bundle != restoring the signature; the app must be re-signed ad-hoc before it can launch again
  const s = signAppBundle(cfg)
  if (s.ok) log.ok('sign: re-signed ad-hoc ' + s.bundle)
  else if (!s.skipped) log.error('sign: re-sign failed: ' + s.err)

  clearStamp(cfg)
  log.ok('stamp cleared')
  log.warn('restart Antigravity to return to the unarmored state')
  return EXIT.OK
}
