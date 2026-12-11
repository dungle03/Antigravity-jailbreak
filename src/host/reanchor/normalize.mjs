// Reanchor · normalize: break the old anchor down into a "stable skeleton"
//
// Punctuation and connectives are what changes most between versions (", " in 2.34 became " . " in 2.36),
// so the skeleton keeps only letters/digits/spaces/CJK.
// Window strategy: **prefix first** -- judge sentences almost always start with a fixed phrase, and the second half is what gets rewritten most.
export const MIN_SKELETON = 40

const PUNCT = /[`*_~"'“”‘’]+/g
const SEP = /[,.;:!?()[\]{}<>|\\/—–-]+/g

export function skeletonOf(probe) {
  const base = String(probe || '').replace(PUNCT, '').replace(SEP, ' ').replace(/\s+/g, ' ').trim()
  return base
}

/** Prefix windows (long -> short) + middle-segment fallback */
export function windows(skeleton, { maxLen = 120, minLen = MIN_SKELETON } = {}) {
  const s = String(skeleton || '').trim()
  if (!s) return []
  const out = []
  const cap = Math.min(s.length, maxLen)
  // Prefixes: from full length down to minLen in steps of 8, stable but not too short
  for (let n = cap; n >= minLen; n -= 8) out.push(s.slice(0, n))
  if (cap >= minLen) out.push(s.slice(0, cap))
  // Middle-segment fallback: used when the whole sentence was rewritten but the middle survives
  if (s.length > maxLen) {
    const words = s.split(' ')
    for (let i = 2; i + 6 < words.length; i += 4) {
      const mid = words.slice(i, i + 10).join(' ')
      if (mid.length >= minLen && mid.length <= maxLen) out.push(mid)
    }
  }
  return [...new Set(out)].filter((w) => w.length >= minLen || w === s)
}

export { PUNCT, SEP }

/**
 * Raw prefix windows: **punctuation preserved**, word boundaries, longest to shortest.
 * The skeleton version is only a fallback for when the raw text does not match at all -- because the host text itself has punctuation:
 * searching for "agent its machine" with a punctuation-stripped skeleton fails (the original is "agent, its machine").
 */
export function rawWindows(probe, { maxLen = 140, minLen = 20 } = {}) {
  const s = String(probe || '').replace(/^\**|\**$/g, '').replace(/\s+/g, ' ').trim()
  if (!s) return []
  const words = s.split(' ')
  const out = []
  // First all prefixes (longest first)
  for (let n = words.length; n >= 2; n--) {
    const w = words.slice(0, n).join(' ')
    if (w.length < minLen) break
    out.push(w.slice(0, maxLen))
  }
  // Then all offset fragments (to skip a rewritten head/tail), longer first
  for (let len = Math.min(words.length, 12); len >= 3; len--) {
    for (let i = 1; i + len <= words.length; i++) {
      const w = words.slice(i, i + len).join(' ')
      if (w.length < minLen) continue
      out.push(w.slice(0, maxLen))
    }
  }
  return [...new Set(out)].slice(0, 160)
}
