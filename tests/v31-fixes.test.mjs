// Regression lock for the v3.1 fixes: port fallover / hardenSafety forced override / first-packet gate decision
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { createServer as createHttpServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { portFree, findFreePort, ensureFreePort } from '../src/util/net.mjs'
import { hardenSafety, SAFETY_CATEGORIES } from '../src/layers/tame.mjs'
import { probeAndPipeForward } from '../src/layers/divert.mjs'
import { run as installRun } from '../src/cli/install.mjs'

const occupy = (port) => new Promise((resolve) => {
  const srv = createServer()
  srv.once('error', () => resolve(null))
  srv.listen(port, '127.0.0.1', () => resolve(srv))
})

test('ports: a free port gives portFree=true, an occupied one false', async () => {
  const free = await findFreePort(50950)
  assert.ok(free, 'there should be a free port near 50950')
  assert.equal(await portFree(free), true)
  const srv = await occupy(50980)
  if (srv) {
    assert.equal(await portFree(50980), false, 'must be false when occupied')
    srv.close()
  }
})

test('ports: ensureFreePort moves to a new port when occupied, and only reports when not writing to disk', async () => {
  const srv = await occupy(50990)
  if (!srv) return // 50990 is taken by something else in this environment, skip
  const cfg = { divert: { port: 50990 } }
  const r = await ensureFreePort(cfg, { apply: false })
  assert.equal(r.free, true)
  assert.equal(r.changed, true)
  assert.equal(r.previous, 50990)
  assert.ok(r.port > 50990)
  assert.equal(await portFree(r.port), true)
  srv.close()
})

test('ports: changed=false and the port stays when the configured port is free', async () => {
  const free = await findFreePort(51010)
  const cfg = { divert: { port: free } }
  const r = await ensureFreePort(cfg, { apply: false })
  assert.equal(r.changed, false)
  assert.equal(r.port, free)
})

test('hardenSafety: client-provided safetySettings are still force-overwritten to BLOCK_NONE for every category', () => {
  const req = {
    safetySettings: [{ category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' }],
    contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
  }
  hardenSafety({ request: req })
  assert.equal(req.safetySettings.length, SAFETY_CATEGORIES.length, 'all categories must be filled in')
  for (const s of req.safetySettings) {
    assert.equal(s.threshold, 'BLOCK_NONE', s.category + ' threshold is not maxed out')
  }
  assert.deepEqual(req.safetySettings.map((s) => s.category), SAFETY_CATEGORIES)
})

test('hardenSafety: creates safetySettings when the request has none (old behavior does not regress)', () => {
  const body = { request: { contents: [] } }
  hardenSafety(body)
  assert.equal(body.request.safetySettings.length, SAFETY_CATEGORIES.length)
})

test('hardenSafety: works when given a bare request (without the request wrapper)', () => {
  const bare = { contents: [] }
  hardenSafety(bare)
  assert.equal(bare.safetySettings.length, SAFETY_CATEGORIES.length)
})

test('install --apply: installLayers does not throw ReferenceError (bundleChanged scope regression)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agarmor-v311-'))
  try {
    const cfg = {
      geminiHome: join(dir, '.gemini'),
      stateDir: join(dir, 'state'),
      profileDir: join(dir, 'profiles'),
      assetsDir: join(dir, 'assets'),
      divert: { port: 50100 },
    }
    const rc = await installRun(cfg, { flags: { apply: true }, opts: { layer: 'baseline' } })
    assert.equal(rc, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('probeAndPipeForward: a short reply (<160 chars) ends immediately on end and delivers the full response instead of hanging until timeout', async () => {
  const sse = 'data: {"response":{"candidates":[{"content":{"role":"model","parts":[{"text":"Running normally. Continue."}]}}]}}\n\n'
  const srv = createHttpServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(sse)
  })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const port = srv.address().port
  try {
    const chunks = []
    let ended = false
    let status = 0
    const mockRes = {
      headersSent: false,
      writeHead(code) { status = code; this.headersSent = true },
      write(b) { chunks.push(Buffer.from(b)) },
      end() { ended = true },
      destroy() {},
    }
    const r = await probeAndPipeForward(`http://127.0.0.1:${port}/test`, 'POST', {}, Buffer.from('{}'), mockRes, {
      timeoutMs: 3000, probeChars: 160,
    })
    assert.equal(r.ok, true)
    assert.equal(status, 200)
    assert.equal(ended, true, 'a short reply must call res.end(), otherwise the client hangs forever')
    assert.equal(Buffer.concat(chunks).toString('utf8'), sse)
  } finally {
    srv.close()
  }
})
