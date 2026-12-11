// Constant rewrite: point the endpoint constants inside the asar to localhost (review S3)
//
// Why not an equal-length string patch: the asar is not a PE, whole-file replacement is fine and length does not matter;
// equal-length space padding would produce a URL with trailing spaces.
// Location relies only on content signatures (LS_CLOUD_CODE_ENDPOINT and --cloud_code_endpoint in the same file),
// never hardcoding volatile paths like dist/languageServer.js. Zero candidates or more than maxCandidates means blocked.
import { openAsar, readEntry, findByContent } from './read.mjs'

export const LOCAL_HINT = '127.0.0.1:'

export function locateDefaultsModule(asar, spec = {}) {
  const needles = spec.mustContain || ['LS_CLOUD_CODE_ENDPOINT', '--cloud_code_endpoint']
  const maxCandidates = spec.maxCandidates ?? 2
  const hits = findByContent(asar, needles, { maxCandidates })
  if (hits.length === 0) return { ok: false, why: 'defaults-module-missing', hits }
  if (hits.length > maxCandidates) return { ok: false, why: 'defaults-module-ambiguous', hits }
  return { ok: true, path: hits[0], hits }
}

/** Extract single-quoted constants of the form 'https://...' */
export function constantsOf(text) {
  return [...text.matchAll(/'https?:\/\/[^'\s]+'/g)].map((m) => m[0])
}

/**
 * Build the rewritten overrides.
 * Already pointing to localhost -> changed=false (idempotent).
 */
export function rewriteEndpoints(asar, { modulePath, base }) {
  const before = readEntry(asar, modulePath)
  if (!before) return { ok: false, why: 'module-unreadable' }
  const text = before.toString('utf8')

  const consts = constantsOf(text)
  if (consts.length === 0) return { ok: false, why: 'constants-missing' }
  if (consts.length > 2) return { ok: false, why: 'constants-unexpected:' + consts.length }

  if (consts.every((c) => c.includes(LOCAL_HINT))) {
    return { ok: true, changed: false, path: modulePath, consts }
  }

  let next = text
  for (const c of consts) next = next.split(c).join(`'${base}'`)
  if (next === text) return { ok: false, why: 'no-change' }

  return {
    ok: true, changed: true, path: modulePath, consts, before: consts,
    after: [...next.matchAll(/'https?:\/\/[^'\s]+'/g)].map((m) => m[0]),
    override: Buffer.from(next, 'utf8'),
  }
}

export function openAndRewrite(asarPath, spec, base) {
  const asar = openAsar(asarPath)
  const loc = locateDefaultsModule(asar, spec)
  if (!loc.ok) return { ok: false, why: loc.why, hits: loc.hits, asar }
  const rw = rewriteEndpoints(asar, { modulePath: loc.path, base })
  return { ok: rw.ok, why: rw.why, asar, ...rw }
}
