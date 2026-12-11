// Updater freeze: point app-update.yml at 127.0.0.1:1 so auto-update can't install, and the armor isn't wiped by a version upgrade
//
// Three hard-won lessons from the reference package, all kept:
//  1) PRISTINE is created only once — on a second freeze the yml is already frozen; backing it up again would treat the frozen state as factory, and unfreeze would never unlock
//  2) Remove read-only before writing (the lock our own previous freeze added)
//  3) Read back and verify after writing, so a fake freeze is reported immediately
import { cpSync, existsSync, rmSync, unlinkSync, chmodSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { atomicWrite, copyAtomic, readText } from '../util/fs.mjs'
import { log } from '../util/log.mjs'
import { IS_MAC, IS_WIN, HOME } from '../util/platform.mjs'

export const FROZEN_URL = 'http://127.0.0.1:1/manifest/'
const FROZEN_RE = /^url:\s*http:\/\/127\.0\.0\.1/m
const UPDATE_DOMAIN = 'antigravity-hub-auto-updater-974169037036.us-central1.run.app'
const HOSTS_MARK = '# AG-ARMOR freeze'

/** app-update.yml: on Windows under resources/, on macOS under Resources/; probe both casings */
export const ymlPath = (cfg) => {
  const cands = IS_MAC
    ? [join(cfg.hostRoot || '', 'Resources', 'app-update.yml'), join(cfg.hostRoot || '', 'resources', 'app-update.yml')]
    : [join(cfg.hostRoot || '', 'resources', 'app-update.yml')]
  return cands.find((p) => existsSync(p)) || cands[0]
}
const pristinePath = (cfg) => join(cfg.stateDir, 'update-freeze-PRISTINE', 'app-update.yml.orig')
const pendingDir = (cfg) => IS_MAC
  ? join(HOME, 'Library', 'Caches', 'com.google.antigravity.ShipIt', 'pending')
  : join(process.env.LOCALAPPDATA || '', 'antigravity-updater', 'pending')
const hostsPath = () => IS_MAC ? '/etc/hosts' : join(process.env.WINDIR || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts')

export function status(cfg) {
  const p = ymlPath(cfg)
  if (!existsSync(p)) return { layer: 'update', pending: 0, frozen: null, notes: ['yml-missing'] }
  const t = readText(p)
  const frozen = FROZEN_RE.test(t)
  const hasPristine = existsSync(pristinePath(cfg))
  const want = cfg.freeze?.enabled !== false
  const notes = []
  if (frozen) notes.push('frozen')
  if (!frozen && want) notes.push('should-freeze')
  if (frozen && !hasPristine) notes.push('missing-pristine')
  return { layer: 'update', pending: FROZEN_RE.test(t) === Boolean(want) ? (hasPristine || !want ? 0 : 1) : 1, frozen, hasPristine, notes }
}

function setReadonly(p, ro) {
  if (IS_MAC) {
    try { chmodSync(p, ro ? 0o444 : 0o644); return true } catch { return false }
  }
  try {
    const fs = require_fs()
    // Windows: toggle the attribute instead (node has no chmod read-only semantics, so attrib is the only option)
    fs.execFileSync('attrib', [ro ? '+R' : '-R', p], { stdio: 'ignore' })
    return true
  } catch { return false }
}

function require_fs() {
  return { execFileSync: execFileSyncRef }
}
import { execFileSync as execFileSyncRef } from 'node:child_process'

export function freeze(cfg, { apply = false, withHosts = false, withAcl = false } = {}) {
  const p = ymlPath(cfg)
  if (!existsSync(p)) { log.error('update: app-update.yml does not exist'); return { ok: false, reason: 'yml-missing' } }

  setReadonly(p, false)
  const orig = readText(p)
  const alreadyFrozen = FROZEN_RE.test(orig)

  // PRISTINE: only created in the "unfrozen" state when no snapshot exists yet; once created it is never overwritten
  const pr = pristinePath(cfg)
  if (!existsSync(pr)) {
    if (alreadyFrozen) log.warn('update: yml is already frozen, factory original cannot be determined, skipping PRISTINE creation')
    else { log.info('update: creating factory snapshot ' + pr); if (apply) copyAtomic(p, pr) }
  } else log.info('update: factory snapshot already exists (unfreeze source of truth unchanged)')

  const next = orig.replace(/^url:.*$/m, 'url: ' + FROZEN_URL)
  const finalText = next === orig && !/^url:/m.test(orig) ? orig.trimEnd() + '\nurl: ' + FROZEN_URL + '\n' : next
  log.info('update: freeze target url=' + FROZEN_URL)
  if (!apply) return { ok: true, planned: true }

  atomicWrite(p, finalText)
  const back = readText(p)
  if (!FROZEN_RE.test(back)) { log.error('update: readback verification failed (may be locked/restored)'); return { ok: false, reason: 'readback-failed' } }
  log.ok('update: readback verification passed')
  setReadonly(p, true)

  // Move the pending installer away to prevent the next silent install
  const pend = pendingDir(cfg)
  if (existsSync(pend)) {
    const dst = join(cfg.stateDir, 'update-freeze-pending', String(Date.now()))
    try { copyAtomicDir(pend, dst); rmSync(pend, { recursive: true, force: true }); log.ok('update: pending moved away -> ' + dst) } catch (e) { log.warn('update: failed to move pending away ' + e.message) }
  }

  if (withHosts) blockUpdateHost({ apply })
  if (withAcl) denyWrite(p, { apply })
  return { ok: true, frozen: true }
}

/** Optional hardening: point the update domain at 127.0.0.1 in hosts (needs admin; non-admin gets a hint only) */
export function blockUpdateHost({ apply = false } = {}) {
  const hosts = hostsPath()
  if (!existsSync(hosts)) { log.warn('update: hosts does not exist, skipping'); return { ok: false, reason: 'no-hosts' } }
  const cur = readText(hosts)
  if (cur.includes(UPDATE_DOMAIN)) { log.info('update: hosts already blocked (idempotent)'); return { ok: true, already: true } }
  if (!apply) { log.info('update: will write hosts -> 127.0.0.1 ' + UPDATE_DOMAIN); return { ok: true, planned: true } }
  try {
    atomicWrite(hosts, cur.trimEnd() + '\n127.0.0.1 ' + UPDATE_DOMAIN + ' ' + HOSTS_MARK + '\n')
    log.ok('update: hosts now blocks the update domain')
    return { ok: true, changed: true }
  } catch (e) {
    log.warn('update: hosts write failed (likely not admin) ' + e.message)
    return { ok: false, reason: 'hosts-denied' }
  }
}

/** On unfreeze, remove the hosts line we added (only lines carrying the marker) */
export function unblockUpdateHost({ apply = false } = {}) {
  const hosts = hostsPath()
  if (!existsSync(hosts)) return { ok: false, reason: 'no-hosts' }
  const cur = readText(hosts)
  if (!cur.includes(HOSTS_MARK)) return { ok: true, already: true }
  if (!apply) { log.info('update: will remove the hosts block line'); return { ok: true, planned: true } }
  try {
    const next = cur.split(/\r?\n/).filter((l) => !l.includes(HOSTS_MARK)).join('\n').trimEnd() + '\n'
    atomicWrite(hosts, next)
    log.ok('update: hosts block line removed')
    return { ok: true, changed: true }
  } catch (e) { log.warn('update: hosts removal failed ' + e.message); return { ok: false, reason: 'hosts-denied' } }
}

/** Optional hardening: ACL deny-write (needs admin), removed on unfreeze
 *
 * Only deny the two rights "write data / append", **never deny all of (W)**: W includes Synchronize,
 * and once denied, Node opening the file with readFileSync fails with EPERM (PowerShell can still read it, which makes it easy to think everything is fine). */
function denyWrite(file, { apply = false } = {}) {
  if (!IS_WIN) return // icacls is Windows ACL semantics; macOS doesn't get this hardening
  const user = process.env.USERNAME || ''
  if (!apply) { log.info('update: will add ACL deny-write ' + file); return }
  try {
    execFileSync('icacls', [file, '/deny', user + ':(WD)'], { stdio: 'ignore' })
    execFileSync('icacls', [file, '/deny', user + ':(AD)'], { stdio: 'ignore' })
    log.ok('update: ACL deny-write added (' + user + ', write/append only)')
  } catch (e) { log.warn('update: ACL deny-write failed (likely not admin) ' + e.message) }
}

function allowWrite(file) {
  if (!IS_WIN) return
  const user = process.env.USERNAME || ''
  try { execFileSync('icacls', [file, '/remove:d', user], { stdio: 'ignore' }); log.ok('update: ACL deny-write removed') } catch { /* wasn't there anyway */ }
}

export function unfreeze(cfg, { apply = false } = {}) {
  const p = ymlPath(cfg)
  const pr = pristinePath(cfg)
  if (!existsSync(pr)) return { ok: false, reason: 'no-pristine' }
  log.info('update: unfreeze -> restore factory original')
  if (!apply) return { ok: true, planned: true }
  setReadonly(p, false)
  allowWrite(p)
  unblockUpdateHost({ apply })
  copyAtomic(pr, p)
  const back = readText(p)
  if (FROZEN_RE.test(back)) { log.error('update: still frozen after restore (pristine may be stale)'); return { ok: false, reason: 'still-frozen' } }
  log.ok('update: unfrozen')
  return { ok: true, frozen: false }
}

function copyAtomicDir(src, dst) {
  cpSync(src, dst, { recursive: true })
}

export function clearPristine(cfg) {
  try { unlinkSync(pristinePath(cfg)) } catch {}
}
