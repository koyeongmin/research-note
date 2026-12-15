// Hyperparameters: the one config file (YAML or JSON) a training script reads them from, so a person
// can see and change them before a run. An edit changes only values, in place: comments, order and
// layout stay as written (a JSON file is written back with its own indentation).
//
// YAML is read as the plain subset configs use: nested `key: value` maps, inline lists, comments.
// What doesn't fit (block lists, multi-line strings, anchors) is shown but changed in the file only.

export type HpFormat = 'json' | 'yaml'
export type HpKind = 'number' | 'bool' | 'null' | 'string' | 'list' | 'other'
export type HpEntry = {
  /** Dotted path: `optim.lr`. */
  key: string
  /** As written (a string without its quotes). */
  value: string
  kind: HpKind
  /** The comment on its line (YAML), which says what it is. */
  comment: string
  editable: boolean
}
/** A config file as read: path relative to the project, text, mtime (ms); `auto` when found, not named in the note. */
export type HpFile = { file: string; text: string; mtime: number; auto: boolean }

export const HP_MAX_BYTES = 64 * 1024
export const HP_MAX_ENTRIES = 300
export const HP_VALUE_MAX = 2000
/** Where a config is looked for when the note names none, in this order (then any YAML/JSON in HP_DIRS). */
export const HP_CANDIDATES = [
  'config.yaml',
  'config.yml',
  'config.json',
  'hparams.yaml',
  'hparams.yml',
  'hparams.json',
  'params.yaml',
  'configs/config.yaml',
  'configs/train.yaml',
  'configs/default.yaml',
  'configs/base.yaml',
  'conf/config.yaml'
]
export const HP_DIRS = ['configs', 'config', 'conf']

export function hpFormat(file: string): HpFormat | null {
  const m = /\.(json|ya?ml)$/i.exec(file)
  return m ? (m[1].toLowerCase() === 'json' ? 'json' : 'yaml') : null
}

/** A config path as the note keeps it: relative, inside the project, a YAML or JSON file ('' when not). */
export function cleanHpPath(v: string): string {
  const p = v.trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '')
  if (!p || p.length > 300 || /[\0\n\r]/.test(p) || /^[/~]/.test(p) || /^[A-Za-z]:/.test(p)) return ''
  if (p.split('/').some((s) => s === '..' || s === '' || s === '.')) return ''
  return hpFormat(p) ? p : ''
}

export function normHpFile(v: unknown): HpFile | null {
  const o = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
  const file = typeof o.file === 'string' ? cleanHpPath(o.file) : ''
  const text = typeof o.text === 'string' ? o.text : ''
  if (!file || text.length > HP_MAX_BYTES) return null
  const mtime = typeof o.mtime === 'number' && Number.isFinite(o.mtime) ? o.mtime : 0
  return { file, text, mtime, auto: o.auto === true }
}

const NUMBER_RE = /^[-+]?(\d[\d_]*\.?\d*|\.\d+)([eE][-+]?\d+)?$|^[-+]?\.(inf|Inf|INF|nan|NaN|NAN)$/
const BOOL_RE = /^(true|false|True|False|TRUE|FALSE|yes|no|Yes|No|on|off|On|Off)$/
const NULL_RE = /^(null|Null|NULL|~)?$/

function kindOf(v: string): HpKind {
  if (NUMBER_RE.test(v)) return 'number'
  if (BOOL_RE.test(v)) return 'bool'
  if (NULL_RE.test(v)) return 'null'
  if (/^\[.*\]$/.test(v)) return 'list'
  if (/^\{.*\}$/.test(v)) return 'other'
  return 'string'
}

// ------------------------------------------------------------------ YAML

type Spot = { line: number; start: number; end: number; quote: '' | '"' | "'" }
type Parsed = { entries: HpEntry[]; spots: Map<string, Spot>; error?: string }

const KEY_RE = /^(\s*)([A-Za-z0-9_$][\w.$-]*|"[^"\n]*"|'[^'\n]*')\s*:(?=\s|$)/

/** Splits `value  # comment` (a # inside quotes, or not after a space, is part of the value). */
function splitComment(rest: string): [string, string] {
  let q = ''
  for (let i = 0; i < rest.length; i++) {
    const c = rest[i]
    if (q) {
      if (c === '\\' && q === '"') i++
      else if (c === q) q = ''
      continue
    }
    if ((c === '"' || c === "'") && !rest.slice(0, i).trim()) q = c
    else if (c === '#' && (i === 0 || /\s/.test(rest[i - 1]))) return [rest.slice(0, i).trimEnd(), rest.slice(i + 1).trim()]
  }
  return [rest.trimEnd(), '']
}

function unquote(v: string): { value: string; quote: '' | '"' | "'" } {
  if (v.length >= 2 && v[0] === '"' && v.endsWith('"')) {
    try {
      return { value: JSON.parse(v) as string, quote: '"' }
    } catch {
      return { value: v.slice(1, -1), quote: '"' }
    }
  }
  if (v.length >= 2 && v[0] === "'" && v.endsWith("'")) return { value: v.slice(1, -1).replace(/''/g, "'"), quote: "'" }
  return { value: v, quote: '' }
}

function parseYaml(text: string): Parsed {
  const lines = text.split('\n')
  const entries: HpEntry[] = []
  const spots = new Map<string, Spot>()
  const stack: { indent: number; key: string }[] = []
  // the last key with nothing after its colon: a map, a block list, or an empty value
  let open: { indent: number; key: string; line: number; start: number; comment: string; items: string[] | null; complex: boolean; children: boolean } | null = null
  let skipDeeper = -1
  const add = (e: HpEntry, spot?: Spot) => {
    if (entries.length >= HP_MAX_ENTRIES || spots.has(e.key) || entries.some((x) => x.key === e.key)) return
    entries.push(e)
    if (spot) spots.set(e.key, spot)
  }
  const close = () => {
    if (!open) return
    if (open.items) {
      add({ key: open.key, value: open.complex ? '' : `[${open.items.join(', ')}]`, kind: open.complex ? 'other' : 'list', comment: open.comment, editable: false })
      const i = stack.findIndex((s) => s.key === open!.key.split('.').pop() && s.indent === open!.indent)
      if (i >= 0) stack.splice(i)
    } else if (!open.children) add({ key: open.key, value: '', kind: 'null', comment: open.comment, editable: true }, { line: open.line, start: open.start, end: open.start, quote: '' })
    open = null
  }
  for (let n = 0; n < lines.length; n++) {
    const raw = lines[n].replace(/\r$/, '')
    if (!raw.trim() || /^\s*#/.test(raw) || /^(---|\.\.\.)(\s|$)/.test(raw)) continue
    if (/^\s*%/.test(raw) && !stack.length) continue
    const indent = raw.length - raw.trimStart().length
    if (skipDeeper >= 0) {
      if (indent > skipDeeper) continue
      skipDeeper = -1
    }
    const dash = /^(\s*)-(\s|$)/.exec(raw)
    if (dash) {
      if (open && indent >= open.indent && !open.children) {
        open.items ??= []
        const [item] = splitComment(raw.slice(dash[0].length))
        if (!item || KEY_RE.test(' ' + item) || /^[[{|>&*!]/.test(item)) open.complex = true
        else open.items.push(item)
        skipDeeper = indent
        continue
      }
      skipDeeper = indent // a list we don't follow (a list at the top, a list of maps)
      continue
    }
    const m = KEY_RE.exec(raw)
    if (!m) {
      close()
      continue
    }
    if (open && indent > open.indent && !open.items) open.children = true
    close()
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop()
    const key = unquote(m[2]).value
    const path = [...stack.map((s) => s.key), key].join('.')
    const after = m[0].length
    const [written, comment] = splitComment(raw.slice(after))
    const value = written.trim()
    if (!value) {
      stack.push({ indent, key })
      open = { indent, key: path, line: n, start: after, comment, items: null, complex: false, children: false }
      continue
    }
    const start = after + (raw.slice(after).length - raw.slice(after).trimStart().length)
    const spot: Spot = { line: n, start, end: start + value.length, quote: '' }
    if (/^[|>][-+0-9]*$/.test(value)) {
      add({ key: path, value: '', kind: 'other', comment, editable: false })
      skipDeeper = indent
      continue
    }
    if (/^[&*!]/.test(value) || (/^[[{]/.test(value) && !/[\]}]$/.test(value))) {
      add({ key: path, value, kind: 'other', comment, editable: false })
      if (/^[[{]/.test(value)) skipDeeper = indent
      continue
    }
    const u = unquote(value)
    spot.quote = u.quote
    add({ key: path, value: u.value, kind: u.quote ? 'string' : kindOf(value), comment, editable: true }, spot)
  }
  close()
  return { entries, spots }
}

/** A value as YAML writes it, keeping the old quoting when there was one. */
function yamlValue(input: string, old: Spot): string {
  const v = input.trim()
  if (old.quote === "'") return `'${v.replace(/'/g, "''")}'`
  if (old.quote === '"') return JSON.stringify(v)
  if (!v) return 'null'
  if (/^\[[^\n#]*\]$/.test(v) || /^\{[^\n#]*\}$/.test(v)) return v
  if (/^[A-Za-z0-9_.+\-/()=,][A-Za-z0-9_.+\-/()=, ]*$/.test(v) && !/\s$/.test(v)) return v
  return JSON.stringify(v)
}

// ------------------------------------------------------------------ JSON

function isMap(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function parseJson(text: string): Parsed {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch (e) {
    return { entries: [], spots: new Map(), error: e instanceof Error ? e.message : String(e) }
  }
  if (!isMap(data)) return { entries: [], spots: new Map(), error: 'not an object' }
  const entries: HpEntry[] = []
  const walk = (o: Record<string, unknown>, prefix: string) => {
    for (const [k, v] of Object.entries(o)) {
      if (entries.length >= HP_MAX_ENTRIES) return
      const key = prefix + k
      if (isMap(v) && Object.keys(v).length) walk(v, key + '.')
      else if (typeof v === 'string') entries.push({ key, value: v, kind: 'string', comment: '', editable: true })
      else if (typeof v === 'number') entries.push({ key, value: String(v), kind: 'number', comment: '', editable: true })
      else if (typeof v === 'boolean') entries.push({ key, value: String(v), kind: 'bool', comment: '', editable: true })
      else if (v === null) entries.push({ key, value: 'null', kind: 'null', comment: '', editable: true })
      else if (Array.isArray(v)) entries.push({ key, value: stringify(v, '  ', ''), kind: 'list', comment: '', editable: true })
      else entries.push({ key, value: JSON.stringify(v), kind: 'other', comment: '', editable: false })
    }
  }
  walk(data, '')
  return { entries, spots: new Map() }
}

/** JSON.stringify with the given indent, but a list of plain values on one line, as people write it. */
function stringify(v: unknown, indent: string, at: string): string {
  if (Array.isArray(v)) {
    if (v.every((x) => x === null || typeof x !== 'object')) return `[${v.map((x) => JSON.stringify(x) ?? 'null').join(', ')}]`
    if (!v.length) return '[]'
    return `[\n${v.map((x) => at + indent + stringify(x, indent, at + indent)).join(',\n')}\n${at}]`
  }
  if (isMap(v)) {
    const keys = Object.keys(v)
    if (!keys.length) return '{}'
    return `{\n${keys.map((k) => `${at + indent}${JSON.stringify(k)}: ${stringify(v[k], indent, at + indent)}`).join(',\n')}\n${at}}`
  }
  return JSON.stringify(v) ?? 'null'
}

/** A typed value for JSON: a string stays a string; else JSON if it parses (numbers like .5 too). */
function jsonValue(input: string, kind: HpKind): unknown {
  const v = input.trim()
  if (kind === 'string') return input
  if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(v)) return Number(v)
  try {
    return JSON.parse(v)
  } catch {
    if (kind === 'list') throw new Error('list')
    return input
  }
}

// ------------------------------------------------------------------ both

export function parseHparams(text: string, format: HpFormat): { entries: HpEntry[]; error?: string } {
  const p = format === 'json' ? parseJson(text) : parseYaml(text)
  return p.error ? { entries: p.entries, error: p.error } : { entries: p.entries }
}

/**
 * The file's text with these values changed (key → value as typed). Keys it can't change (not in
 * the file, not editable, a value with a line break, a list that isn't one) come back in `bad`.
 */
export function applyHparams(text: string, format: HpFormat, edits: Record<string, string>): { text: string; bad: string[] } {
  const bad: string[] = []
  if (format === 'json') {
    let data: unknown
    try {
      data = JSON.parse(text)
    } catch {
      return { text, bad: Object.keys(edits) }
    }
    const byKey = new Map(parseJson(text).entries.map((e) => [e.key, e]))
    for (const [key, value] of Object.entries(edits)) {
      const e = byKey.get(key)
      if (!e || !e.editable || /[\n\r]/.test(value) || value.length > HP_VALUE_MAX) {
        bad.push(key)
        continue
      }
      let parsed: unknown
      try {
        parsed = jsonValue(value, e.kind)
      } catch {
        bad.push(key)
        continue
      }
      // walk the dotted path through the maps (a key may hold a dot itself: try the longest first)
      let o = data as Record<string, unknown>
      let rest = key
      while (!(rest in o)) {
        const head = Object.keys(o).filter((k) => isMap(o[k]) && rest.startsWith(k + '.')).sort((a, b) => b.length - a.length)[0]
        if (head === undefined) break
        o = o[head] as Record<string, unknown>
        rest = rest.slice(head.length + 1)
      }
      if (rest in o) o[rest] = parsed
      else bad.push(key)
    }
    const indent = /\n([ \t]+)"/.exec(text)?.[1] ?? '  '
    return { text: stringify(data, indent, '') + (text.endsWith('\n') ? '\n' : ''), bad }
  }
  const parsed = parseYaml(text)
  const lines = text.split('\n')
  const byLine = new Map<number, { spot: Spot; value: string }[]>()
  for (const [key, value] of Object.entries(edits)) {
    const spot = parsed.spots.get(key)
    const e = parsed.entries.find((x) => x.key === key)
    if (!spot || !e?.editable || /[\n\r]/.test(value) || value.length > HP_VALUE_MAX) {
      bad.push(key)
      continue
    }
    let v = yamlValue(value, spot)
    if (spot.start === spot.end) v = ' ' + v // `key:` had no value
    byLine.set(spot.line, [...(byLine.get(spot.line) ?? []), { spot, value: v }])
  }
  for (const [n, list] of byLine) {
    let line = lines[n]
    for (const { spot, value } of list.sort((a, b) => b.spot.start - a.spot.start)) line = line.slice(0, spot.start) + value + line.slice(spot.end)
    lines[n] = line
  }
  return { text: lines.join('\n'), bad }
}

/** Whether `a` and `b` are the same value as typed in a form (1e-3 and 0.001 aren't: what's written counts). */
export function hpChanged(entry: HpEntry, typed: string): boolean {
  return typed.trim() !== entry.value.trim()
}
