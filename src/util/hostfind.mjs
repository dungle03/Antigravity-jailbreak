// Host root probing: four-level fallback; hardcoded paths are only the last ring
//
// Order (earlier is more trustworthy; all must pass the "looks like an Antigravity install dir" structural check):
//  1) --app / AGARMOR_APP explicit
//  2) the running Antigravity process, walking up from the exe path
//  3) common install paths (O(1), no disk scan)
//  4) InstallLocation / DisplayIcon from uninstall registry entries
// When nothing is found return null so the caller reports "probe failed" — never guess a nonexistent dir and keep running.
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { IS_MAC, IS_WIN, HOME } from './platform.mjs'

const looksLikeRoot = (dir) => {
  if (!dir || !existsSync(dir)) return false
  return existsSync(join(dir, 'resources', 'app.asar')) || existsSync(join(dir, 'Resources', 'app.asar'))
    || existsSync(join(dir, 'resources', 'app-update.yml')) || existsSync(join(dir, 'Resources', 'app-update.yml'))
}

function fromRunningProcess() {
  if (IS_MAC) {
    try {
      const pid = execFileSync('pgrep', ['-x', 'Antigravity'], { encoding: 'utf8', timeout: 15000 }).trim().split(/\s+/)[0]
      if (!pid) return null
      const exe = execFileSync('ps', ['-o', 'comm=', '-p', pid], { encoding: 'utf8', timeout: 15000 }).trim()
      if (!exe) return null
      let dir = join(exe, '..')
      for (let i = 0; i < 4; i++) {
        if (looksLikeRoot(dir)) return dir
        dir = join(dir, '..')
      }
      return null
    } catch { return null }
  }
  if (!IS_WIN) return null
  try {
    const ps = [
      "$ErrorActionPreference='SilentlyContinue'",
      "Get-Process -Name Antigravity | Where-Object { $_.Path } | Select-Object -First 1 -ExpandProperty Path",
    ].join('; ')
    const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', timeout: 15000 }).trim()
    if (!out) return null
    let dir = join(out, '..')
    for (let i = 0; i < 4; i++) {
      if (looksLikeRoot(dir)) return dir
      dir = join(dir, '..')
    }
  } catch { /* no process or no permission */ }
  return null
}

function fromCommonPaths() {
  if (IS_MAC) {
    for (const r of ['/Applications/Antigravity.app/Contents', join(HOME, 'Applications', 'Antigravity.app', 'Contents')]) {
      if (looksLikeRoot(r)) return r
    }
    return null
  }
  const bases = [process.env.LOCALAPPDATA, process.env.PROGRAMFILES, process.env['ProgramFiles(x86)']].filter(Boolean)
  const rels = ['Programs\\antigravity', 'Programs\\Antigravity', 'Antigravity', 'Google\\Antigravity']
  for (const b of bases) for (const r of rels) if (looksLikeRoot(join(b, r))) return join(b, r)
  return null
}

function fromRegistry() {
  if (!IS_WIN) return null
  const roots = [
    'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
    'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
    'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  ]
  for (const rk of roots) {
    try {
      const ps = [
        "$ErrorActionPreference='SilentlyContinue'",
        `Get-ItemProperty '${rk}' | Where-Object { $_.DisplayName -like '*Antigravity*' } | ForEach-Object { $_.InstallLocation; $_.DisplayIcon }`,
      ].join('; ')
      const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', timeout: 20000 })
      for (const line of out.split(/\r?\n/)) {
        let c = line.trim().replace(/^"(.*)"$/, '$1').split(',')[0]
        if (!c) continue
        if (existsSync(c)) {
          // DisplayIcon gives a file, InstallLocation gives a dir
          const dir = c.endsWith('.exe') ? join(c, '..') : c
          if (looksLikeRoot(dir)) return dir
        }
      }
    } catch { /* this root has none */ }
  }
  return null
}

export function findHostRoot({ explicit = '' } = {}) {
  const tries = [
    ['explicit', () => (looksLikeRoot(explicit) ? explicit : null)],
    ['env', () => (looksLikeRoot(process.env.AGARMOR_APP || '') ? process.env.AGARMOR_APP : null)],
    ['process', fromRunningProcess],
    ['common', fromCommonPaths],
    ['registry', fromRegistry],
  ]
  for (const [how, fn] of tries) {
    try {
      const dir = fn()
      if (dir) return { root: dir, how }
    } catch { /* next level */ }
  }
  return { root: null, how: 'none' }
}

/** An explicit failure message; don't make people guess */
export function describeMissing() {
  return 'Antigravity install dir probe failed: launch the app once, or specify it with --app=<dir> / AGARMOR_APP'
}

export function looksLikeHost(dir) {
  return looksLikeRoot(dir)
}

export function listUsableRoots() {
  if (IS_MAC) {
    const out = []
    for (const b of ['/Applications', join(HOME, 'Applications')]) {
      try { for (const n of readdirSync(b)) if (/antigravity\.app$/i.test(n)) out.push(join(b, n, 'Contents')) } catch {}
    }
    return out.filter(looksLikeRoot)
  }
  const out = []
  for (const b of [process.env.LOCALAPPDATA, process.env.PROGRAMFILES].filter(Boolean)) {
    try { for (const n of readdirSync(b)) if (/antigravity/i.test(n)) out.push(join(b, n)) } catch {}
  }
  return out.filter(looksLikeRoot)
}
