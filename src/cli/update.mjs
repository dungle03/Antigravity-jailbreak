// update: updater freeze / unfreeze
import { EXIT } from '../util/args.mjs'
import { log } from '../util/log.mjs'
import { status, freeze, unfreeze } from '../layers/update.mjs'

export function run(cfg, { flags, rest }) {
  const sub = rest[0] || 'status'

  if (sub === 'status') {
    const st = status(cfg)
    if (flags.json) { console.log(JSON.stringify(st, null, 2)); return st.pending ? EXIT.ACTION : EXIT.OK }
    log.raw('updater ' + (st.frozen === null ? 'unknown (yml missing)' : st.frozen ? 'frozen' : 'not frozen') + '  factory snapshot=' + (st.hasPristine ? 'present' : 'absent'))
    for (const n of st.notes) log.raw('  - ' + n)
    return st.pending ? EXIT.ACTION : EXIT.OK
  }

  if (sub === 'freeze') {
    const r = freeze(cfg, { apply: flags.apply, withHosts: Boolean(flags['with-hosts']), withAcl: Boolean(flags['with-acl']) })
    if (!r.ok) { log.error('freeze failed: ' + r.reason); return EXIT.ACTION }
    if (!flags.apply) { log.warn('dry-run; add --apply to execute'); return EXIT.ACTION }
    log.ok('frozen; to upgrade, run agarmor update unfreeze --apply first')
    return EXIT.OK
  }

  if (sub === 'unfreeze') {
    const r = unfreeze(cfg, { apply: flags.apply })
    if (!r.ok) { log.error('unfreeze failed: ' + r.reason); return EXIT.ACTION }
    if (!flags.apply) { log.warn('dry-run; add --apply to execute'); return EXIT.ACTION }
    log.ok('unfrozen; after upgrading remember to rerun reanchor + install')
    return EXIT.OK
  }

  log.error('update <status|freeze|unfreeze>')
  return EXIT.FATAL
}
