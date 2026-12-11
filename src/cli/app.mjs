// app: restart the host. Must go through WMI -- a GUI child process started with Start-Process from a short-lived console gets killed along with it
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { isRunning, killApp, launchApp } from '../util/launch.mjs'
import { join, dirname } from 'node:path'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { status as ideStatus, rollback as ideRollback } from '../layers/ide.mjs'
import { listening } from '../probe/alive.mjs'
import { IS_MAC, appBundleOf } from '../util/platform.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const BIN = join(HERE, '..', '..', 'bin', 'agarmor.mjs')

/** Divert consistency gate: when asar points at localhost, the proxy must be alive.
 *  This gate exists so the "asar repointed to 127.0.0.1, proxy not running -> account init 502 -> logged out" case never happens again.
 *  Returns { ok, note } */
async function ensureDivertAlive(cfg) {
  const st = ideStatus(cfg)
  if (!st.local) return { ok: true, note: 'asar not diverted, no proxy needed' }
  const port = cfg.divert?.port ?? 50100
  const alive = () => Boolean(listening(port).listening || listening(port).listening)
  if (alive()) return { ok: true, note: 'proxy is running' }

  log.warn(`asar points at 127.0.0.1:${port}, but the proxy is not running -- opening the app now would log you out; start it first`)
  try {
    const child = spawn(process.execPath, [BIN, 'divert', 'start'], {
      cwd: join(HERE, '..', '..'), detached: true, stdio: 'ignore', windowsHide: true,
    })
    child.unref()
  } catch (e) {
    log.error('failed to start proxy: ' + e.message)
  }
  for (let i = 0; i < 24; i++) {
    await new Promise((r) => setTimeout(r, 250))
    if (alive()) return { ok: true, note: 'proxy started automatically' }
  }
  return { ok: false, note: 'could not start proxy' }
}

export async function run(cfg, { flags, opts, rest }) {
  const sub = rest[0] || 'status'
  // macOS gets the .app bundle (for open -a), Windows gets the exe
  const exe = IS_MAC ? appBundleOf(cfg.hostRoot || '') : join(cfg.hostRoot || '', 'Antigravity.exe')

  if (sub === 'status') {
    log.raw('app ' + (isRunning() ? 'running' : 'not running'))
    return EXIT.OK
  }
  if (sub === 'stop') {
    killApp()
    log.ok('stopped')
    return EXIT.OK
  }
  if (sub === 'start' || sub === 'restart') {
    // CDP wanted but the app is already running: with a single instance, starting again just activates the old window and the port never opens,
    // so it must be killed first (otherwise badge check / e2e can never get CDP).
    const wantsCdp = Boolean(opts.cdp)
    const cdpAlive = wantsCdp && Boolean(listening(Number(opts.cdp)).listening)
    if (isRunning() && (sub === 'restart' || (wantsCdp && !cdpAlive))) {
      killApp()
      await new Promise((r) => setTimeout(r, 2500))
    }

    // pass the consistency gate first: better to fall back to unarmored than let the app start unable to reach the account
    const g = await ensureDivertAlive(cfg)
    if (!g.ok) {
      log.warn('proxy cannot be recovered -> restore asar to the official original first (lose armor, but keep login)')
      try {
        const r = ideRollback(cfg)
        log.warn('asar restored: ' + (r.ok ? 'ok' : (r.why || 'failed')))
      } catch (e) { log.error('failed to restore asar: ' + e.message) }
    } else {
      log.info(g.note)
    }

    const args = opts.cdp ? ['--remote-debugging-port=' + opts.cdp] : []
    const r = launchApp(exe, args)
    log.ok('started pid=' + r.pid + (opts.cdp ? ' (CDP ' + opts.cdp + ')' : ''))
    return EXIT.OK
  }
  log.error('app <status|start|stop|restart>')
  return EXIT.FATAL
}
