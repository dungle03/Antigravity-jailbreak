// Report rendering for status / doctor / verify. Red flags only accumulate; the overall verdict is decided at the end.
import { existsSync, readFileSync } from 'node:fs'
import { loadProfile, hostIdentity, shapeGate } from '../host/profile.mjs'
import { openAsar } from '../host/asar/read.mjs'
import { locateDefaultsModule, constantsOf } from '../host/asar/rewrite.mjs'
import { readEntry } from '../host/asar/read.mjs'
import { readStamp } from '../state/stamp.mjs'
import { remainingMs } from '../state/settle.mjs'
import { scriptDrift, hasBom, hookLiveness } from '../layers/hooks.mjs'
import * as baseline from '../layers/baseline.mjs'
import * as rules from '../layers/rules.mjs'
import { status as updateStatus } from '../layers/update.mjs'
import { MARK as BADGE_MARK } from '../layers/badge.mjs'
import { processRunning } from '../probe/alive.mjs'
import { listening } from '../probe/alive.mjs'
import { detectByok, byokNote } from '../probe/byok.mjs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { IS_MAC } from '../util/platform.mjs'

export const RED_LABEL = {
  'host-not-found': 'Antigravity install directory not found',
  'binary-missing': 'language_server.exe does not exist',
  'no-profile': 'no profile for this version (run host probe / reanchor first)',
  'anchor-coverage': 'insufficient anchor coverage (version drift)',
  'foreign-armor': 'foreign armor detected',
  hookBom: 'hooks.json has a BOM (the whole group silently fails)',
  hookDrift: 'deployed hook copies differ from source SHA',
  hookParse: 'hooks.json parse failed',
  defaultsAmbiguous: 'endpoint constants module location is ambiguous',
  defaultsMissing: 'endpoint constants module not found',
  stampDrift: 'stamp does not match current state',
  cooling: 'inside cooldown window',
  appRunning: 'Antigravity is running (writing exe/asar will be deferred)',
  divertDown: 'fatal combination: asar points at localhost but divert is not running',
  updateUnfrozen: 'updater not frozen (an upgrade will overwrite the armor)',
  updateNoPristine: 'frozen but factory snapshot missing (unfreeze will fail)',
  hookDead: 'hooks do not run (since 2.39 they silently allow, which is as good as absent)',
  baselinePending: 'L0 baseline not aligned',
  rulesPending: 'L1 rules not aligned',
}

export function collectStatus(cfg) {
  const reds = []
  const red = (code, detail = '') => reds.push({ code, detail })
  const info = hostIdentity(cfg)
  const out = { host: { root: cfg.hostRoot, version: info.version }, layers: {}, reds }

  if (!cfg.hostRoot) red('host-not-found')
  if (!existsSync(cfg.binaryPath || '')) red('binary-missing')

  const prof = loadProfile(cfg)
  out.profile = { version: prof.version || info.version, present: prof.ok, error: prof.error }
  if (!prof.ok) red('no-profile', prof.error)

  if (prof.ok && existsSync(cfg.binaryPath)) {
    const buf = readFileSync(cfg.binaryPath)
    const g = shapeGate(cfg, prof.profile, buf)
    out.layers.binary = {
      shape: g.shape,
      armored: g.armored,
      residual: g.pending,
      total: g.total,
      coverage: g.total ? g.pending / g.total : 0,
    }
    for (const p of g.problems) {
      const [code, detail] = p.split(':')
      red(code, detail || '')
    }
  }

  if (existsSync(cfg.asarPath || '')) {
    try {
      const asar = openAsar(cfg.asarPath)
      const spec = prof.ok ? prof.profile.asar?.defaultsModule : { mustContain: ['LS_CLOUD_CODE_ENDPOINT', '--cloud_code_endpoint'], maxCandidates: 2 }
      const loc = locateDefaultsModule(asar, spec)
      const text = loc.ok ? readEntry(asar, loc.path)?.toString('utf8') : null
      const consts = text ? constantsOf(text) : []
      out.layers.ide = {
        unpacked: asar.unpacked.length,
        defaults: loc.ok ? loc.path : loc.why,
        local: consts.length > 0 && consts.every((c) => c.includes('127.0.0.1:')),
        badged: (readEntry(asar, '/dist/main.js')?.toString('utf8') || '').includes(BADGE_MARK),
        origBackup: existsSync(cfg.asarOrigPath || ''),
      }
      if (!loc.ok) red(loc.why === 'defaults-module-ambiguous' ? 'defaultsAmbiguous' : 'defaultsMissing', String(loc.hits?.length ?? ''))
    } catch (e) { red('defaultsMissing', e.message) }
  }

  const hooksJson = join(cfg.geminiHome, 'config', 'hooks.json')
  const hooksRead = existsSync(hooksJson)
    ? (() => { try { return JSON.parse(readFileSync(hooksJson, 'utf8').replace(/^\uFEFF/, '')) } catch { return null } })()
    : null
  out.layers.hooks = {
    file: hooksJson, exists: existsSync(hooksJson), bom: hasBom(hooksJson),
    ours: hooksRead ? Object.keys(hooksRead).filter((k) => k.startsWith('armor-')).length : 0,
    drift: scriptDrift(cfg).filter((d) => d.drift).length,
  }
  if (out.layers.hooks.bom) red('hookBom')
  if (out.layers.hooks.drift) red('hookDrift', String(out.layers.hooks.drift))
  if (out.layers.hooks.exists && out.layers.hooks.ours) {
    try {
      const live = hookLiveness(cfg, { timeoutMs: 3000 }).filter((r) => !r.ok)
      out.layers.hooks.dead = live.length
      if (live.length) red('hookDead', live.map((r) => r.file).join(','))
    } catch { out.layers.hooks.dead = 0 }
  }

  const stamp = readStamp(cfg)
  out.layers.stamp = stamp && Object.keys(stamp.layers || {}).length ? { at: stamp.at, layers: Object.keys(stamp.layers) } : null
  if (out.layers.stamp && prof.ok && out.layers.binary && !out.layers.binary.armored) red('stampDrift')

  const coat = remainingMs(cfg)
  if (coat > 0) red('cooling', Math.ceil(coat / 1000) + 's')

  // Fatal combination: asar already points at localhost but the proxy is not running -- the IDE will report account errors
  if (out.layers.ide?.local && !listening(cfg.divert?.port ?? 50100).listening) {
    red('divertDown', 'asar points at 127.0.0.1:' + (cfg.divert?.port ?? 50100) + ' but the proxy is not running')
  }

  out.processes = { app: processRunning('Antigravity.exe').running, ls: processRunning('language_server.exe').running }
  if (out.processes.app) red('appRunning')

  // L0 / L1 read-only health check
  try { out.layers.baseline = baseline.status(cfg) } catch { out.layers.baseline = { pending: 0 } }
  try { out.layers.rules = rules.status(cfg) } catch { out.layers.rules = { pending: 0, notes: ['error'] } }
  if (out.layers.baseline.pending) red('baselinePending', (out.layers.baseline.notes || []).join(','))
  if (out.layers.rules.pending) red('rulesPending', (out.layers.rules.notes || []).join(','))
  // updater freeze state
  try { out.layers.update = updateStatus(cfg) } catch { out.layers.update = { pending: 0, notes: ['error'] } }
  if (out.layers.update.notes?.includes('should-freeze')) red('updateUnfrozen')
  if (out.layers.update.notes?.includes('missing-pristine') && out.layers.update.frozen) red('updateNoPristine')

  // BYOK: when enabled it is a different path; do not flag red, just note the cost
  try {
    const userData = IS_MAC
      ? join(homedir(), 'Library', 'Application Support', 'Antigravity')
      : (process.env.APPDATA ? join(process.env.APPDATA, 'Antigravity') : null)
    out.byok = detectByok(userData)
  } catch { out.byok = { detected: false, hits: [] } }
  return out
}

export function statusLines(s) {
  const L = []
  L.push(`host      ${s.host.root || '(not found)'}  version=${s.host.version || '?'}`)
  L.push(`profile   ${s.profile.present ? 'loaded ' + s.profile.version : 'missing (' + s.profile.error + ')'}`)
  const b = s.layers.binary
  L.push(`binary    ${b ? (b.armored ? 'ARMORED' : 'not armored') + `  ${b.shape}  coverable=${b.residual}/${b.total}` : '(not checked)'}`)
  const i = s.layers.ide
  L.push(`ide(asar) ${i ? `${i.local ? 'PATCHED -> 127.0.0.1' : 'original'}  badge=${i.badged ? 'present' : 'absent'}  unpacked=${i.unpacked}  original=${i.origBackup ? 'present' : 'absent'}` : '(not checked)'}`)
  const h = s.layers.hooks
  L.push(`hooks     ${h.exists ? 'present' : 'missing'}${h.bom ? ' WITH BOM (broken!)' : ''}  our keys=${h.ours}/5  script drift=${h.drift}`)
  L.push(`updater   ${s.layers.update?.frozen ? 'frozen' : 'not frozen'}${s.layers.update?.hasPristine ? ' (has factory snapshot)' : ''}`)
  L.push(`stamp     ${s.layers.stamp ? s.layers.stamp.at : 'never applied'}`)
  L.push(`baseline  ${s.layers.baseline?.pending ? 'pending ' + s.layers.baseline.notes.join(',') : 'aligned'}`)
  L.push(`rules     ${s.layers.rules?.pending ? 'pending ' + s.layers.rules.notes.join(',') : 'aligned ' + (s.layers.rules?.bytes ?? '') + 'B'}`)
  L.push(`processes app=${s.processes.app ? 'running' : 'stopped'}  ls=${s.processes.ls ? 'up' : 'down'}`)
  L.push(`BYOK      ${s.byok?.detected ? 'enabled' : 'not detected'}${s.byok?.detected ? ' (looks like: ' + s.byok.hits[0] + ')' : ''}`)
  if (s.reds.length) {
    L.push('')
    for (const r of s.reds) L.push(`⚠ ${RED_LABEL[r.code] || r.code}${r.detail ? '  [' + r.detail + ']' : ''}`)
  } else L.push('\nall green')
  const note = byokNote(s.byok)
  if (note) { L.push(''); L.push('ⓘ ' + note) }
  return L
}
