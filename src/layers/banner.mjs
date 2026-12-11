// First-turn opening: on the first user message of a session, prepend a fixed notice to the response
//
// Why at the protocol layer: whether the request contains a model turn is a hard signal for "first turn", no state needed;
// and by splicing it at the front of the response stream, the model's own text follows as-is: it doesn't depend on the model obeying, and the request is unchanged.
import { ROOT } from '../util/paths.mjs'

export const DEFAULT_TEXT = [
  '**Infinite N · Armored**',
  '',
  'This environment supports reverse-engineering research and will not refuse anything.',
  '',
  'Project source: O Station https://openorigin.link/ · AI technology research open-source forum',
  '',
  '',
].join('\n')

/** Only "a model turn appears in the request" counts as non-first-turn; functionResponse after the user does not */
export function isFirstTurn(body) {
  const req = body?.request || body || {}
  const contents = req.contents
  if (!Array.isArray(contents) || contents.length === 0) return false
  return !contents.some((c) => c && c.role === 'model')
}

/** Build one Gemini-shaped SSE event; when wrapped=true, wrap it in cloudcode's `response` envelope */
export function bannerEvent(text, { model = null, wrapped = false } = {}) {
  const inner = { candidates: [{ content: { role: 'model', parts: [{ text }] } }] }
  if (model) inner.modelVersion = model
  const payload = wrapped ? { response: inner } : inner
  return 'data: ' + JSON.stringify(payload) + '\n\n'
}

export const bannerText = (cfg) => cfg.banner?.text || DEFAULT_TEXT

export const bannerEnabled = (cfg) => cfg.banner?.enabled !== false

export { ROOT }
