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

/** The text files of a zip whose path `want` accepts, decoded as UTF-8. */
export async function readZipTexts(buf: ArrayBuffer, want: (path: string) => boolean): Promise<ZipText[]> {
  if (buf.byteLength > ZIP_MAX_BYTES) throw new Error('too large')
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
  const out: ZipText[] = []
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== 0x02014b50) break
    const flags = view.getUint16(p + 8, true)
    const method = view.getUint16(p + 10, true)
    const compSize = view.getUint32(p + 20, true)
    const size = view.getUint32(p + 24, true)
    const nameLen = view.getUint16(p + 28, true)
    const extraLen = view.getUint16(p + 30, true)
    const commentLen = view.getUint16(p + 32, true)
    const local = view.getUint32(p + 42, true)
    const path = utf8.decode(bytes.subarray(p + 46, p + 46 + nameLen)).replace(/\\/g, '/')
    p += 46 + nameLen + extraLen + commentLen
    if (path.endsWith('/') || flags & 1 || size > ENTRY_MAX_BYTES || (method !== 0 && method !== 8)) continue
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
