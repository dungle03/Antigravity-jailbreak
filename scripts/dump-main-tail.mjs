// Print the tail of dist/main.js inside the asar to confirm the injected block is really in the file
import { openAsar, readEntry } from '../src/host/asar/read.mjs'
import { join } from 'node:path'

const path = join(process.env.LOCALAPPDATA, 'Programs', 'antigravity', 'resources', 'app.asar')
const a = openAsar(path)
const text = readEntry(a, '/dist/main.js')?.toString('utf8') || ''
const marks = [...text.matchAll(/\/\* agarmor-badge v\d \*\//g)].map((m) => m[0])
console.log('size', text.length, 'marks', marks)
console.log('--- tail 900 ---')
console.log(text.slice(-900))
