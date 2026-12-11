// Args: whitelist only; unknown args error out (catches silent typos like --aply)
export const FLAGS = new Set([
  'apply', 'json', 'force', 'force-foreign', 'dry', 'with-acl', 'clean', 'with-hosts',
  'help', 'version', 'all', 'verbose',
])
export const OPTS = new Set([
  'layer', 'workspaces', 'attempts', 'target', 'gate-mode', 'accept', 'accept-all',
  'dir', 'out', 'host', 'patches', 'limit', 'mode', 'port', 'id', 'cdp',
])

export class ArgError extends Error {}

export function parseArgs(argv) {
  const flags = {}
  const opts = {}
  const rest = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) { rest.push(a); continue }
    const body = a.slice(2)
    const eq = body.indexOf('=')
    if (eq > 0) {
      const k = body.slice(0, eq)
      if (!OPTS.has(k)) throw new ArgError(`unknown option --${k}`)
      opts[k] = body.slice(eq + 1)
      continue
    }
    if (FLAGS.has(body)) { flags[body] = true; continue }
    if (OPTS.has(body)) {
      const v = argv[i + 1]
      if (v === undefined || v.startsWith('--')) throw new ArgError(`--${body} needs a value`)
      opts[body] = v
      i++
      continue
    }
    throw new ArgError(`unknown flag --${body}`)
  }
  return { flags, opts, rest }
}

/** Exit code convention: 0 ok · 1 needs action · 2 fatal · 3 skipped/cooldown */
export const EXIT = { OK: 0, ACTION: 1, FATAL: 2, SKIP: 3 }

export const USAGE = `agarmor <command> [options]

  status   [--json]                     full-layer checkup
  verify   [--json] [--layer=]          audit
  doctor   [--json]                     environment gate
  host probe [--json]                   host profile / anchor liveness / shape gate
  install  [--apply] [--layer=]         layered install (dry-run by default)
  ensure   [--apply] [--force]          idempotent self-heal
  rollback --layer=                     single-layer restore
  uninstall [--apply]                   full reverse-unwind
  reanchor [--accept=|--accept-all]     reanchor pipeline
  divert   <start|stop|status>          divert proxy
  rules    <audit|disarm>               rules injection slot
  armor    <status|edit|reset>          armor body override slot
  probe    <bank|measure|alive> [--gate-mode=observe|enforce]
  selftest                              packaging / hooks / state machine self-test

Exit codes: 0 ok · 1 needs action · 2 fatal · 3 skipped`
