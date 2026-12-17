// A version's code as it trained, read back from git by rnote.py code (project.rnote "codeView", one
// at a time), and the only arguments a request for it can turn into.
const VERSION_RE = /^v\d{3,6}$/

export const CODE_STATUSES = ['changed', 'added', 'removed', 'same'] as const
export type CodeStatus = (typeof CODE_STATUSES)[number]
/** Why a file's text is not shown: not text, over the size limits, or likely holding secrets. */
export const CODE_WHYS = ['binary', 'big', 'cut', 'secret'] as const
export type CodeWhy = (typeof CODE_WHYS)[number]
export type CodeFile = { path: string; status: CodeStatus; size: number; text?: string; patch?: string; why?: CodeWhy }
export type CodeView = {
  version: string
  /** The version it is compared with ('' for none). */
  base: string
  at: string
  files: CodeFile[]
  /** An open draft: the files as they were at `at`, not a kept copy. */
  draft?: true
  /** Files left out of the list. */
  more?: number
}
/** What to read: `base` left out means the version it came from, '' no comparison. `export` copies
 *  the code into .rnote/code/<version>/ instead. */
export type CodeAsk = { version: string; base?: string; export?: true }

const str = (v: unknown, cap: number): string => (typeof v === 'string' ? v.slice(0, cap) : '')

export function normCodeView(v: unknown): CodeView | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (!VERSION_RE.test(str(o.version, 10))) return null
  const files: CodeFile[] = []
  for (const x of Array.isArray(o.files) ? o.files.slice(0, 300) : []) {
    if (!x || typeof x !== 'object') continue
    const f = x as Record<string, unknown>
    const path = str(f.path, 1000)
    if (!path || !(CODE_STATUSES as readonly unknown[]).includes(f.status)) continue
    const file: CodeFile = { path, status: f.status as CodeStatus, size: typeof f.size === 'number' && f.size >= 0 ? f.size : 0 }
    if (typeof f.text === 'string') file.text = f.text
    if (typeof f.patch === 'string' && f.patch) file.patch = f.patch
    if ((CODE_WHYS as readonly unknown[]).includes(f.why)) file.why = f.why as CodeWhy
    files.push(file)
  }
  return {
    version: str(o.version, 10),
    base: VERSION_RE.test(str(o.base, 10)) ? str(o.base, 10) : '',
    at: str(o.at, 40),
    files,
    ...(o.draft === true ? { draft: true as const } : {}),
    ...(typeof o.more === 'number' && o.more > 0 ? { more: o.more } : {})
  }
}

export function cleanCodeAsk(v: unknown): CodeAsk | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (typeof o.version !== 'string' || !VERSION_RE.test(o.version)) return null
  if (o.export === true) return { version: o.version, export: true }
  if (o.base === undefined) return { version: o.version }
  return typeof o.base === 'string' && (o.base === '' || VERSION_RE.test(o.base)) ? { version: o.version, base: o.base } : null
}

export function codeArgs(a: CodeAsk): string[] {
  if (a.export) return ['code', a.version, '--export']
  return ['code', a.version, '--note', ...(a.base === undefined ? [] : [`--base=${a.base || 'none'}`])]
}

export type CodeLine = { kind: 'same' | 'add' | 'del' | 'gap'; old: number | null; now: number | null; text: string }

/** A unified diff's lines with their numbers on both sides; 'gap' lines stand between hunks. */
export function patchLines(patch: string): CodeLine[] {
  const out: CodeLine[] = []
  let old = 0
  let now = 0
  for (const line of patch.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(line)
    if (hunk) {
      old = Number(hunk[1])
      now = Number(hunk[2])
      out.push({ kind: 'gap', old: null, now: null, text: hunk[3] })
    } else if (line.startsWith('+')) out.push({ kind: 'add', old: null, now: now++, text: line.slice(1) })
    else if (line.startsWith('-')) out.push({ kind: 'del', old: old++, now: null, text: line.slice(1) })
    else if (line.startsWith(' ')) out.push({ kind: 'same', old: old++, now: now++, text: line.slice(1) })
    // "\ No newline at end of file" and the end of the text are no lines of the file
  }
  return out
}

/** The whole file, the lines the patch added marked; a new or removed file is all one kind. */
export function fileLines(f: CodeFile): CodeLine[] {
  if (f.text === undefined) return []
  const added = new Set(patchLines(f.patch ?? '').filter((l) => l.kind === 'add').map((l) => l.now))
  const text = f.text.replace(/\r?\n$/, '')
  return text.split('\n').map((line, i) => ({
    kind: f.status === 'removed' ? 'del' : f.status === 'added' || added.has(i + 1) ? 'add' : 'same',
    old: f.status === 'removed' ? i + 1 : null,
    now: f.status === 'removed' ? null : i + 1,
    text: line
  }))
}

export function fmtBytes(n: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024
    i++
  }
  return `${i && n < 10 ? n.toFixed(1) : Math.round(n)} ${units[i]}`
}
