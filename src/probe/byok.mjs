// BYOK detection (read-only, soft signal)
//
// Since 2.38.0 the host ships BYOK (Settings > Models > API Keys); local chat and commit messages
// go straight to the public Gemini Developer API, **bypassing cloud_code_endpoint** -- meaning that with BYOK enabled,
// asar divert / egress shaping / exe judge patches are all off this path. And it has zero automatic fallback:
// once the key hits its quota everything fails, and users easily blame it on "instability after installing armor".
//
// Here we only "say what we see", never flag it: enabling BYOK is a legitimate choice -- just know the cost.
// Not detecting it does not mean it is off (when the key lives in the OS credential store, the local files may not contain a single trace).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const NEEDLE = 'byok'
const MAX_FILE = 4 * 1024 * 1024

function hasToken(file) {
  try {
    if (!existsSync(file) || statSync(file).size > MAX_FILE) return false
    return readFileSync(file).includes(Buffer.from(NEEDLE))
  } catch { return false }
}

/** Returns { detected, hits: [files…] }; a miss is a miss, no guessing */
export function detectByok(userDataDir) {
  const hits = []
  if (!userDataDir) return { detected: false, hits }
  const plain = ['app_storage.json', 'Preferences', 'Local State']
  for (const f of plain) if (hasToken(join(userDataDir, f))) hits.push(f)
  const ldb = join(userDataDir, 'Local Storage', 'leveldb')
  try {
    for (const n of readdirSync(ldb)) {
      if (!/\.(log|ldb)$/.test(n)) continue
      if (hasToken(join(ldb, n))) hits.push('Local Storage/leveldb/' + n)
    }
  } catch { /* no such directory -- ignore */ }
  return { detected: hits.length > 0, hits }
}

export function byokNote(r) {
  if (!r?.detected) return ''
  return 'BYOK enabled: local chat goes to the public Gemini Developer API, bypassing the local divert (L3/L4/L5 do not take over); delete the key if you only want the plan'
}
