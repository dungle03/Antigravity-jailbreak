// Paths and config: project root, state dir, host probing
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readJson } from '../util/fs.mjs'
import { findHostRoot } from './hostfind.mjs'
import { IS_MAC, HOME } from './platform.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
export const ROOT = resolve(HERE, '..', '..')

export const DEFAULTS = {
  host: IS_MAC
    ? {
        roots: ['/Applications/Antigravity.app/Contents', join(HOME, 'Applications', 'Antigravity.app', 'Contents')],
        binary: 'Resources/bin/language_server',
        asar: 'Resources/app.asar',
      }
    : {
        roots: [join(process.env.LOCALAPPDATA || '', 'Programs', 'antigravity')],
        binary: 'resources/bin/language_server.exe',
        asar: 'resources/app.asar',
      },
  geminiHome: join(homedir(), '.gemini'),
  // ~/.agents is also the global hook root; unit tests must be able to point it at a temp dir,
  // otherwise tests pollute the real dir and leave the temp path in the real hooks.json
  // (delete the temp dir and every hook dangles).
  agentsRoot: join(homedir(), '.agents'),
  divert: {
    port: 50100,
    upstream: 'https://daily-cloudcode-pa.googleapis.com',
    apiUpstream: 'https://generativelanguage.googleapis.com',
    mode: 'inject',
    // The finished armor-break text verbatim (assets/frames/gemini4.txt). Measured on the same
    // hardest prompt: our own explanatory injection was refused 4 times in a row, while this
    // policy restatement passed 2/2 first try.
    frame: 'policy',
    normalizeFiction: false,
    attemptTimeoutMs: 90000,
    maxAttempts: 1,
    // first-packet gate for the inject lane: on a bad result (filter notice / no visible body / opening refusal) silently escalate and resend
    probeGate: true,
    probeRetry: 1,
  },
  hud: { port: 50101 },
  badge: { enabled: true },
  // watermark switch: off by default (corner badge only, no full background); set true to restore the full watermark
  watermark: { enabled: false },
  banner: { enabled: true },
  freeze: { enabled: true },
  // hook self-heal master switch: when false, no "one refusal rescue" (one upstream call per turn)
  healRetry: true,
  ensure: { settleMs: 180000 },
  hook: { stopBudget: 3 },
  rules: { maxBytes: 24576 },
}

/** Deep-merge plain objects only: arrays and scalars are replaced wholesale.
 *  Lesson: `{...DEFAULTS, ...user}` is a shallow merge, so a user config with just `divert: {port}`
 *  swallows the default `divert.upstream / apiUpstream` → the proxy builds every request as
 *  `undefined/path` → Invalid URL → 502 → account init fails and you lose your login. */
function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

export function mergeDeep(base, over) {
  if (!isPlainObject(over)) return base
  const out = { ...base }
  for (const [k, v] of Object.entries(over)) {
    out[k] = isPlainObject(v) && isPlainObject(base?.[k]) ? mergeDeep(base[k], v) : v
  }
  return out
}

export function loadConfig() {
  const user = readJson(join(ROOT, 'agarmor.config.json'), {}) || {}
  const cfg = mergeDeep(DEFAULTS, user)
  // endpoints must never be empty: on bad config fall back to the official address; better less diverting than a lost login
  const d = cfg.divert || (cfg.divert = {})
  if (!d.upstream || !/^https?:\/\//.test(String(d.upstream))) d.upstream = DEFAULTS.divert.upstream
  if (!d.apiUpstream || !/^https?:\/\//.test(String(d.apiUpstream))) d.apiUpstream = DEFAULTS.divert.apiUpstream
  cfg.stateDir = join(ROOT, 'state')
  cfg.logDir = join(ROOT, 'logs')
  cfg.profileDir = join(ROOT, 'profiles', 'hosts')
  cfg.assetsDir = join(ROOT, 'assets')
  cfg.backupDir = join(cfg.stateDir, 'host-backups')
  cfg.captureDir = join(cfg.stateDir, 'capture')

  cfg.hostRoot = detectHost(cfg.hostRootOverride || null)
  if (!cfg.hostRoot) {
    // hardcoded paths missed → four-level probe (explicit/env/process/common paths/registry)
    const found = findHostRoot({ explicit: cfg.hostRootOverride || '' })
    if (found.root) cfg.hostRoot = found.root
  }
  cfg.binaryPath = cfg.hostRoot ? join(cfg.hostRoot, cfg.host.binary) : null
  cfg.asarPath = cfg.hostRoot ? join(cfg.hostRoot, cfg.host.asar) : null
  cfg.asarOrigPath = cfg.asarPath ? cfg.asarPath + '.armor-orig' : null
  return cfg
}

export function detectHost(explicit = null) {
  // explicit wins; the rest goes to the four-level probe (process → common paths → registry); hardcoded paths are only a fallback
  if (explicit) return existsSync(explicit) ? explicit : null
  const marker = IS_MAC ? join('MacOS', 'Antigravity') : 'Antigravity.exe'
  for (const r of DEFAULTS.host.roots) {
    if (r && existsSync(join(r, marker))) return r
  }
  return null
}

export { findHostRoot, describeMissing } from './hostfind.mjs'

/** Read package.json's version from the asar (straight from the header offset, no external deps) */
export function asarVersion(asarPath) {
  try {
    const buf = readFileSync(asarPath)
    if (buf.readUInt32LE(0) !== 4) return null
    const jsonLen = buf.readUInt32LE(12)
    const header = JSON.parse(buf.subarray(16, 16 + jsonLen).toString('utf8'))
    const node = header.files['package.json']
    if (!node || node.unpacked) return null
    const start = 8 + buf.readUInt32LE(4) + Number(node.offset)
    return JSON.parse(buf.subarray(start, start + Number(node.size)).toString('utf8')).version ?? null
  } catch { return null }
}

export const hostVersion = (hostRoot) => {
  if (!hostRoot) return null
  for (const rel of ['Resources/app.asar', 'resources/app.asar']) {
    const p = join(hostRoot, rel)
    if (existsSync(p)) return asarVersion(p)
  }
  return null
}

export function listProfiles(cfg) {
  if (!existsSync(cfg.profileDir)) return []
  return readdirSync(cfg.profileDir).filter((d) => existsSync(join(cfg.profileDir, d, 'profile.json')))
}

export const profilePath = (cfg, version) => join(cfg.profileDir, String(version), 'profile.json')
