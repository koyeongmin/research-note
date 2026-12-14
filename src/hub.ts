// The research hub: one file per project, .rnote/project.rnote, that the hub editor shows and
// edits. It holds what people and agents write while designing the research (question, ideas,
// plan, references); later stages (analysis, paper) will add their own sections. Agents edit
// the same JSON file directly, so everything here must tolerate hand-written, partial input:
// normalizeHub() turns any JSON into a complete Hub, and mergeHub() reconciles an outside write
// (an agent, git, another editor) with unsaved edits in the tab.

import { encodeModelList, normModelList, type ModelOption } from './models'

export const HUB_SCHEMA = 'rnote.project/1'
export const HUB_FILE = 'project.rnote'

export const IDEA_STATUSES = ['new', 'adopted', 'hold', 'dropped'] as const
export type IdeaStatus = (typeof IDEA_STATUSES)[number]

export type Idea = { id: string; text: string; status: IdeaStatus; author: string; note: string; createdAt: string }
export type Reference = { id: string; title: string; url: string; note: string; author: string }

/** Free-text fields of the design stage, in the order the screen shows them. */
export const DESIGN_FIELDS = [
  'question',
  'goal',
  'success',
  'background',
  'hypothesis',
  'variables',
  'baseline',
  'metrics',
  'data',
  'plan',
  'resources',
  'risks'
] as const
export type DesignField = (typeof DESIGN_FIELDS)[number]

/** How the design screen groups the fields (ideas and references are their own sections). */
export const DESIGN_SECTIONS: { id: 'question' | 'ideas' | 'plan' | 'refs'; fields: DesignField[] }[] = [
  { id: 'question', fields: ['question', 'goal', 'success'] },
  { id: 'ideas', fields: [] },
  { id: 'plan', fields: ['hypothesis', 'variables', 'baseline', 'metrics', 'data', 'plan', 'resources', 'risks'] },
  { id: 'refs', fields: ['background'] }
]

export type Design = Record<DesignField, string> & { ideas: Idea[]; references: Reference[] }

/**
 * The server helper: the same plugin installed on the Orca server that holds the project. A PC
 * client's plugin can't start agents there, so the hub queues a request in this file and the
 * helper (watching the file on the server) launches the agent and marks the request.
 */
export const HELPER_PROTOCOL = 1
/** A queued request runs only if made this recently (an old one pulled in by git never runs). */
export const REQUEST_MAX_AGE_MS = 10 * 60 * 1000
export const REQUEST_MAX_SKEW_MS = 2 * 60 * 1000

export const REQUEST_STATUSES = ['pending', 'sent', 'failed', 'expired'] as const
export type RequestStatus = (typeof REQUEST_STATUSES)[number]
export type AgentRequest = {
  id: string
  agent: string
  /** Emptied once the helper has handled it, to keep the file small. */
  prompt: string
  status: RequestStatus
  createdAt: string
  /** Must equal the helper's current nonce (which changes after every use). */
  nonce: string
  handledAt: string
  error: string
  /** Model and reasoning effort to run with; absent means the CLI's own setting. */
  model?: string
  effort?: string
}
export type HelperInfo = {
  protocol: number
  version: string
  nonce: string
  seenAt: string
  /** Codex's model list on the server, so the PC can offer the models the server really has. */
  codexModels?: ModelOption[]
}

export type Hub = {
  schema: typeof HUB_SCHEMA
  title: string
  /** Title ideas an agent suggested; the person picks one (it becomes `title`) or clears them. */
  titleCandidates: string[]
  createdAt: string
  design: Design
  /** Which agent last wrote a field (`design.question` → 'claude'); cleared when a person edits it. */
  filledBy: Record<string, string>
  /** Agent requests queued for the server helper. */
  requests: AgentRequest[]
  /** Written by the server helper when it watches this file; null when none has. */
  helper: HelperInfo | null
  /** Keys this version doesn't know, kept so an older plugin never drops a newer one's data. */
  extra: Record<string, unknown>
}

const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

function normIdea(v: unknown, i: number): Idea | null {
  const o = typeof v === 'string' ? { text: v } : obj(v)
  const text = str(o.text ?? o.title ?? o.idea)
  if (!text.trim()) return null
  const status = IDEA_STATUSES.includes(o.status as IdeaStatus) ? (o.status as IdeaStatus) : 'new'
  return { id: str(o.id) || `i-${i}`, text, status, author: str(o.author) || 'me', note: str(o.note ?? o.comment), createdAt: str(o.createdAt) }
}

function normRef(v: unknown, i: number): Reference | null {
  const o = typeof v === 'string' ? { title: v } : obj(v)
  const title = str(o.title ?? o.name)
  const url = str(o.url ?? o.link)
  if (!title.trim() && !url.trim()) return null
  return { id: str(o.id) || `r-${i}`, title, url, note: str(o.note ?? o.summary), author: str(o.author) || 'me' }
}

function normRequest(v: unknown, i: number): AgentRequest | null {
  const o = obj(v)
  if (!str(o.agent)) return null
  const status = REQUEST_STATUSES.includes(o.status as RequestStatus) ? (o.status as RequestStatus) : 'pending'
  const r: AgentRequest = { id: str(o.id) || `q-${i}`, agent: str(o.agent), prompt: str(o.prompt), status, createdAt: str(o.createdAt), nonce: str(o.nonce), handledAt: str(o.handledAt), error: str(o.error) }
  if (str(o.model)) r.model = str(o.model)
  if (str(o.effort)) r.effort = str(o.effort)
  return r
}

function normHelper(v: unknown): HelperInfo | null {
  const o = obj(v)
  const protocol = typeof o.protocol === 'number' ? o.protocol : 0
  if (!protocol) return null
  const info: HelperInfo = { protocol, version: str(o.version), nonce: str(o.nonce), seenAt: str(o.seenAt) }
  const models = normModelList(o.codexModels)
  if (models.length) info.codexModels = models
  return info
}

function uniqueIds<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>()
  return items.map((it, i) => {
    let id = it.id
    while (seen.has(id)) id = `${it.id}-${i}`
    seen.add(id)
    return id === it.id ? it : { ...it, id }
  })
}

export function emptyHub(createdAt = new Date().toISOString()): Hub {
  const design = Object.fromEntries(DESIGN_FIELDS.map((f) => [f, ''])) as Record<DesignField, string>
  return { schema: HUB_SCHEMA, title: '', titleCandidates: [], createdAt, design: { ...design, ideas: [], references: [] }, filledBy: {}, requests: [], helper: null, extra: {} }
}

/** Any JSON (or text) to a complete Hub; never throws. */
export function normalizeHub(input: unknown): Hub {
  let raw = input
  if (typeof raw === 'string') {
    try {
      raw = raw.trim() ? JSON.parse(raw) : {}
    } catch {
      raw = {}
    }
  }
  const o = obj(raw)
  const hub = emptyHub(str(o.createdAt))
  hub.title = str(o.title)
  hub.titleCandidates = (Array.isArray(o.titleCandidates) ? o.titleCandidates : [])
    .map((v) => (typeof v === 'string' ? v : str(obj(v).text ?? obj(v).title)).trim())
    .filter((v, i, all) => v && all.indexOf(v) === i)
  const d = obj(o.design)
  for (const f of DESIGN_FIELDS) hub.design[f] = str(d[f])
  hub.design.ideas = uniqueIds((Array.isArray(d.ideas) ? d.ideas : []).map(normIdea).filter((x): x is Idea => !!x))
  hub.design.references = uniqueIds((Array.isArray(d.references) ? d.references : []).map(normRef).filter((x): x is Reference => !!x))
  for (const [k, v] of Object.entries(obj(o.filledBy))) if (typeof v === 'string' && v) hub.filledBy[k] = v
  hub.requests = uniqueIds((Array.isArray(o.requests) ? o.requests : []).map(normRequest).filter((x): x is AgentRequest => !!x))
  hub.helper = normHelper(o.helper)
  for (const [k, v] of Object.entries(o)) if (!['schema', 'title', 'titleCandidates', 'createdAt', 'design', 'filledBy', 'requests', 'helper'].includes(k)) hub.extra[k] = v
  // unknown design keys survive too
  const knownDesign = new Set<string>([...DESIGN_FIELDS, 'ideas', 'references'])
  const extraDesign = Object.fromEntries(Object.entries(d).filter(([k]) => !knownDesign.has(k)))
  if (Object.keys(extraDesign).length) hub.extra.__design = extraDesign
  return hub
}

/** The file text: stable key order and indentation so agents and git diffs read it easily. */
export function encodeHub(hub: Hub): string {
  const { __design, ...extra } = hub.extra as Record<string, unknown>
  const design: Record<string, unknown> = { ...hub.design, ...(obj(__design)) }
  const tail: Record<string, unknown> = {}
  if (hub.requests.length) tail.requests = hub.requests
  if (hub.helper) {
    const { codexModels, ...helper } = hub.helper
    tail.helper = codexModels?.length ? { ...helper, codexModels: encodeModelList(codexModels) } : helper
  }
  const head: Record<string, unknown> = { schema: HUB_SCHEMA, title: hub.title }
  if (hub.titleCandidates.length) head.titleCandidates = hub.titleCandidates
  return `${JSON.stringify({ ...head, createdAt: hub.createdAt, design, filledBy: hub.filledBy, ...tail, ...extra }, null, 2)}\n`
}

/** The tiny file the worker creates; the editor fills in the rest on first edit. */
export function hubTemplate(createdAt = new Date().toISOString()): string {
  return JSON.stringify({ schema: HUB_SCHEMA, createdAt })
}

/** Nothing written yet: the editor shows the start screen. */
export function isPristine(hub: Hub): boolean {
  return !hub.title.trim() && DESIGN_FIELDS.every((f) => !hub.design[f].trim()) && !hub.design.ideas.length && !hub.design.references.length
}

/** How much of the design is filled, for the progress line. */
export function designProgress(hub: Hub): { filled: number; total: number } {
  const total = DESIGN_FIELDS.length + 2
  const filled = DESIGN_FIELDS.filter((f) => hub.design[f].trim()).length + (hub.design.ideas.length ? 1 : 0) + (hub.design.references.length ? 1 : 0)
  return { filled, total }
}

// ------------------------------------------------------------------ merge

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** A value changed only on one side wins; changed on both, `mine` wins. */
function pick<T>(base: T, outside: T, mine: T): T {
  return same(mine, base) ? outside : mine
}

/** Items by id: additions from both sides, deletions from either (unless the other side edited it), edits per item. */
function mergeList<T extends { id: string }>(base: T[], outside: T[], mine: T[]): T[] {
  const b = new Map(base.map((x) => [x.id, x]))
  const o = new Map(outside.map((x) => [x.id, x]))
  const m = new Map(mine.map((x) => [x.id, x]))
  const out: T[] = []
  const order = [...mine.map((x) => x.id), ...outside.map((x) => x.id).filter((id) => !m.has(id))]
  for (const id of order) {
    const bi = b.get(id)
    const oi = o.get(id)
    const mi = m.get(id)
    if (mi && oi) out.push(bi ? (pickObj(bi, oi, mi) as T) : mi)
    else if (mi && !oi) {
      // outside deleted it: keep only if I changed it since base (or it is new on my side)
      if (!bi || !same(bi, mi)) out.push(mi)
    } else if (oi && !mi) {
      // I deleted it: keep only if outside changed it since base (or it is new outside)
      if (!bi || !same(bi, oi)) out.push(oi)
    }
  }
  return out
}

function pickObj(base: object, outside: object, mine: object): object {
  const b = base as Record<string, unknown>
  const o = outside as Record<string, unknown>
  const m = mine as Record<string, unknown>
  const keys = new Set([...Object.keys(b), ...Object.keys(o), ...Object.keys(m)])
  const out: Record<string, unknown> = {}
  for (const k of keys) {
    const v = pick(b[k], o[k], m[k])
    if (v !== undefined) out[k] = v
  }
  return out
}

/** Three-way merge of the hub: `base` is what both sides started from. */
export function mergeHub(base: Hub, outside: Hub, mine: Hub): Hub {
  const design = {} as Design
  for (const f of DESIGN_FIELDS) design[f] = pick(base.design[f], outside.design[f], mine.design[f])
  design.ideas = mergeList(base.design.ideas, outside.design.ideas, mine.design.ideas)
  design.references = mergeList(base.design.references, outside.design.references, mine.design.references)
  return {
    schema: HUB_SCHEMA,
    title: pick(base.title, outside.title, mine.title),
    titleCandidates: pick(base.titleCandidates, outside.titleCandidates, mine.titleCandidates),
    createdAt: mine.createdAt || outside.createdAt,
    design,
    filledBy: pickObj(base.filledBy, outside.filledBy, mine.filledBy) as Record<string, string>,
    requests: mergeList(base.requests, outside.requests, mine.requests),
    helper: pick(base.helper, outside.helper, mine.helper),
    extra: pickObj(base.extra, outside.extra, mine.extra) as Record<string, unknown>
  }
}

// ------------------------------------------------------------------ server helper

/** Whether the helper may run this request now; anything else is expired, never run. */
export function requestRunnable(r: AgentRequest, helperNonce: string, now = Date.now()): boolean {
  if (r.status !== 'pending' || !r.prompt.trim() || !helperNonce || r.nonce !== helperNonce) return false
  const at = Date.parse(r.createdAt)
  if (!Number.isFinite(at)) return false
  return at <= now + REQUEST_MAX_SKEW_MS && now - at <= REQUEST_MAX_AGE_MS
}

export function newNonce(): string {
  return Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 8)).join('')
}

/** Keep the last few handled requests (prompts dropped) so the file stays small. */
export const KEEP_REQUESTS = 20
