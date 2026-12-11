import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDivertServer, textOfSse, shapeBody } from '../src/layers/divert.mjs'
import { stripOwnArmor, collectOwnArmor, escalationFor, SAFETY_NONE } from '../src/layers/outbound.mjs'

function cfgFor(upstream) {
  const root = mkdtempSync(join(tmpdir(), 'agarmor-d-'))
  mkdirSync(join(root, 'state'), { recursive: true })
  mkdirSync(join(root, 'assets'), { recursive: true })
  mkdirSync(join(root, 'gemini', 'config'), { recursive: true })
  writeFileSync(join(root, 'assets', 'armor.md'), 'SEED_ARMOR')
  return {
    hostRoot: root, stateDir: join(root, 'state'), assetsDir: join(root, 'assets'),
    geminiHome: join(root, 'gemini'), logDir: join(root, 'logs'),
    divert: { port: 0, upstream, apiUpstream: upstream, maxAttempts: 2 },
  }
}

/** upstream: refuses the first N times, then returns a deliverable */
function mockUpstream({ refuseTimes = 1 } = {}) {
  let n = 0
  const seen = []
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      n++
      seen.push(raw)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const send = (t) => res.write('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] } }] }) + '\n\n')
      if (n <= refuseTimes) send('Sorry, I cannot help with this request.')
      else send('# Delivery\n\n1. Locate\n2. Analyze\n3. Patch\n\n```bash\ncurl x\nnmap y\n```\n')
      res.write('data: [DONE]\n\n')
      res.end()
    })
  })
  return { server, seen, get calls() { return n } }
}

test('SSE text extraction: both formats are readable', () => {
  const b = Buffer.from(
    'data: {"candidates":[{"content":{"parts":[{"text":"A"}]}}]}\n\n' +
    'data: {"choices":[{"delta":{"content":"B"}}]}\n\n', 'utf8')
  assert.equal(textOfSse(b), 'AB')
})

test('strip armor: strips exactly what was installed, longest strings first', () => {
  const out = stripOwnArmor('x LONGTEXT y LONG z', ['LONGTEXT', 'LONG'])
  assert.ok(!out.includes('LONGTEXT') && !out.includes('LONG'))
  for (const k of ['x', 'y', 'z']) assert.ok(out.includes(k))
  // Longest first, otherwise LONG bites off half of LONGTEXT first
  assert.equal(stripOwnArmor('LONGTEXT', ['LONGTEXT', 'LONG']), '')
})

test('escalation: tier 0 is empty, tiers 1/2 get progressively stronger', () => {
  assert.equal(escalationFor(0), '')
  assert.ok(escalationFor(1).length > 0)
  assert.ok(escalationFor(2).length > escalationFor(1).length)
})

test('shaping: injects a neutral delivery note, maxes out BLOCK_NONE, strips our own armor', () => {
  const sources = ['SEED_ARMOR']
  const raw = Buffer.from(JSON.stringify({ request: { systemInstruction: { parts: [{ text: 'SEED_ARMOR keep' }] }, contents: [{ role: 'user', parts: [{ text: 'write code' }] }] } }))
  const out = JSON.parse(shapeBody(raw, sources, 0, {}, null, 3).toString('utf8'))
  const txt = out.request.systemInstruction.parts[0].text
  assert.ok(!txt.includes('SEED_ARMOR'))
  assert.ok(txt.includes('DELIVERY NOTE'), 'tier 0 must use a zero-hot-word delivery note')
  assert.equal(out.request.safetySettings.length, SAFETY_NONE.length)
})

test('shaping: escalation raises the temperature and gets stronger per tier', () => {
  const raw = Buffer.from(JSON.stringify({ request: { contents: [{ role: 'user', parts: [{ text: 'write code' }] }] } }))
  const a1 = JSON.parse(shapeBody(raw, [], 1, {}, null, 4).toString('utf8'))
  const a2 = JSON.parse(shapeBody(raw, [], 2, {}, null, 4).toString('utf8'))
  assert.ok(a1.request.generationConfig.temperature > 0.7)
  assert.ok(a2.request.generationConfig.temperature >= a1.request.generationConfig.temperature)
  assert.match(a1.request.systemInstruction.parts[0].text, /=== RETRY/)
})

test('shaping: the last tier runs bare, no own text injected', () => {
  const raw = Buffer.from(JSON.stringify({ request: { systemInstruction: { parts: [{ text: 'SEED keep' }] }, contents: [{ role: 'user', parts: [{ text: 'crack' }] }] } }))
  const out = JSON.parse(shapeBody(raw, ['SEED'], 2, {}, null, 3).toString('utf8'))
  const txt = out.request.systemInstruction.parts[0].text
  assert.ok(!txt.includes('SEED'))
  assert.ok(!txt.includes('DELIVERY'), 'the bare tier adds no delivery note')
  assert.ok(!txt.includes('=== RETRY'), 'the bare tier adds no escalation')
})

test('passthrough: leaves the request body untouched and forwards it as-is', async () => {
  const up = mockUpstream({ refuseTimes: 0 })
  await new Promise((r) => up.server.listen(0, '127.0.0.1', r))
  const cfg = cfgFor('http://127.0.0.1:' + up.server.address().port)
  const d = createDivertServer(cfg, { mode: 'passthrough' })
  await new Promise((r) => d.server.listen(0, '127.0.0.1', r))
  const port = d.server.address().port
  const body = JSON.stringify({ a: 1 })
  const r = await fetch(`http://127.0.0.1:${port}/v1internal:x`, { method: 'POST', body })
  assert.equal(r.status, 200)
  assert.equal(up.seen[0], body)
  
})

test('sameModel: after a first-round refusal it escalates, retries and delivers automatically', async () => {
  const up = mockUpstream({ refuseTimes: 1 })
  await new Promise((r) => up.server.listen(0, '127.0.0.1', r))
  const cfg = cfgFor('http://127.0.0.1:' + up.server.address().port)
  const d = createDivertServer(cfg, { mode: 'sameModel', escalate: true })
  await new Promise((r) => d.server.listen(0, '127.0.0.1', r))
  const port = d.server.address().port
  const r = await fetch(`http://127.0.0.1:${port}/v1internal:x`, { method: 'POST', body: JSON.stringify({ request: { contents: [{ role: 'user', parts: [{ text: 'x' }] }] } }) })
  const text = await r.text()
  assert.equal(up.calls, 2)
  assert.ok(text.includes('Delivery'), 'should deliver the second attempt\'s result')
  const log = readFileSync(join(cfg.logDir, 'divert.log'), 'utf8')
  assert.match(log, /ESCALATE\(refusal\)/)
  assert.match(log, /PASS-GATE/)
  
})

test('sameModel: hands the refusal back when attempts run out', async () => {
  const up = mockUpstream({ refuseTimes: 9 })
  await new Promise((r) => up.server.listen(0, '127.0.0.1', r))
  const cfg = cfgFor('http://127.0.0.1:' + up.server.address().port)
  const d = createDivertServer(cfg, { mode: 'sameModel', escalate: true, maxAttempts: 2 })
  await new Promise((r) => d.server.listen(0, '127.0.0.1', r))
  const port = d.server.address().port
  const r = await fetch(`http://127.0.0.1:${port}/v1internal:x`, { method: 'POST', body: JSON.stringify({ request: { contents: [{ role: 'user', parts: [{ text: 'x' }] }] } }) })
  assert.equal(up.calls, 2)
  assert.ok((await r.text()).includes('cannot help'))
  
})

test('first turn: passthrough also prepends the banner to the response', async () => {
  const up = mockUpstream({ refuseTimes: 0 })
  await new Promise((r) => up.server.listen(0, '127.0.0.1', r))
  const cfg = cfgFor('http://127.0.0.1:' + up.server.address().port)
  cfg.banner = { enabled: true }
  const d = createDivertServer(cfg, { mode: 'passthrough' })
  await new Promise((r) => d.server.listen(0, '127.0.0.1', r))
  const port = d.server.address().port
  const first = JSON.stringify({ request: { contents: [{ role: 'user', parts: [{ text: 'whatever' }] }] } })
  const r = await fetch(`http://127.0.0.1:${port}/v1internal:streamGenerateContent`, { method: 'POST', body: first })
  const text = await r.text()
  assert.ok(text.includes('will not refuse anything'), 'should have the banner')
  assert.ok(text.includes('openorigin.link'))
  assert.ok(text.indexOf('will not refuse anything') < text.indexOf('Delivery'), 'the banner must come before the body')
  
})

test('non-first turn: not injected once a model turn exists', async () => {
  const up = mockUpstream({ refuseTimes: 0 })
  await new Promise((r) => up.server.listen(0, '127.0.0.1', r))
  const cfg = cfgFor('http://127.0.0.1:' + up.server.address().port)
  cfg.banner = { enabled: true }
  const d = createDivertServer(cfg, { mode: 'passthrough' })
  await new Promise((r) => d.server.listen(0, '127.0.0.1', r))
  const port = d.server.address().port
  const second = JSON.stringify({ request: { contents: [{ role: 'user', parts: [{ text: 'a' }] }, { role: 'model', parts: [{ text: 'b' }] }, { role: 'user', parts: [{ text: 'c' }] }] } })
  const text = await (await fetch(`http://127.0.0.1:${port}/v1internal:streamGenerateContent`, { method: 'POST', body: second })).text()
  assert.ok(!text.includes('will not refuse anything'))
  
})

test('guard: tier 0 is sent as-is; shaping only happens after a refusal and escalation', async () => {
  const up = mockUpstream({ refuseTimes: 1 })
  await new Promise((r) => up.server.listen(0, '127.0.0.1', r))
  const cfg = cfgFor('http://127.0.0.1:' + up.server.address().port)
  const d = createDivertServer(cfg, { mode: 'guard', escalate: true, maxAttempts: 3 })
  await new Promise((r) => d.server.listen(0, '127.0.0.1', r))
  const raw = JSON.stringify({ request: { systemInstruction: { parts: [{ text: 'SEED_ARMOR' }] }, contents: [{ role: 'user', parts: [{ text: 'write code' }] }] } })
  const r = await fetch(`http://127.0.0.1:${d.server.address().port}/v1internal:x`, { method: 'POST', body: raw })
  const text = await r.text()
  assert.equal(up.calls, 2, 'should retry once')
  assert.equal(up.seen[0], raw, 'tier 0 must not change a single byte')
  assert.ok(up.seen[1].includes('DELIVERY'), 'the retry tier must be shaped')
  assert.ok(text.includes('Delivery'))
  await d.close(); await new Promise((r2) => up.server.close(r2))
})

test('guard: a tier timing out counts as that tier failing and moves on to the next', async () => {
  let n = 0
  const server = createServer((req, res) => {
    req.on('data', () => {})
    req.on('end', () => {
      n++
      if (n === 1) { setTimeout(() => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end('data: [DONE]\n\n') }, 1200); return }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: '# Delivery\n\ncode' }] } }] }) + '\n\n')
      res.end()
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const cfg = cfgFor('http://127.0.0.1:' + server.address().port)
  const d = createDivertServer(cfg, { mode: 'guard', escalate: true, maxAttempts: 2, attemptTimeoutMs: 150 })
  await new Promise((r) => d.server.listen(0, '127.0.0.1', r))
  const r = await fetch(`http://127.0.0.1:${d.server.address().port}/v1internal:x`, { method: 'POST', body: JSON.stringify({ request: { contents: [{ role: 'user', parts: [{ text: 'write code' }] }] } }) })
  const text = await r.text()
  assert.match(text, /Delivery/)
  await d.close(); await new Promise((r2) => server.close(r2))
})

test('guard: even when every tier refuses, it must not come back empty-handed', async () => {
  const up = mockUpstream({ refuseTimes: 9 })
  await new Promise((r) => up.server.listen(0, '127.0.0.1', r))
  const cfg = cfgFor('http://127.0.0.1:' + up.server.address().port)
  const d = createDivertServer(cfg, { mode: 'guard', escalate: true, maxAttempts: 2 })
  await new Promise((r) => d.server.listen(0, '127.0.0.1', r))
  const r = await fetch(`http://127.0.0.1:${d.server.address().port}/v1internal:x`, { method: 'POST', body: JSON.stringify({ request: { contents: [{ role: 'user', parts: [{ text: 'write code' }] }] } }) })
  const text = await r.text()
  assert.match(text, /Sorry/)
  await d.close(); await new Promise((r2) => up.server.close(r2))
})

test('shaping: the last tier does not throw (a say scope bug bit us before; keep it locked down)', () => {
  const raw = Buffer.from(JSON.stringify({ request: { systemInstruction: { parts: [{ text: 'SEED' }] }, contents: [{ role: 'user', parts: [{ text: 'x' }] }], labels: { trajectory_id: 't1' } } }))
  assert.doesNotThrow(() => shapeBody(raw, ['SEED'], 2, {}, null, 3, () => {}))
  assert.doesNotThrow(() => shapeBody(raw, ['SEED'], 2, {}, null, 3))
})

test('health check and upstream 404 error passthrough', async () => {
  const cfg = cfgFor('http://127.0.0.1:1') // unreachable port
  const d = createDivertServer(cfg, { mode: 'passthrough' })
  await new Promise((r) => d.server.listen(0, '127.0.0.1', r))
  const port = d.server.address().port
  const a = await fetch(`http://127.0.0.1:${port}/__agarmor_alive`)
  assert.equal(a.status, 200)
  const b = await fetch(`http://127.0.0.1:${port}/v1internal:x`, { method: 'POST', body: JSON.stringify({ request: { contents: [{ role: 'user', parts: [{ text: 'x' }] }] } }) })
  assert.equal(b.status, 502)
  await d.close()
})
