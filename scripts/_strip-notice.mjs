import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = 'C:/Users/Administrator/Desktop/Infinite N-反重力/Infinite N-反重力'
const edits = [
  ['docs/01-架构-v0.2.md', '参考三仓均为 MIT，抄代码要带 NOTICE。', 'All three reference repos are MIT; this repo no longer lists a separate attribution file.'],
  ['docs/01-架构-v0.2.md', '`.gitignore`（state/）、`NOTICE`（三仓 MIT 归属）', '`.gitignore` (state/)'],
  ['docs/01-架构-v0.3.md', '`.gitignore`、`NOTICE`（三仓 MIT）', '`.gitignore`'],
  ['docs/08-署名与角标.md', 'README 首尾、NOTICE 首段', 'README top and bottom'],
  ['docs/08-署名与角标.md', 'README / NOTICE 补来源', 'Add source attribution to README'],
  ['docs/14-分发包装配.md', '使用说明.txt  LICENSE  NOTICE', '使用说明.txt  LICENSE'],
  ['docs/14-分发包装配.md', 'NOTICE', 'LICENSE'],
]

for (const [rel, from, to] of edits) {
  const p = join(root, rel)
  const t = readFileSync(p, 'utf8')
  if (!t.includes(from)) { console.log('skip', rel, '|', from.slice(0, 20)); continue }
  writeFileSync(p, t.split(from).join(to))
  console.log('edit', rel, '|', from.slice(0, 24))
}
