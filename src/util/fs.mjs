// File tools: expand ~, hashing, atomic writes, JSON, dirs
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync, copyFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

export const expand = (p) => String(p || '').replace(/^~(?=$|[\\/])/, homedir())
export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
export const sha256File = (p) => sha256(readFileSync(p))
export const sha16 = (buf) => sha256(buf).slice(0, 16)

export function ensureDir(p) { mkdirSync(p, { recursive: true }); return p }

/** Atomic write: temp file + rename (same dir, avoiding cross-volume) */
export function atomicWrite(p, data) {
  ensureDir(dirname(p))
  const tmp = join(dirname(p), `.${process.pid}.${Date.now()}.tmp`)
  writeFileSync(tmp, data)
  try { renameSync(tmp, p) } catch (e) { try { rmSync(tmp, { force: true }) } catch {} ; throw e }
  return p
}

export function readText(p) { return readFileSync(p, 'utf8') }
/** On Windows, PS5.1 Set-Content adds a BOM; always strip BOM from JSON/text first */
export const stripBom = (t) => String(t).replace(/^\uFEFF/, '')
export function readJson(p, fallback = null) {
  try { return JSON.parse(stripBom(readFileSync(p, 'utf8'))) } catch { return fallback }
}
export function writeJson(p, obj) { return atomicWrite(p, JSON.stringify(obj, null, 2) + '\n') }

export function copyAtomic(src, dst) {
  ensureDir(dirname(dst))
  const tmp = join(dirname(dst), `.${process.pid}.${Date.now()}.tmp`)
  copyFileSync(src, tmp)
  renameSync(tmp, dst)
  return dst
}

export const exists = (p) => existsSync(p)
export const abs = (root, rel) => resolve(root, rel)

/** Quote for commands when the path has spaces (hook commands can't be quoted, so display only) */
export const q = (p) => (/\s/.test(p) ? `"${p}"` : p)
