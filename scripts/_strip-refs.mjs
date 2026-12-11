import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const root = 'C:/Users/Administrator/Desktop/Infinite N-反重力/Infinite N-反重力'

// Longest first: replace whole strings carrying author/repo names, then mop up stray words
const MAP = [
  ['antigravity-armor-break', 'early implementation B'],
  ['antigravity-armor', 'early implementation A'],
  ['agy-studio', 'early product shell'],
  ['susu-反重力全破', 'external package'],
  ['反重力破 v4.5', 'external package'],
  ['91 MEMBER v4.5', 'execution contract'],
  ['coldbrew-breakout', 'execution contract plugin'],
  ['（JeffYu55 / 后续改造者）', ''],
  ['JeffYu55', ''],
  ['minglong142857-web', ''],
  ['cqqybrn', ''],
  ['dsh-armor', 'host patch set'],
  ['dsh-purge', 'old patch set'],
  ['三份参考', 'previous approach'],
  ['三仓', 'existing implementation'],
  ['参考包', 'external package'],
  ['参考项目', 'early implementation'],
  ['参考实现', 'existing implementation'],
  ['参考表', 'carried table'],
  ['susu 包', 'external package'],
  ['susu', 'external package'],
]

const files = []
const walk = (d) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    if (/node_modules|state|logs|dist|\.git/.test(e.name)) continue
    const p = join(d, e.name)
    if (e.isDirectory()) { walk(p); continue }
    if (/\.(md|txt|ps1)$/i.test(e.name)) files.push(p)
  }
}
walk(root)
files.push(join(root, 'README.md'), join(root, '使用说明.txt'), join(root, 'install.ps1'))

const touched = []
for (const p of new Set(files)) {
  let t
  try { t = readFileSync(p, 'utf8') } catch { continue }
  const before = t
  for (const [a, b] of MAP) t = t.split(a).join(b)
  if (t === before) continue
  writeFileSync(p, t)
  touched.push(p.replace(root + '/', ''))
}
console.log('Changed files:\n' + touched.join('\n'))
