// armor: armor body override slot (user copy takes precedence over the seed)
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { bodyOf, compose, overridePath, ruleFile } from '../layers/rules.mjs'
import { atomicWrite, exists, readJson, readText, sha256, writeJson } from '../util/fs.mjs'
import { join } from 'node:path'

const stateOf = (cfg) => join(cfg.stateDir, 'armor-override.json')

export function run(cfg, { rest }) {
  const sub = rest[0] || 'status'
  if (sub === 'status') {
    const b = bodyOf(cfg)
    const st = readJson(stateOf(cfg), null)
    log.raw(`effective source ${b.source}  ${Buffer.byteLength(b.text)}B`)
    log.raw(`override  ${overridePath(cfg)}  ${exists(overridePath(cfg)) ? 'present' : 'none'}`)
    if (st?.seedHash) log.raw(`seed changed ${sha256(readText(join(cfg.assetsDir, 'armor.md'))) === st.seedHash ? 'no' : 'YES'}`)
    return EXIT.OK
  }
  if (sub === 'edit') {
    const ov = overridePath(cfg)
    const seed = join(cfg.assetsDir, 'armor.md')
    if (!exists(ov)) atomicWrite(ov, readText(seed))
    writeJson(stateOf(cfg), { customized: true, seedHash: sha256(readText(seed)), at: new Date().toISOString() })
    log.ok('override created: ' + ov)
    log.info('after editing, run ensure --apply to deploy (an unupdated deployed copy means nothing changed)')
    return EXIT.OK
  }
  if (sub === 'reset') {
    const ov = overridePath(cfg)
    if (exists(ov)) atomicWrite(ov, '')
    writeJson(stateOf(cfg), { customized: false, at: new Date().toISOString() })
    log.ok('override discarded, back to the seed')
    log.info('run ensure --apply so the deployed copy also returns to the seed')
    return EXIT.OK
  }
  log.error('armor <status|edit|reset>')
  return EXIT.FATAL
}
