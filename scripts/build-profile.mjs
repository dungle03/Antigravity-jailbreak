// build-profile: measure the current host and generate a profile (host is read-only)
//
// Input: the latest carried table profiles/_carried/<version>.json (by default the highest version,
//        or specify --from=<version>; the table itself comes from the previous profile, never hand-edit a table to "fabricate" a profile)
// Output: profiles/hosts/<version>/profile.json
//
// Version-evolution discipline: a new version always starts from "the previous profile", never from an older table --
// anchors in an old table were already hand-edited by the previous version; starting from an old table throws away all hand edits.
//
// What it does: compute sha/size, count each anchor, keep the alive anchors, record the dead ones in verify.knownGone,
// record whether the block patch really fits on 2.36, and check that the asar defaults module can still be located.
// What it does not do: no reanchor (that is S4's reanchor), no writing to the host.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { loadConfig, profilePath, ROOT } from '../src/util/paths.mjs'
import { ensureDir, readJson, sha256, sha256File, writeJson } from '../src/util/fs.mjs'
import { countOccurrences, equalLength } from '../src/util/bytes.mjs'
import { blockFit } from '../src/host/anchors.mjs'
import { openAsar, findByContent, readEntry } from '../src/host/asar/read.mjs'
import { log } from '../src/util/log.mjs'
import { asarVersion, hostVersion } from '../src/util/paths.mjs'
import { constantsOf } from '../src/host/asar/rewrite.mjs'
import { getOriginal, originalKeyFor } from '../src/state/backups.mjs'

const cfg = loadConfig()
const carriedFile = pickCarried()

// --from=<version> selects the carried table; otherwise use the highest version under _carried
function pickCarried() {
  const dir = join(ROOT, 'profiles', '_carried')
  const arg = (process.argv.slice(2).find((a) => a.startsWith('--from=')) || '').split('=')[1]
  if (arg) return join(dir, arg + '.json')
  let best = null
  try {
    for (const n of readdirSync(dir)) {
      if (!n.endsWith('.json')) continue
      const v = n.slice(0, -5)
      if (!best || cmpVer(v, best) > 0) best = v
    }
  } catch { /* if the directory is missing, the error below will report it */ }
  return best ? join(dir, best + '.json') : join(dir, 'none.json')
}

function cmpVer(a, b) {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return d
  }
  return 0
}

if (!cfg.hostRoot) { log.error('host not found'); process.exit(2) }
if (!existsSync(carriedFile)) { log.error('carried table missing: ' + carriedFile); process.exit(2) }

const binary = readFileSync(cfg.binaryPath)

// When building a profile on an already-armored machine the probe is gone from live -- always build against the original
const liveMarker = (readJson(profilePath(cfg, hostVersion(cfg.hostRoot) || 'x'), {}) || {}).binary?.marker || '**[ARMOR v3]'
const origKey = originalKeyFor(cfg, cfg.binaryPath)
const orig = origKey ? getOriginal(cfg, origKey) : null
const armored = binary.includes(Buffer.from(liveMarker, 'utf8'))
const buf = armored && orig ? orig.buf : binary
if (armored) log.info(orig ? 'binary already armored -> building profile against the original' : 'binary already armored but original not found -> forcing profile against live (all anchors will be dead)')

const carried = readJson(carriedFile, null)
const carriedVersion = carriedFile.replace(/\\/g, '/').split('/').pop().replace(/\.json$/, '')
const version = hostVersion(cfg.hostRoot)
if (!version) { log.error('cannot read host version'); process.exit(2) }

const alive = []
const gone = []
const classify = (kind, list) => {
  const keep = []
  for (const p of list || []) {
    const n = countOccurrences(buf, p.probe)
    if (n > 0) { keep.push(p); alive.push({ kind, probe: p.probe.slice(0, 60) }) }
    else { gone.push({ kind, probe: p.probe, repl: p.repl }) }
  }
  return keep
}

const sentencePatches = classify('sentence', carried.sentencePatches)
const fixedPatches = classify('fixed', carried.fixedPatches)
const linePatches = classify('line', carried.linePatches)

// Cross-line anchors (sentence level flattens newlines): flag them and hand them to reanchor
const crossLine = sentencePatches.filter((p) => p.probe.includes('\n')).map((p) => p.probe.slice(0, 60))

const bf = carried.blockReplacement
  ? blockFit(buf, carried.blockReplacement)
  : { ok: false, why: 'none' }

// asar: locate the defaults module + record the original constant values
const asar = openAsar(cfg.asarPath)
const spec = carried.asar?.defaultsModule || { mustContain: ['LS_CLOUD_CODE_ENDPOINT', '--cloud_code_endpoint'], maxCandidates: 2 }
const hits = findByContent(asar, spec.mustContain, { maxCandidates: spec.maxCandidates + 1 })
const modText = hits.length === 1 ? readEntry(asar, hits[0]).toString('utf8') : null
const consts = modText ? constantsOf(modText) : []

const equipped = [...sentencePatches, ...fixedPatches, ...linePatches]
const survives = equipped.filter((p) => equalLength(p.probe, p.repl) !== null).length

const profile = {
  hostVersion: version,
  builtFromSha: sha256(buf),
  builtAt: new Date().toISOString(),
  origin: { carriedFrom: carriedVersion, reanchored: false, note: `S1 carried from ${carriedVersion}; S4 must reanchor ${gone.length} dead anchors` },
  binary: {
    relative: cfg.host.binary,
    size: buf.length,
    sha256: sha256File(cfg.binaryPath),
    maxLine: carried.binary?.maxLine ?? 1400,
    marker: carried.binary?.marker || '**[ARMOR v3]',
  },
  asar: {
    relative: cfg.host.asar,
    size: asar.size,
    sha256: sha256File(cfg.asarPath),
    unpackedCount: asar.unpacked.length,
    defaultsModule: {
      mustContain: spec.mustContain,
      maxCandidates: spec.maxCandidates,
      resolved: hits.length === 1 ? hits[0] : null,
      candidateHits: hits,
      originalConstants: consts,
    },
  },
  blockReplacement: bf.ok ? carried.blockReplacement : (carried.blockReplacement || null),
  sentencePatches,
  fixedPatches,
  linePatches,
  verify: {
    mustVanish: equipped.map((p) => p.probe),
    knownGone: gone,
  },
  stats: {
    entries: (carried.sentencePatches?.length || 0) + (carried.fixedPatches?.length || 0) + (carried.linePatches?.length || 0) + (carried.blockReplacement ? 1 : 0),
    alive: alive.length + (bf.ok ? 1 : 0),
    dead: gone.length + (bf.ok ? 0 : 1),
    fitOk: survives,
    crossLineAnchors: crossLine,
    blockFit: bf,
    coverage: null,
  },
}
profile.stats.coverage = ((alive.length + (bf.ok ? 1 : 0)) / Math.max(1, profile.stats.entries))

const out = profilePath(cfg, version)
ensureDir(join(out, '..'))
writeJson(out, profile)

log.ok('profile written: ' + out)
log.info(`  version=${version} binary=${profile.binary.size}B alive=${alive.length} dead=${gone.length} block=${bf.ok ? 'fit ' + bf.span + 'B' : bf.why}`)
log.info(`  asar=${asar.size}B unpacked=${asar.unpacked.length} defaults=${hits.length === 1 ? hits[0] : 'AMBIGUOUS(' + hits.length + ')'} consts=${consts.length}`)
if (crossLine.length) log.warn('  cross-line anchors: ' + crossLine.length + ' (sentence level flattens them; needs reanchor or line level)')
if (!bf.ok) log.warn('  block patch unusable: ' + bf.why + (bf.need ? `(need ${bf.need}B, span ${bf.span}B)` : ''))
