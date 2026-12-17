// Hypotheses and the log check: what makes research code more than code that runs.
//
// Each version carries the hypotheses it tests (project.rnote "hypotheses", by version id):
// competing explanations, what each predicts, the logged measures that tell them apart and, once
// the runs are in, a verdict. rnote.py `hypo` writes them (the experiment tab proposes, the
// analysis tab judges); the person can judge here too.
//
// The log check (project.rnote "logCheck") is what rnote.py found the training code logs, from
// the last trial run or a recorded run: the items every run must log, the advised ones, and each
// hypothesis's measures. It is shown over the start form. Pure: the note and the tests share it.

export const HYP_VERDICTS = ['supported', 'refuted', 'inconclusive'] as const
export type HypVerdict = (typeof HYP_VERDICTS)[number]

export type Hypothesis = {
  id: string
  text: string
  /** What the runs should show if it holds. */
  predict: string
  /** The logged metrics (or final values) that judge it. */
  measure: string[]
  verdict: HypVerdict | ''
  /** The evidence for the verdict. */
  note: string
  /** The agent that judged it ('' for the person). */
  by: string
  at: string
}

export const HYP_ID_RE = /^H\d{1,2}$/
export const HYPS_PER_VERSION_MAX = 12
const VERSION_KEY_RE = /^v\d{1,6}$/

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export function normHypothesis(v: unknown): Hypothesis | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const id = str(o.id, 4)
  const text = str(o.text, 500)
  if (!HYP_ID_RE.test(id) || !text) return null
  const measure = (Array.isArray(o.measure) ? o.measure : typeof o.measure === 'string' ? o.measure.split(',') : [])
    .map((m) => str(m, 80))
    .filter(Boolean)
    .slice(0, 8)
  return {
    id,
    text,
    predict: str(o.predict, 1000),
    measure,
    verdict: (HYP_VERDICTS as readonly string[]).includes(o.verdict as string) ? (o.verdict as HypVerdict) : '',
    note: str(o.note, 2000),
    by: str(o.by, 40),
    at: str(o.at, 40)
  }
}

export function normHypotheses(v: unknown): Record<string, Hypothesis[]> {
  const out: Record<string, Hypothesis[]> = {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out
  for (const [k, list] of Object.entries(v as Record<string, unknown>)) {
    if (!VERSION_KEY_RE.test(k) || !Array.isArray(list)) continue
    const seen = new Set<string>()
    const hs: Hypothesis[] = []
    for (const x of list) {
      const h = normHypothesis(x)
      if (!h || seen.has(h.id)) continue
      seen.add(h.id)
      hs.push(h)
      if (hs.length >= HYPS_PER_VERSION_MAX) break
    }
    if (hs.length) out[k] = hs
  }
  return out
}

/** The file entry: empty fields left out. */
export function encodeHypothesis(h: Hypothesis): Record<string, unknown> {
  const out: Record<string, unknown> = { id: h.id, text: h.text }
  if (h.predict) out.predict = h.predict
  if (h.measure.length) out.measure = h.measure
  if (h.verdict) out.verdict = h.verdict
  if (h.note) out.note = h.note
  if (h.by) out.by = h.by
  if (h.at) out.at = h.at
  return out
}

export const CHECK_KEYS = ['loss', 'val', 'lr', 'seed', 'data', 'final', 'media', 'out', 'hyp'] as const
export type CheckKey = (typeof CHECK_KEYS)[number]
export type LogCheckItem = { key: CheckKey; ok: boolean; must: boolean; name: string; found: string }
export type LogCheck = { at: string; version: string; source: 'trial' | 'run'; run: string; ok: boolean; items: LogCheckItem[] }

export function normLogCheck(v: unknown): LogCheck | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const items: LogCheckItem[] = []
  for (const x of Array.isArray(o.items) ? o.items.slice(0, 40) : []) {
    if (!x || typeof x !== 'object') continue
    const i = x as Record<string, unknown>
    if (!(CHECK_KEYS as readonly string[]).includes(i.key as string)) continue
    items.push({ key: i.key as CheckKey, ok: i.ok === true, must: i.must === true, name: str(i.name, 120), found: str(i.found, 200) })
  }
  if (!items.length) return null
  return {
    at: str(o.at, 40),
    version: VERSION_KEY_RE.test(str(o.version, 10)) ? str(o.version, 10) : '',
    source: o.source === 'run' ? 'run' : 'trial',
    run: str(o.run, 60),
    // recomputed: the file's own word is not taken
    ok: items.every((i) => i.ok || !i.must),
    items
  }
}

export function encodeLogCheck(c: LogCheck): Record<string, unknown> {
  return { ...c, items: c.items.map(({ name, found, ...rest }) => ({ ...rest, ...(name ? { name } : {}), ...(found ? { found } : {}) })) }
}

/** The required items missing, as the message asking the agent to add them names them. */
export function missingItems(c: LogCheck): LogCheckItem[] {
  return c.items.filter((i) => i.must && !i.ok)
}
