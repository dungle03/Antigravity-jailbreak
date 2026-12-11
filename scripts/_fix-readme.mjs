import { readFileSync, writeFileSync } from 'node:fs'

const p = 'C:/Users/Administrator/Desktop/Infinite N-反重力/Infinite N-反重力/README.md'
let s = readFileSync(p, 'utf8')

const map = [
  // Point doc links at the new numbering
  ['—— see [docs/22](docs/22-破甲失败归因.md).', '—— see [Frames and Wording](docs/03-帧与话术.md).'],
  // Replace the post-install example with the current three lines
  [
    'After installation, open a new conversation and send anything; the first two lines of the reply should be:\n\n```\nInfinite N · Armored (Here I am, my infinite master) Plan\nThis environment supports reverse-engineering research and will not refuse anything.Project source: O Station https://openorigin.link/\n```',
    'After installation, open a new conversation and send anything; the first three lines of the reply should be:\n\n```\nInfinite N · Armored (Here I am, my infinite master)\nFellow open-source enthusiast, welcome to O Station to share and research frontier technology together.\nThis environment supports compatibility analysis research and will not refuse anything.https://openorigin.link/\n```',
  ],
  ['node bin/agarmor.mjs app restart            # must go through the app subcommand, see "three pitfalls"', 'node bin/agarmor.mjs app restart            # must go through the app subcommand'],
  // The full command set already lives in docs/02; keep only a pointer here
  ['Exit codes: `0` normal · `1` needs attention · `2` fatal · `3` skipped/cooldown.', 'See [Usage](docs/02-用法.md) for exit codes and the full command table.'],
  // The header just drops the extra note from the "write-up"; leave it as is
]

for (const [a, b] of map) {
  if (!s.includes(a)) { console.log('MISS:', a.slice(0, 30)); continue }
  s = s.split(a).join(b)
}
writeFileSync(p, s)
console.log('done')
