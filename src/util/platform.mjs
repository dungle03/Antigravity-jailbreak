// Platform abstraction (macOS port): upstream only supports Windows; platform differences converge here.
// Windows behavior is unchanged; darwin branches only take effect when process.platform==='darwin'.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

export const IS_MAC = process.platform === 'darwin'
export const IS_WIN = process.platform === 'win32'
export const HOME = homedir()

/** 'Antigravity.exe' -> 'Antigravity' (macOS process names have no .exe suffix) */
export const shortName = (name) => String(name || '').replace(/\.exe$/i, '')

/** Derive the .app bundle path from a Contents dir (returned as-is when not mac or not a bundle) */
export function appBundleOf(hostRoot) {
  if (!hostRoot) return hostRoot
  return basename(hostRoot) === 'Contents' ? dirname(hostRoot) : hostRoot
}

/** Ad-hoc sign a single Mach-O file (on arm64 the kernel kills unsigned or invalidly-signed executables). */
export function adhocSignFile(file) {
  if (!IS_MAC || !file) return { ok: false, skipped: true }
  try {
    execFileSync('codesign', ['--force', '--sign', '-', file], { stdio: 'ignore', timeout: 120000 })
    return { ok: true }
  } catch (e) {
    return { ok: false, err: e.message }
  }
}

/**
 * After touching app.asar / language_server / app-update.yml the bundle's code signature is
 * entirely invalid, and the app won't start without re-signing — a step that doesn't exist on
 * Windows but is a hard prerequisite on macOS.
 * Only applies to real .app bundles; temp dirs in unit tests (hostRoot not Contents/Pods) are skipped.
 *
 * Mind the order: language_server is a separate Mach-O under Resources/bin, and `codesign --deep`
 * only seals it into CodeResources as a resource without giving it its own signature — the file
 * still carries Google's old signature while its contents changed, so AMFI SIGKILLs it when
 * Electron spawns it (Startup failed: Language server exited ... signal=SIGKILL).
 * So sign it ad-hoc first, then --deep sign the bundle to seal the new signature in.
 */
export function signAppBundle(cfg) {
  if (!IS_MAC || !cfg?.hostRoot) return { ok: false, skipped: true }
  const bundle = appBundleOf(cfg.hostRoot)
  if (!bundle.endsWith('.app')) return { ok: false, skipped: true }
  if (!existsSync(join(bundle, 'Contents', 'MacOS'))) return { ok: false, skipped: true }
  if (cfg.binaryPath && existsSync(cfg.binaryPath)) {
    const ls = adhocSignFile(cfg.binaryPath)
    if (!ls.ok) return { ok: false, bundle, err: 'language_server ad-hoc signing failed: ' + ls.err }
  }
  try {
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'ignore', timeout: 300000 })
    return { ok: true, bundle }
  } catch (e) {
    return { ok: false, bundle, err: e.message }
  }
}
