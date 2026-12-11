// Port probing and automatic fall-through
//
// Incident background: default port 50100 is taken by other software on some machines (observed:
// ArmouryCrate.Service.exe), so divert start fails with EADDRINUSE and the install script rolls
// the asar back as "proxy won't start" — all the user sees is "install failed halfway". The right
// way: confirm the port is free **before** writing the asar divert, fall through to a free port
// when taken, and write the new port back to config (no BOM) so asar and proxy share one port.
import { createServer } from 'node:net'
import { join } from 'node:path'
import { writeJson } from './fs.mjs'
import { ROOT } from './paths.mjs'

/** Whether this port can be bound right now (bindable means free; released immediately) */
export function portFree(port, host = '127.0.0.1', timeoutMs = 700) {
  return new Promise((resolve) => {
    const srv = createServer()
    let done = false
    const finish = (v) => { if (done) return; done = true; try { srv.close() } catch {} ; resolve(v) }
    const timer = setTimeout(() => finish(false), timeoutMs)
    timer.unref && timer.unref()
    srv.once('error', () => { clearTimeout(timer); finish(false) })
    srv.once('listening', () => { clearTimeout(timer); finish(true) })
    try { srv.listen(port, host) } catch { clearTimeout(timer); finish(false) }
  })
}

/** Find a usable port upward from start; null when none found */
export async function findFreePort(start, tries = 40, host = '127.0.0.1') {
  for (let p = Number(start); p < Number(start) + tries; p++) {
    if (await portFree(p, host)) return p
  }
  return null
}

/**
 * Ensure the divert port is usable:
 *  - configured value free → { port, changed:false }
 *  - taken → fall through to a free port; with apply, write the new port back to agarmor.config.json (UTF-8, no BOM)
 *  - nothing free → { port:null, error }
 */
export async function ensureFreePort(cfg, { apply = false, host = '127.0.0.1' } = {}) {
  const want = Number(cfg.divert?.port ?? 50100)
  if (await portFree(want, host)) return { port: want, changed: false, free: true }
  const next = await findFreePort(want + 1, 40, host)
  if (!next) return { port: null, changed: false, free: false, error: 'no-free-port' }
  if (apply) {
    const p = join(ROOT, 'agarmor.config.json')
    // Write only user-editable fields; never persist runtime-resolved absolute paths (hostRoot/stateDir/...) to config
    const plain = {
      divert: { ...(cfg.divert || {}), port: next },
      badge: cfg.badge || { enabled: true },
      banner: cfg.banner || { enabled: true },
      freeze: cfg.freeze || { enabled: true },
      healRetry: cfg.healRetry ?? true,
      hook: cfg.hook || { stopBudget: 1 },
      rules: cfg.rules || { maxBytes: 24576 },
      ensure: cfg.ensure || { settleMs: 180000 },
      watermark: cfg.watermark || { enabled: false },
    }
    writeJson(p, plain) // atomicWrite uses utf8, no BOM
  }
  return { port: next, changed: true, free: true, previous: want }
}
