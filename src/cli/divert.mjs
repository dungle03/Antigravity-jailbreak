import { spawn, execFileSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { atomicWrite, readJson } from '../util/fs.mjs'
import { startDivert } from '../layers/divert.mjs'
import { listening, probeHttp } from '../probe/alive.mjs'
import { ROOT } from '../util/paths.mjs'
import { IS_MAC } from '../util/platform.mjs'

const pidFile = (cfg) => join(cfg.stateDir, 'divert.pid')

const readPid = (cfg) => Number(readJson(pidFile(cfg), {})?.pid || 0)

/** Stop the proxy (shared by stop / uninstall) */
export async function stopDivert(cfg) {
  const pid = readPid(cfg)
  if (!alive(pid)) { rmSync(pidFile(cfg), { force: true }); return false }
  try { process.kill(pid) } catch {}
  for (let i = 0; i < 30 && alive(pid); i++) await new Promise((r) => setTimeout(r, 100))
  rmSync(pidFile(cfg), { force: true })
  return true
}

function alive(pid) {
  if (!pid) return false
  try { process.kill(pid, 0); return true } catch { return false }
}

export async function run(cfg, { flags, opts, rest }) {
  const sub = rest[0] || 'status'

  if (sub === 'run') {
    startDivert(cfg, { mode: opts.mode || cfg.divert.mode, port: Number(opts.port || cfg.divert.port) })
    return new Promise(() => {}) // stays resident
  }

  if (sub === 'start') {
    const port = Number(opts.port || cfg.divert.port)
    if (listening(port).listening) {
      // already running: but it might be the copy installed from **another directory** (dead once the temp extraction dir is deleted),
      // so do not just check whether someone is listening on the port; check whether it was started from this directory.
      const http = await probeHttp(`http://127.0.0.1:${port}/__agarmor_alive`)
      const pid = readPid(cfg)
      const portPid = (() => {
        if (!IS_MAC) return 0
        try {
          const out = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8', timeout: 10000 }).trim()
          return Number(out.split(/\s+/).filter(Boolean)[0]) || 0
        } catch { return 0 }
      })()
      const owner = (() => {
        const target = IS_MAC ? (portPid || pid) : pid
        if (!target) return ''
        try {
          return IS_MAC
            ? execFileSync('ps', ['-o', 'command=', '-p', String(target)], { encoding: 'utf8', timeout: 10000 })
            : execFileSync('wmic', ['process', 'where', 'ProcessId=' + pid, 'get', 'CommandLine', '/value'], { encoding: 'utf8', windowsHide: true })
        } catch { return '' }
      })()
      const mine = (IS_MAC ? Boolean(portPid || pid) : Boolean(pid)) && alive(IS_MAC ? (portPid || pid) : pid) && owner.includes(ROOT)
      if (http.ok && mine) { log.ok('divert already running :' + port + ' (no need to start again)'); return EXIT.OK }
      if (http.ok && !mine) {
        log.warn('the proxy on port ' + port + ' was started by another copy (likely an old extraction dir) -> switching to the one from this directory')
        // the pidfile belongs to each directory and cannot hold someone else's pid, so find the occupier by port
        try {
          if (IS_MAC) {
            const out = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8', timeout: 10000 })
            for (const line of out.split('\n')) {
              const p = Number(line.trim())
              if (p && p !== pid) { try { process.kill(p) } catch {} }
            }
          } else {
            const out = execFileSync('netstat', ['-ano'], { encoding: 'utf8', windowsHide: true })
            for (const line of out.split('\n')) {
              if (!line.includes(':' + port) || !/LISTENING/i.test(line)) continue
              const p = Number(line.trim().split(/\s+/).pop())
              if (p && p !== pid) { try { process.kill(p) } catch {} }
            }
          }
        } catch {}
        await stopDivert(cfg)
        await new Promise((r) => setTimeout(r, 900))
      }
      if (!http.ok) {
        log.warn('port ' + port + ' is occupied, but not by our proxy (liveness probe failed)')
        return EXIT.SKIP
      }
    }
    const args = [join(ROOT, 'bin', 'agarmor.mjs'), 'divert', 'run', '--port=' + port]
    if (opts.mode) args.push('--mode=' + opts.mode)
    const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore', cwd: ROOT })
    child.unref()
    atomicWrite(pidFile(cfg), JSON.stringify({ pid: child.pid, at: Date.now(), port }))
    await new Promise((r) => setTimeout(r, 700))
    const ok = (await probeHttp(`http://127.0.0.1:${port}/__agarmor_alive`)).ok
    log[ok ? 'ok' : 'error']('divert ' + (ok ? 'started :' + port : 'liveness probe failed after start'))
    return ok ? EXIT.OK : EXIT.ACTION
  }

  if (sub === 'stop') {
    await stopDivert(cfg)
    log.ok('divert stopped')
    return EXIT.OK
  }

  if (sub === 'status') {
    const port = cfg.divert.port
    const l = listening(port)
    const pid = readPid(cfg)
    const http = l.listening ? await probeHttp(`http://127.0.0.1:${port}/__agarmor_alive`) : { ok: false }
    if (flags.json) { console.log(JSON.stringify({ port, listening: l.listening, pid, http }, null, 2)); return l.listening ? EXIT.OK : EXIT.ACTION }
    log.raw(`divert ${l.listening ? 'LISTENING :' + port : 'down'}  pid=${pid || '-'}  alive=${http.ok}`)
    if (!l.listening) log.raw('start: agarmor divert start')
    return l.listening ? EXIT.OK : EXIT.ACTION
  }

  log.error('divert <start|stop|status|run>')
  return EXIT.FATAL
}
