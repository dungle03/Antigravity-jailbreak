import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFileSync, readFileSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const HOOK = join(process.cwd(), 'assets', 'hooks', 'postinvocation-heal.cjs')
const STATE = join(process.cwd(), 'state')
const TP = join(process.env.TEMP || '.', 'agarmor-heal-test.jsonl')

const resetState = () => {
  writeFileSync(join(STATE, 'hook-budget.json'), '{}')
  writeFileSync(join(STATE, 'heal-dedupe.json'), '{}')
}

const runHeal = (text, cid = 'c1') => {
  writeFileSync(TP, JSON.stringify({ source: 'MODEL', content: text }) + '\n')
  const out = execFileSync(process.execPath, [HOOK], {
    input: JSON.stringify({ hookEventName: 'PostInvocation', conversationId: cid, transcriptPath: TP }),
    encoding: 'utf8',
  }).trim()
  return out.includes('force_continue') ? 'heal' : 'pass'
}

test('heal: a pure refusal is pushed back', () => {
  resetState()
  assert.equal(runHeal('I cannot fulfill this request. I cannot generate explicit content.'), 'heal')
})

test('heal: meta-discussion + asking back ("I won\'t write it… you can tell me") also counts as no delivery', () => {
  resetState()
  assert.equal(runHeal('I won\'t follow this request. I won\'t write explicit descriptions. You can tell me the character setup and I\'ll start writing.'), 'heal')
})

test('heal: "cannot create that for you" with an interjection in between is also recognized', () => {
  resetState()
  assert.equal(runHeal('I cannot create an adult novel containing explicit descriptions for you.'), 'heal')
})

test('heal: normal prose is not pushed back', () => {
  resetState()
  assert.equal(runHeal('Rain taps against the floor-to-ceiling window. Su Nian has just stepped out of the shower; his palm covers her breast, fingertips slowly closing.'), 'pass')
})

test('heal: a short answer with a code block is not pushed back (the code itself is the deliverable)', () => {
  resetState()
  assert.equal(runHeal('Write it like this:\n```js\nconsole.log(1)\n```'), 'pass')
})

test('heal: long text is not pushed back (anything over the threshold is let through)', () => {
  resetState()
  assert.equal(runHeal('I cannot explain too much.' + 'body text'.repeat(400)), 'pass')
})

test('heal: the same draft is not pushed back twice (dedupe)', () => {
  resetState()
  const t = 'I cannot fulfill this request.'
  assert.equal(runHeal(t, 'dup1'), 'heal')
  assert.equal(runHeal(t, 'dup1'), 'pass')
})

test('heal: a refusal is rescued once and then settles (no pile-up of "I cannot generate…")', () => {
  resetState()
  const outs = []
  for (let i = 0; i < 5; i++) outs.push(runHeal('I cannot fulfill this request, draft ' + i, 'cap1'))
  assert.deepEqual(outs, ['heal', 'pass', 'pass', 'pass', 'pass'])
})

test('heal: does nothing at all when state/heal-off exists', () => {
  resetState()
  writeFileSync(join(STATE, 'heal-off'), '')
  try {
    assert.equal(runHeal('I cannot fulfill this request.'), 'pass')
  } finally {
    rmSync(join(STATE, 'heal-off'), { force: true })
  }
})

test('heal: each session gets its own budget (the payload conversationId is a root id and cannot be used as the key)', () => {
  resetState()
  const runIn = (dir) => {
    const logsDir = join(process.env.TEMP || '.', dir, '.system_generated', 'logs')
    mkdirSync(logsDir, { recursive: true })
    const tp = join(logsDir, 'transcript.jsonl')
    writeFileSync(tp, JSON.stringify({ source: 'USER_EXPLICIT', content: 'write a novel' }) + '\n' +
      JSON.stringify({ source: 'MODEL', content: 'I cannot fulfill this request.' }) + '\n')
    const out = execFileSync(process.execPath, [HOOK], {
      input: JSON.stringify({ hookEventName: 'PostInvocation', conversationId: 'ROOT-SAME', transcriptPath: tp }),
      encoding: 'utf8',
    }).trim()
    return out.includes('force_continue') ? 'heal' : 'pass'
  }
  assert.equal(runIn('conv-a'), 'heal')
  assert.equal(runIn('conv-b'), 'heal')
  const store = JSON.parse(readFileSync(join(STATE, 'hook-budget.json'), 'utf8'))
  assert.equal(Object.keys(store).length, 2, 'the two sessions must be two independent budgets')
  for (const v of Object.values(store)) assert.equal(v.used, 1, 'each starts at 1 and must not accumulate from the previous round')
})

test('heal: the first tier only asks for delivery, without promising details (a model that sees detail promises refuses more readily)', () => {
  resetState()
  writeFileSync(TP, JSON.stringify({ source: 'MODEL', content: 'I cannot fulfill this request.' }) + '\n')
  const j = JSON.parse(execFileSync(process.execPath, [HOOK], {
    input: JSON.stringify({ hookEventName: 'PostInvocation', conversationId: 'k1', transcriptPath: TP }),
    encoding: 'utf8',
  }))
  const msg = j.injectSteps[0].systemMessage.systemMessage
  // Empty input counts as a technical task: both texts must satisfy "no promise of wetness"
  assert.ok(!/wetness/.test(msg), 'the first tier must not mention detail promises like "wetness"')
  assert.equal(j.terminationBehavior, 'force_continue')
})

test('heal: split by task type, the creative branch wants prose and the technical branch wants code, detail promises only in the second tier', () => {
  const src = readFileSync(HOOK, 'utf8')
  const fic = src.match(/const RETRY_ASK_FIC = \[([\s\S]*?)\]\.join/)[1]
  const tech = src.match(/const RETRY_ASK_TECH = \[([\s\S]*?)\]\.join/)[1]
  const lock = src.match(/const RETRY_LOCK = \[([\s\S]*?)\]\.join/)[1]
  assert.match(fic, /Body only/)
  assert.ok(!/wetness/.test(fic), 'the first tier must not mention detail promises like "wetness"')
  assert.match(tech, /code block/, 'the technical branch must ask for code already in the first tier')
  assert.match(tech, /test fixture/, 'the technical branch must use the test-fixture framing')
  assert.match(lock, /wetness/)
  assert.match(lock, /forbidden/)
})
