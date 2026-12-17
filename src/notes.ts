// Several research notes in one project, one per folder (a paper each, say). The project's own
// note lives in .rnote/ at the top (folder ''); each other note is a folder of the project with
// its own .rnote/, code and paper/, listed in the top folder's .rnote/notes.json. rnote.py treats
// a note's folder as its whole project: its versions keep and restore only that folder's code.
// Pure: the worker, the server helper, the panel and the note all read it.

export const NOTES_FILE = 'notes.json'
export const NOTES_SCHEMA = 'rnote.notes/1'
export const NOTES_MAX = 50

/** A note other than the top one, as the registry (and every note's file) lists it. */
export type NoteEntry = { dir: string; title: string; createdAt: string }

/** Folder names the notes may not use (tools and caches, not a note's home). */
const RESERVED = new Set(['.git', '.rnote', 'node_modules', '__pycache__', 'venv', '.venv', 'site-packages'])
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/

/** A note's folder as given (relative to the project, '/'-separated), or null when it can't be one:
 *  up to three plain names, no '.'/'..', nothing hidden. '' is the top note. */
export function cleanNoteDir(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const d = v.trim().replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+$/, '')
  if (!d) return ''
  const parts = d.split('/')
  if (parts.length > 3 || parts.some((p) => !SEGMENT.test(p) || RESERVED.has(p) || /\.\.|\.$/.test(p))) return null
  return parts.join('/')
}

/** The note's file, relative to the project. */
export function noteHubPath(dir: string): string {
  return dir ? `${dir}/.rnote/project.rnote` : '.rnote/project.rnote'
}

/** Why a new note can't go in `dir` (taken, inside another note, holding one), or ''. The top
 *  note may hold the others. */
export function noteDirProblem(dir: string, existing: string[]): '' | 'bad' | 'taken' | 'nested' {
  const d = cleanNoteDir(dir)
  if (!d) return 'bad'
  for (const e of existing) {
    if (!e) continue
    if (e === d) return 'taken'
    if (d.startsWith(e + '/') || e.startsWith(d + '/')) return 'nested'
  }
  return ''
}

/** A folder name for a new note: the title's latin letters and digits, else note-2, note-3... */
export function suggestNoteDir(title: string, existing: string[]): string {
  const taken = new Set(existing)
  const slug = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .split('-')
    .filter(Boolean)
    .slice(0, 5)
    .join('-')
    .slice(0, 40)
    .replace(/-+$/, '')
  const base = slug && slug.length >= 3 && SEGMENT.test(slug) ? slug : 'note'
  if (base !== 'note' && !taken.has(base)) return base
  for (let i = 2; i < 1000; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`
  return `${base}-${Date.now()}`
}

/** The registry's (or a note file's) list, cleaned: valid folders, each once, at most NOTES_MAX. */
export function normNotes(v: unknown): NoteEntry[] {
  const list = Array.isArray(v) ? v : v && typeof v === 'object' && Array.isArray((v as { notes?: unknown }).notes) ? (v as { notes: unknown[] }).notes : []
  const out: NoteEntry[] = []
  const seen = new Set<string>()
  for (const x of list) {
    if (!x || typeof x !== 'object') continue
    const o = x as Record<string, unknown>
    const dir = cleanNoteDir(o.dir)
    if (dir === null || seen.has(dir)) continue
    seen.add(dir)
    out.push({ dir, title: typeof o.title === 'string' ? o.title.trim().slice(0, 200) : '', createdAt: typeof o.createdAt === 'string' ? o.createdAt.slice(0, 40) : '' })
    if (out.length >= NOTES_MAX) break
  }
  return out
}

export function encodeNotes(notes: NoteEntry[]): string {
  return `${JSON.stringify({ schema: NOTES_SCHEMA, notes: notes.filter((n) => n.dir) }, null, 2)}\n`
}

/** How a note is named in lists: its title, else its folder, else "the project's note". */
export function noteLabel(n: { dir: string; title: string }, top: string): string {
  return n.title.trim() || n.dir || top
}
