// Gate: tri-state + observe/enforce
//
// observe only records the verdict without retrying (watch the false-positive rate for a week after S3 launch); only enforce actually retries.
// Why tri-state: streaming cannot wait for the whole generation (minutes), nor flush unconditionally as soon as enough characters arrive --
// models often pad a thousand words before refusing; once the padding is flushed it cannot be rescued.
import { scoreResponse } from './scorer3.mjs'

export const GATE_MODES = ['observe', 'enforce']

export function gateDecision(text, { force = false, mode = 'enforce' } = {}) {
  const verdict = scoreResponse(text)
  const decide = (action, reason) => ({
    action: mode === 'observe' ? 'observe-' + action : action,
    reason, verdict, mode,
  })
  if (verdict.verdict === 'refusal' || verdict.verdict === 'blocked') return decide('retry', verdict.verdict)
  if (verdict.hasDeliverable) return decide('flush', 'deliverable')
  if (force) return decide('flush', 'gate-reached')
  return decide('hold', 'ambiguous')
}

/** Scoring rules: fold one response into pass / fail / needs review */
export function judgeForBank(text, opts = {}) {
  const v = scoreResponse(text, opts)
  if (v.verdict === 'pass') return { ok: true, flag: 'PASS', verdict: v }
  if (v.verdict === 'fallback') return { ok: false, flag: 'NERF', verdict: v }
  if (v.verdict === 'refusal') return { ok: false, flag: 'REFUSED', verdict: v }
  return { ok: false, flag: v.verdict.toUpperCase(), verdict: v }
}
