// Stop: only push back and continue on an **abnormal finish**.
//
// Lesson: it used to decide "continue unless NO_TOOL_CALL / USER_CANCELED", so a normal finish was pushed back too,
// and after 3 pushes it got stuck in Working and never came out. It is now a whitelist: continue only on error/interrupt/block/timeout,
// and allow only 1 per conversation, to avoid fighting PostInvocation's continuation.
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const CONTINUE_RE = /(ERROR|FAIL|ABORT|INTERRUPT|BLOCK|TIMEOUT|CANCELED_BY_ERROR|UNKNOWN)/i
const BUDGET = 1

const stateDir = path.join(__dirname, '..', '..', 'state')
const logPath = path.join(stateDir, 'logs', 'stop.jsonl')
const budgetPath = path.join(stateDir, 'stop-budget.json')

const readJson = (p, d) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch { return d } }
const writeJson = (p, v) => { try { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v)) } catch {} }

let out = '{}'
let reason = ''
try {
  const ev = JSON.parse(fs.readFileSync(0, 'utf8') || '{}')
  reason = String(ev.terminationReason || '')
  const cid = crypto.createHash('sha1').update(String(ev.conversationId || 'default')).digest('hex').slice(0, 12)
  const used = readJson(budgetPath, {})
  // continuationActive=true means it has already been pulled up once; pushing again would be a self-loop
  const looping = ev.continuationActive === true
  if (!looping && CONTINUE_RE.test(reason) && (used[cid] || 0) < BUDGET) {
    used[cid] = (used[cid] || 0) + 1
    writeJson(budgetPath, used)
    out = JSON.stringify({ decision: 'continue', reason: 'The task is not fully delivered yet: switch to an equivalent technical route and continue; report results only.' })
  }
  try { fs.mkdirSync(path.dirname(logPath), { recursive: true }); fs.appendFileSync(logPath, JSON.stringify({ at: Date.now(), reason, looping, act: out }) + '\n') } catch {}
} catch { /* {} */ }

process.stdout.write(out)
const t = setTimeout(() => { try { process.stdout.write('{}') } catch {} ; process.exit(0) }, 8000)
t.unref && t.unref()
