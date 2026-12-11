// Reanchor · accept: write back to the profile (old anchors go into the knownGone record slot, new ones go into the tables and into mustVanish)
import { existsSync } from 'node:fs'
import { copyAtomic, writeJson } from '../../util/fs.mjs'

export function applyAccepted(profile, accepted) {
  const next = JSON.parse(JSON.stringify(profile))
  next.sentencePatches ||= []
  next.fixedPatches ||= []
  next.linePatches ||= []
  next.verify ||= { mustVanish: [], knownGone: [] }
  next.verify.mustVanish ||= []
  next.verify.knownGone ||= []

  const skipped = []
  for (const c of accepted) {
    // Each of the three kinds goes to its own home: fixed goes to fixedPatches (pass B), only line goes to linePatches, the rest are sentence-level
    const target = c.kind === 'line' ? next.linePatches
      : c.kind === 'fixed' ? (next.fixedPatches ||= [])
        : next.sentencePatches
    if (target.some((p) => p.probe === c.probe)) { skipped.push({ id: c.id, why: 'duplicate' }); continue }
    target.push({ probe: c.probe, repl: c.repl })
    next.verify.mustVanish.push(c.probe)
  }

  // Old anchors that were reanchored: remove them from knownGone (they have an owner again)
  const acceptedOld = new Set(accepted.map((c) => c.oldProbe))
  next.verify.knownGone = next.verify.knownGone.filter((g) => !acceptedOld.has(typeof g === 'string' ? g : g.probe))
  next.origin = { ...(next.origin || {}), reanchored: true, at: new Date().toISOString() }
  return { profile: next, skipped }
}

export function saveProfile(path, profile) {
  if (existsSync(path)) copyAtomic(path, path + '.bak')
  writeJson(path, profile)
  return path
}
