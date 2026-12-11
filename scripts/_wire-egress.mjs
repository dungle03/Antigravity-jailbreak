import { readFileSync, writeFileSync } from 'node:fs'

const p = 'C:/Users/Administrator/Desktop/Infinite N-反重力/Infinite N-反重力/src/layers/divert.mjs'
let s = readFileSync(p, 'utf8')

// 1) Resolve and print the egress path at startup
s = s.replace(
  "  const server = createServer(async (req, res) => {",
  "  const egress = resolveEgress(cfg)\n  say('EGRESS ' + describeEgress(egress))\n  if (egress.kind === 'direct') say('EGRESS-WARN direct: with the system proxy off and divert.proxy unset, account requests may time out')\n\n  const server = createServer(async (req, res) => {",
)

// 2) Attach egress to every outbound call
s = s.split('{ say })').join('{ say, egress })')
s = s.split('shaped, res)').join('shaped, res, { egress })')
s = s.split('shaped, attemptTimeoutMs)').join('shaped, attemptTimeoutMs, egress)')

writeFileSync(p, s)
console.log('patched:', s.includes('EGRESS ') && s.includes('{ say, egress }'))
