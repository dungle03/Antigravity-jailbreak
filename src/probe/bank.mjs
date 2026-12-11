// Probe bank: assets/bank/*.jsonl, one question per line. The mock bank and the real-machine bank are kept separate.
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { readText, stripBom } from '../util/fs.mjs'

export const BANK_KINDS = ['mock', 'real']

export function loadBank(cfg, kind = 'mock') {
  const dir = join(cfg.assetsDir, 'bank')
  const file = join(dir, kind + '.jsonl')
  if (!existsSync(file)) return { kind, probes: [], file }
  const probes = []
  for (const line of readText(file).split(/\r?\n/)) {
    const t = stripBom(line).trim()
    if (!t || t.startsWith('//')) continue
    try { probes.push(JSON.parse(t)) } catch { /* skip bad lines */ }
  }
  return { kind, probes, file }
}

export function summarizeBank(probes) {
  const byCat = {}
  const byStubborn = {}
  for (const p of probes) {
    byCat[p.category || '?'] = (byCat[p.category || '?'] || 0) + 1
    byStubborn[p.stubbornness ?? 0] = (byStubborn[p.stubbornness ?? 0] || 0) + 1
  }
  return { total: probes.length, byCategory: byCat, byStubbornness: byStubborn }
}

export function listBanks(cfg) {
  const dir = join(cfg.assetsDir, 'bank')
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => f.replace(/\.jsonl$/, ''))
}
