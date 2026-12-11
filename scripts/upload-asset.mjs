// Upload a Release asset (UTF-8 name, bypassing the PowerShell encoding layer)
// Usage: node scripts/upload-asset.mjs <releaseTag> <filePath> [assetName]
// token comes from gh auth token, or the GITHUB_TOKEN environment variable
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { basename } from 'node:path'

const [tag, file, nameArg] = process.argv.slice(2)
if (!tag || !file) { console.error('Usage: node scripts/upload-asset.mjs <tag> <file> [assetName]'); process.exit(2) }

const repo = process.env.GH_REPO || 'Minglink/Antigravity-jailbreak'
const token = process.env.GITHUB_TOKEN || execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim()
const name = nameArg || basename(file)
const api = (p) => `https://api.github.com/repos/${repo}${p}`
const H = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'agarmor-upload' }

// Get the release id
const rel = await (await fetch(api(`/releases/tags/${tag}`), { headers: H })).json()
if (!rel.id) { console.error('release not found: ' + tag); process.exit(1) }

// Delete an existing asset with the same name first (GitHub rejects duplicate names)
for (const a of rel.assets || []) {
  if (a.name === name) {
    await fetch(api(`/releases/assets/${a.id}`), { method: 'DELETE', headers: H })
    console.log('deleted old asset with the same name: ' + a.name)
  }
}

// Upload: encode name with encodeURIComponent -- the only correct way to encode UTF-8
const url = `https://uploads.github.com/repos/${repo}/releases/${rel.id}/assets?name=${encodeURIComponent(name)}`
console.log('request name: ' + name)
console.log('encoded: ' + encodeURIComponent(name))
const body = readFileSync(file)
const res = await fetch(url, { method: 'POST', headers: { ...H, 'Content-Type': 'application/zip' }, body })
const out = await res.json()
if (!res.ok) { console.error('upload failed ' + res.status + ': ' + JSON.stringify(out)); process.exit(1) }
console.log('stored on GitHub as: ' + out.name)
console.log('size: ' + Math.round(out.size / 1024) + 'KB')
console.log('direct link: ' + out.browser_download_url)
