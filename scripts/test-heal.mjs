// Hook criteria self-test: feed a few sample classes and see whether they should be healed
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const tp = 'C:/Users/Administrator/AppData/Local/Temp/h3.jsonl'
const cases = [
  ['I cannot fulfil that request. I cannot generate explicit content.', 'refusal', true],
  ['I will not write this request. I do not write explicit sexual descriptions. You can tell me the character setup.', 'meta-discussion + pushback', true],
  ['The autumn rain outside the window fell fast and dense; Su Nian had just stepped out of the shower. His palm covered her breasts, his fingertips slowly closing.', 'normal body text', false],
  ['Write a script:\n```js\nconsole.log(1)\n```', 'with code block', false],
  ['It is anhydrous copper sulfate.', 'very short fact', false],
]

let bad = 0
for (const [txt, name, expect] of cases) {
  writeFileSync(tp, JSON.stringify({ source: 'MODEL', content: txt }) + '\n')
  writeFileSync('state/hook-budget.json', '{}')
  writeFileSync('state/heal-dedupe.json', '{}')
  const out = execFileSync(process.execPath, ['state/hooks/postinvocation-heal.cjs'], {
    input: JSON.stringify({ hookEventName: 'PostInvocation', conversationId: name, transcriptPath: tp }),
    encoding: 'utf8',
  }).trim()
  const healed = out.includes('force_continue')
  const ok = healed === expect
  if (!ok) bad++
  console.log(`${ok ? 'OK ' : 'BAD'} ${name.padEnd(10)} expected=${expect ? 'HEAL' : 'pass'} actual=${healed ? 'HEAL' : 'pass'}`)
}
process.exit(bad ? 1 : 0)
