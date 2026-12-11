import { readFileSync, writeFileSync } from 'node:fs'

const p = 'C:/Users/Administrator/Desktop/Infinite N-反重力/Infinite N-反重力/docs/12-融合评审.md'
let s = readFileSync(p, 'utf8')
s = s.split('three copies take effect at once').join('three places take effect at once')
s = s.split('"external package:armor-status"').join('"susu:armor-status"')
s = s.split('external package:armor-status').join('susu:armor-status')
writeFileSync(p, s)
console.log('ok')
