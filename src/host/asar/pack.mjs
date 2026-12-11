// app.asar repack: unpacked nodes are carried over as-is, offsets are allocated only for bodies, and integrity is recomputed for changed files.
//
// Iron rules (review S1/S2):
//  - always start from the original; never repack an already repacked artifact
//  - unpacked entries get no offset and their payload is not copied (payload stays in app.asar.unpacked/)
//  - after writing, the four host checks in verify must pass, otherwise nothing is written to disk
import { createHash } from 'node:crypto'
import { AsarError } from './read.mjs'

const ALIGN = 4
const align4 = (n) => Math.ceil(n / ALIGN) * ALIGN

/** Per-block integrity (reusing the original blockSize) -- higher fidelity than dropping the whole block */
export function integrityOf(data, blockSize = 4194304) {
  const bs = blockSize > 0 ? blockSize : 4194304
  const blocks = []
  for (let i = 0; i < data.length; i += bs) {
    blocks.push(createHash('sha256').update(data.subarray(i, i + bs)).digest('hex'))
  }
  if (!blocks.length) blocks.push(createHash('sha256').update(Buffer.alloc(0)).digest('hex'))
  return {
    algorithm: 'SHA256',
    hash: createHash('sha256').update(data).digest('hex'),
    blockSize: bs,
    blocks,
  }
}

/** Rebuild the tree from the entry table. overrides: path -> Buffer (rewritten content) */
export function buildTree(asar, overrides = new Map()) {
  const tree = { files: {} }
  const placed = []
  const paths = asar.entries.map((e) => e.path).sort()

  for (const path of paths) {
    const e = asar.entries.find((x) => x.path === path)
    const parts = path.split('/').filter(Boolean)
    let dir = tree
    for (let i = 0; i < parts.length - 1; i++) {
      dir.files[parts[i]] ||= { files: {} }
      dir = dir.files[parts[i]]
    }
    const leaf = parts[parts.length - 1]

    if (e.unpacked) {
      // Carried over as-is: keep only size / unpacked / integrity
      dir.files[leaf] = e.integrity
        ? { size: e.size, unpacked: true, integrity: e.integrity }
        : { size: e.size, unpacked: true }
      continue
    }

    const body = overrides.has(path) ? overrides.get(path) : readBody(asar, e)
    const node = { size: body.length }
    // integrity fidelity: recompute changed files with the original blockSize, carry unchanged ones over as-is
    if (overrides.has(path)) node.integrity = integrityOf(body, e.integrity?.blockSize)
    else if (e.integrity) node.integrity = e.integrity
    dir.files[leaf] = node
    placed.push({ leaf: node, body })
  }
  return { tree, placed }
}

function readBody(asar, e) {
  const start = asar.dataStart + e.offset
  return asar.buf.subarray(start, start + e.size)
}

/** Pack: returns a Buffer. placed order is the data-segment order (already sorted by path) */
export function packAsar(asar, overrides = new Map()) {
  const { tree, placed } = buildTree(asar, overrides)
  let cursor = 0
  for (const p of placed) {
    cursor = align4(cursor)
    p.leaf.offset = String(cursor)
    cursor += p.body.length
  }
  const json = JSON.stringify(tree)
  const jsonLen = Buffer.byteLength(json)
  const payloadAligned = align4(4 + jsonLen)
  const headerTotal = payloadAligned + 4
  const dataStart = 8 + headerTotal
  const total = align4(dataStart + cursor)
  const out = Buffer.alloc(total, 0)
  out.writeUInt32LE(4, 0)
  out.writeUInt32LE(headerTotal, 4)
  out.writeUInt32LE(payloadAligned, 8)
  out.writeUInt32LE(jsonLen, 12)
  out.write(json, 16, 'utf8')
  let c = 0
  for (const p of placed) {
    c = align4(c)
    p.body.copy(out, dataStart + c)
    c += p.body.length
  }
  return { buf: out, packedCount: placed.length, unpackedCount: asar.unpacked.length, dataStart }
}

export function assertCanPack(asar) {
  if (!asar?.header || !asar?.entries?.length) throw new AsarError('nothing-to-pack')
  if (asar.unpacked.some((e) => e.offset !== null)) throw new AsarError('unpacked-has-offset')
}
