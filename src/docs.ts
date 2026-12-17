// Design documents: files the researcher brings from outside (a design brief written with another
// AI, an earlier grant proposal, lab notes) that the experiment design should start from. The note
// keeps each one's text (Markdown and plain text as they are; Word, HWPX and PowerPoint as text
// read out of the file), and a PDF as the file itself until the machine with the project writes
// it into .rnote/docs/ (the server helper, the worker, or rnote.py when the agent first reads it).
// The agent reads them with `rnote.py docs <id>`; the prompts say which ones to design from.
// Pure: the note, the worker, the helper and the tests share it.

export type DocKind = 'text' | 'docx' | 'hwpx' | 'pptx' | 'pdf'

export type DesignDoc = {
  id: string
  /** The file's name as uploaded. */
  name: string
  kind: DocKind
  /** The file's size in bytes. */
  size: number
  addedAt: string
  /** What it is, in the researcher's words (optional). */
  note: string
  /** The AI designs from it; off keeps it in the note without steering the design. */
  use: boolean
  /** The document's text (none for a PDF: rnote.py reads it on the project's machine). */
  text: string
  /** A PDF waiting to be written into the project (base64); '' once it is there. */
  data: string
  /** Where it is in the note's folder once written (.rnote/docs/...). */
  file: string
}

export const DOCS_MAX = 12
/** A document's text kept in the note; past this it is cut (the agent is told). */
export const DOC_TEXT_MAX = 300_000
/** All documents' text together, so the note file stays workable. */
export const DOCS_TEXT_TOTAL_MAX = 1_200_000
/** A PDF rides in the note file until the project's machine writes it out. */
export const DOC_PDF_MAX = 8 * 1024 * 1024
/** Word, HWPX and PowerPoint files are read here; their pictures make them big. */
export const DOC_OFFICE_MAX = 30 * 1024 * 1024
export const DOC_TEXT_FILE_MAX = 2 * 1024 * 1024
export const DOC_ID_RE = /^d-[a-z0-9]{4,16}$/

const TEXT_EXT = /\.(md|markdown|txt|text|rst|tex|org|ya?ml|json|csv|tsv)$/i

/** What kind of document a file name is, 'old' for a format to save again first (HWP, DOC,
 *  PPT), or null for one that isn't a document. */
export function docKind(name: string): DocKind | 'old' | null {
  if (TEXT_EXT.test(name)) return 'text'
  if (/\.docx$/i.test(name)) return 'docx'
  if (/\.hwpx$/i.test(name)) return 'hwpx'
  if (/\.pptx$/i.test(name)) return 'pptx'
  if (/\.pdf$/i.test(name)) return 'pdf'
  if (/\.(hwp|doc|ppt|rtf|odt)$/i.test(name)) return 'old'
  return null
}

/** The zip member(s) holding an office file's text, in reading order. */
export function officeParts(kind: 'docx' | 'hwpx' | 'pptx', paths: string[]): string[] {
  const num = (p: string) => Number(/(\d+)\.xml$/.exec(p)?.[1] ?? 0)
  if (kind === 'docx') return paths.filter((p) => p === 'word/document.xml')
  if (kind === 'hwpx') return paths.filter((p) => /^Contents\/section\d+\.xml$/i.test(p)).sort((a, b) => num(a) - num(b))
  return paths.filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p)).sort((a, b) => num(a) - num(b))
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: ' ' }

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ''
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })
}

/** The text of an office file's XML part: paragraphs as lines, tabs and table cells as tabs. */
export function officeText(xml: string, kind: 'docx' | 'hwpx' | 'pptx'): string {
  const ns = kind === 'docx' ? 'w' : kind === 'hwpx' ? 'hp' : 'a'
  const re = new RegExp(`<${ns}:t(?:\\s[^>]*)?>([\\s\\S]*?)</${ns}:t>|<${ns}:(tab|br|cr|lineBreak)\\b[^>]*/>|</${ns}:(p|tc)>`, 'g')
  let out = ''
  for (const m of xml.matchAll(re)) {
    if (m[1] !== undefined) out += decodeEntities(m[1].replace(/<[A-Za-z]+:tab\b[^>]*\/>/g, '\t').replace(/<[^>]+>/g, ''))
    else if (m[2]) out += m[2] === 'tab' ? '\t' : '\n'
    else out += m[3] === 'p' ? '\n' : '\t'
  }
  return tidyText(out)
}

/** Trailing spaces off, no more than one empty line in a row. */
export function tidyText(s: string): string {
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** A text file's text: UTF-8, else (many broken characters) the Korean legacy encoding. */
export function decodeText(bytes: Uint8Array): string {
  const start = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(start))
  const broken = (utf8.match(/�/g) ?? []).length
  if (broken > 3 && broken > utf8.length / 200) {
    try {
      return new TextDecoder('euc-kr', { fatal: false }).decode(bytes)
    } catch {
      // no legacy decoder here: keep what UTF-8 gave
    }
  }
  return utf8
}

export function newDocId(): string {
  return `d-${Math.random().toString(36).slice(2, 10).padEnd(6, '0')}`
}

/** A document as the file holds it, cleaned; null when it isn't one. */
export function normDoc(v: unknown): DesignDoc | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const s = (x: unknown) => (typeof x === 'string' ? x : '')
  const id = s(o.id)
  const name = s(o.name).trim().slice(0, 200)
  if (!DOC_ID_RE.test(id) || !name) return null
  const kind: DocKind = (['text', 'docx', 'hwpx', 'pptx', 'pdf'] as const).includes(o.kind as DocKind) ? (o.kind as DocKind) : 'text'
  const data = kind === 'pdf' && s(o.data).length <= Math.ceil(DOC_PDF_MAX / 3) * 4 + 4 ? s(o.data) : ''
  const file = s(o.file)
  return {
    id,
    name,
    kind,
    size: typeof o.size === 'number' && Number.isFinite(o.size) && o.size >= 0 ? Math.round(o.size) : 0,
    addedAt: s(o.addedAt).slice(0, 40),
    note: s(o.note).slice(0, 2000),
    use: o.use !== false,
    text: s(o.text).slice(0, DOC_TEXT_MAX),
    data,
    // only a path rnote.py or the helper would write
    file: /^\.rnote\/docs\/[A-Za-z0-9._()\-가-힣]{1,200}$/.test(file) && !file.includes('..') ? file : ''
  }
}

export function normDocs(v: unknown): DesignDoc[] {
  const out: DesignDoc[] = []
  const seen = new Set<string>()
  let total = 0
  for (const x of Array.isArray(v) ? v : []) {
    const d = normDoc(x)
    if (!d || seen.has(d.id)) continue
    if (total + d.text.length > DOCS_TEXT_TOTAL_MAX) d.text = d.text.slice(0, Math.max(0, DOCS_TEXT_TOTAL_MAX - total))
    total += d.text.length
    seen.add(d.id)
    out.push(d)
    if (out.length >= DOCS_MAX) break
  }
  return out
}

/** The file entry: empty optional fields left out; the PDF's data last (one long line). */
export function encodeDoc(d: DesignDoc): Record<string, unknown> {
  const { text, data, file, note, use, ...rest } = d
  return { ...rest, ...(use ? {} : { use: false }), ...(note ? { note } : {}), ...(file ? { file } : {}), ...(text ? { text } : {}), ...(data ? { data } : {}) }
}

/** The documents the AI designs from. */
export function docsInUse(docs: DesignDoc[]): DesignDoc[] {
  return docs.filter((d) => d.use)
}

/** A safe file name for a document in .rnote/docs/ (its id first, so two never clash). */
export function docFileName(d: Pick<DesignDoc, 'id' | 'name'>): string {
  const base = d.name.split(/[\\/]/).pop() ?? 'doc'
  const clean = base.replace(/[^A-Za-z0-9._()\-가-힣]/g, '_').replace(/\.{2,}/g, '.').replace(/^[.\s]+/, '').slice(-120) || 'doc'
  return `${d.id}-${clean}`
}
