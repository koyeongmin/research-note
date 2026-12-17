// A small zip reader for skill bundles dropped on the hub: lists the entries and inflates the text
// files with the platform's DecompressionStream (Chromium and Node both have it). Encrypted
// entries, zip64 archives and other methods than stored/deflate are skipped, never an error.

export type ZipText = { path: string; text: string }

export const ZIP_MAX_BYTES = 5 * 1024 * 1024
const ENTRY_MAX_BYTES = 1024 * 1024
const ENTRIES_MAX = 500

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** Bigger bounds for a caller that reads documents (Word files carry their pictures). */
export type ZipLimits = { maxBytes?: number; entryMax?: number }

type Entry = { path: string; flags: number; method: number; compSize: number; size: number; local: number; symlink: boolean }

/** The central directory: every entry of the zip (up to ENTRIES_MAX), folders included. */
function entries(buf: ArrayBuffer, limits: ZipLimits = {}): Entry[] {
  if (buf.byteLength > (limits.maxBytes ?? ZIP_MAX_BYTES)) throw new Error('too large')
  const bytes = new Uint8Array(buf)
  const view = new DataView(buf)
  // the end-of-central-directory record sits in the last 64 KiB (after an optional comment)
  let eocd = -1
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('not a zip file')
  const count = Math.min(view.getUint16(eocd + 10, true), ENTRIES_MAX)
  let p = view.getUint32(eocd + 16, true)
  const utf8 = new TextDecoder('utf-8', { fatal: false })
  const out: Entry[] = []
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== 0x02014b50) break
    const nameLen = view.getUint16(p + 28, true)
    const extraLen = view.getUint16(p + 30, true)
    const commentLen = view.getUint16(p + 32, true)
    // made on unix (high byte 3) with a symbolic-link mode
    const symlink = view.getUint8(p + 5) === 3 && ((view.getUint32(p + 38, true) >>> 16) & 0o170000) === 0o120000
    out.push({
      path: utf8.decode(bytes.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, '/'),
      flags: view.getUint16(p + 8, true),
      method: view.getUint16(p + 10, true),
      compSize: view.getUint32(p + 20, true),
      size: view.getUint32(p + 24, true),
      local: view.getUint32(p + 42, true),
      symlink
    })
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

/** The files a zip holds (no folders, no links), with their unpacked sizes. */
export function listZip(buf: ArrayBuffer, limits: ZipLimits = {}): { path: string; size: number }[] {
  return entries(buf, limits).filter((e) => !e.path.endsWith('/') && !e.symlink).map((e) => ({ path: e.path, size: e.size }))
}

/** The text files of a zip whose path `want` accepts, decoded as UTF-8. */
export async function readZipTexts(buf: ArrayBuffer, want: (path: string) => boolean, limits: ZipLimits = {}): Promise<ZipText[]> {
  const list = entries(buf, limits)
  const entryMax = limits.entryMax ?? ENTRY_MAX_BYTES
  const bytes = new Uint8Array(buf)
  const view = new DataView(buf)
  const utf8 = new TextDecoder('utf-8', { fatal: false })
  const out: ZipText[] = []
  for (const { path, flags, method, compSize, size, local, symlink } of list) {
    if (path.endsWith('/') || symlink || flags & 1 || size > entryMax || (method !== 0 && method !== 8)) continue
    if (path.split('/').includes('..') || !want(path)) continue
    if (local + 30 > bytes.length || view.getUint32(local, true) !== 0x04034b50) continue
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    const raw = bytes.subarray(start, start + compSize)
    try {
      const data = method === 0 ? raw : await inflateRaw(raw)
      out.push({ path, text: utf8.decode(data) })
    } catch {
      // a damaged entry is left out
    }
  }
  return out
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(data: Uint8Array): number {
  let c = 0xffffffff
  for (const b of data) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** A zip of text files, stored without compression (small skill bundles to download). */
export function writeZip(files: ZipText[]): ArrayBuffer {
  const enc = new TextEncoder()
  const entries = files.map((f) => ({ name: enc.encode(f.path), data: enc.encode(f.text) }))
  const size = entries.reduce((n, e) => n + 30 + e.name.length + e.data.length + 46 + e.name.length, 22)
  const buf = new ArrayBuffer(size)
  const bytes = new Uint8Array(buf)
  const view = new DataView(buf)
  let p = 0
  const offsets: number[] = []
  const crcs: number[] = []
  for (const e of entries) {
    const crc = crc32(e.data)
    offsets.push(p)
    crcs.push(crc)
    view.setUint32(p, 0x04034b50, true)
    view.setUint16(p + 4, 20, true)
    view.setUint16(p + 6, 0x0800, true) // UTF-8 names
    view.setUint16(p + 8, 0, true) // stored
    view.setUint32(p + 14, crc, true)
    view.setUint32(p + 18, e.data.length, true)
    view.setUint32(p + 22, e.data.length, true)
    view.setUint16(p + 26, e.name.length, true)
    bytes.set(e.name, p + 30)
    bytes.set(e.data, p + 30 + e.name.length)
    p += 30 + e.name.length + e.data.length
  }
  const dir = p
  entries.forEach((e, i) => {
    view.setUint32(p, 0x02014b50, true)
    view.setUint16(p + 4, 20, true)
    view.setUint16(p + 6, 20, true)
    view.setUint16(p + 8, 0x0800, true)
    view.setUint16(p + 10, 0, true)
    view.setUint32(p + 16, crcs[i], true)
    view.setUint32(p + 20, e.data.length, true)
    view.setUint32(p + 24, e.data.length, true)
    view.setUint16(p + 28, e.name.length, true)
    view.setUint32(p + 42, offsets[i], true)
    bytes.set(e.name, p + 46)
    p += 46 + e.name.length
  })
  view.setUint32(p, 0x06054b50, true)
  view.setUint16(p + 8, entries.length, true)
  view.setUint16(p + 10, entries.length, true)
  view.setUint32(p + 12, p - dir, true)
  view.setUint32(p + 16, dir, true)
  return buf
}
