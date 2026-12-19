// A trained model's evaluations (rnote.evaluate / rnote.py eval, in .rnote/evals/): the metrics the
// researcher chose (Hub.evalMetrics, from the design), the table across versions and runs (mean and
// standard deviation when a version has several runs, the best value per column marked), and the
// result pictures to compare side by side. Pure, so the editor and the tests share it.
import { higherIsBetter } from './analysis'
import type { EvalRecord, Json, MediaEntry, VersionRecord } from './model'

/** A metric chosen for the evaluation table: its key ("abs_rel", or a group's "09/ate_m") and which way is better. */
export type EvalMetric = { key: string; better: 'higher' | 'lower'; by?: string }

export const EVAL_METRIC_RE = /^[\w./-]{1,80}$/
const EVAL_METRICS_MAX = 40

export function normEvalMetrics(v: unknown): EvalMetric[] {
  if (!Array.isArray(v)) return []
  const out: EvalMetric[] = []
  for (const x of v) {
    if (!x || typeof x !== 'object') continue
    const o = x as Record<string, unknown>
    const key = typeof o.key === 'string' ? o.key.trim() : ''
    if (!EVAL_METRIC_RE.test(key) || out.some((m) => m.key === key)) continue
    const better = o.better === 'higher' || o.better === 'lower' ? o.better : evalHigher(key) ? 'higher' : 'lower'
    out.push({ key, better, ...(typeof o.by === 'string' && o.by ? { by: o.by.slice(0, 40) } : {}) })
    if (out.length >= EVAL_METRICS_MAX) break
  }
  return out
}

/** The usual direction of an evaluation metric (rnote.py _eval_lower and _higher_is_better). */
export function evalHigher(key: string): boolean {
  if (/(^|[_/])(abs|sq|t|r)_?rel(_|$)|(^|[_/])(ate|rpe|epe|nfe)(_|$)|drift|_deg$|latency|(^|[_/])time|mem(ory)?(_|$)|chamfer|_m$|(^|[_/])dist(ance)?(_|$)/i.test(key)) return false
  return higherIsBetter(key)
}

/** A recorded key belongs to a chosen metric: the same key, or its last part is (or ends in "_" and) the metric. */
export function metricMatches(chosen: string, key: string): boolean {
  if (key === chosen) return true
  if (chosen.includes('/')) return false
  const last = key.slice(key.lastIndexOf('/') + 1)
  return last === chosen || last.endsWith(`_${chosen}`)
}

const num = (v: Json | undefined): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

/** What it was evaluated on, newest first. */
export function evalNames(evals: EvalRecord[]): string[] {
  const out: string[] = []
  for (const e of [...evals].sort((a, b) => cmpNewest(a, b))) if (!out.includes(e.name)) out.push(e.name)
  return out
}

function cmpNewest(a: EvalRecord, b: EvalRecord): number {
  const x = a.startedAt ?? a.id
  const y = b.startedAt ?? b.id
  return x < y ? 1 : x > y ? -1 : 0
}

export type EvalColumn = {
  /** The recorded key shown. */
  key: string
  /** The chosen metric it belongs to (none: no metric chosen, every key is shown). */
  metric: string
  /** The part of the key besides the metric (its group, e.g. "pose/09"), '' when none. */
  sub: string
  higher: boolean
}

/**
 * The table's columns: per chosen metric every recorded key it matches (a chosen metric nothing
 * recorded still gets its column, empty); with none chosen, every recorded key.
 */
export function evalColumns(evals: EvalRecord[], chosen: EvalMetric[]): EvalColumn[] {
  const keys: string[] = []
  for (const e of evals) for (const [k, v] of Object.entries(e.metrics ?? {})) if (num(v) !== undefined && !keys.includes(k)) keys.push(k)
  if (!chosen.length) return keys.map((k) => ({ key: k, metric: k, sub: '', higher: evalHigher(k) }))
  const out: EvalColumn[] = []
  for (const m of chosen) {
    const mine = keys.filter((k) => metricMatches(m.key, k))
    if (!mine.length) out.push({ key: m.key, metric: m.key, sub: '', higher: m.better === 'higher' })
    for (const k of mine) {
      const last = k.slice(k.lastIndexOf('/') + 1)
      const group = k.includes('/') ? k.slice(0, k.lastIndexOf('/')) : ''
      const extra = last === m.key ? '' : last.slice(0, last.length - m.key.length - 1)
      out.push({ key: k, metric: m.key, sub: [group, extra].filter(Boolean).join(' · '), higher: m.better === 'higher' })
    }
  }
  return out
}

export type EvalRow = {
  version: string
  /** A run's newest evaluation; a version's mean row has none. */
  eval?: EvalRecord
  run?: string
  values: (number | undefined)[]
  /** Mean rows: the standard deviation per column and how many runs it averages. */
  std?: (number | undefined)[]
  n?: number
}

export type EvalTable = { columns: EvalColumn[]; rows: EvalRow[]; best: (number | undefined)[] }

/**
 * Every version's evaluations on `name`, in version order: each run's newest (and each one
 * without a run), then the mean and standard deviation when a version has two or more. The best
 * value per column among the versions (a mean when there is one) is marked.
 */
export function evalTable(versions: VersionRecord[], evals: EvalRecord[], name: string, chosen: EvalMetric[], only?: Set<string>): EvalTable {
  const on = evals.filter((e) => e.name === name && (!only || only.has(e.version)))
  const columns = evalColumns(on, chosen)
  const order = versions.map((v) => v.id)
  const ids = [...new Set(on.map((e) => e.version))].sort((a, b) => {
    const i = order.indexOf(a)
    const j = order.indexOf(b)
    return (i < 0 ? 1e9 : i) - (j < 0 ? 1e9 : j) || (a < b ? -1 : a > b ? 1 : 0)
  })
  const rows: EvalRow[] = []
  const reps: EvalRow[] = []
  for (const v of ids) {
    const newest = new Map<string, EvalRecord>()
    for (const e of on.filter((x) => x.version === v).sort(cmpNewest)) {
      const k = e.run ? `run:${e.run}` : `eval:${e.id}`
      if (!newest.has(k)) newest.set(k, e)
    }
    const mine = [...newest.values()].reverse().map((e): EvalRow => ({ version: v, eval: e, ...(e.run ? { run: e.run } : {}), values: columns.map((c) => num(e.metrics?.[c.key])) }))
    rows.push(...mine)
    if (mine.length >= 2) {
      const stats = columns.map((_, i) => meanStd(mine.map((r) => r.values[i]).filter((x): x is number => x !== undefined)))
      const mean: EvalRow = { version: v, values: stats.map((s) => s?.mean), std: stats.map((s) => s?.std), n: mine.length }
      rows.push(mean)
      reps.push(mean)
    } else if (mine.length) reps.push(mine[0])
  }
  const best = columns.map((c, i) => {
    const vals = reps.map((r) => r.values[i]).filter((x): x is number => x !== undefined)
    if (reps.length < 2 || !vals.length) return undefined
    return c.higher ? Math.max(...vals) : Math.min(...vals)
  })
  return { columns, rows, best }
}

export function meanStd(xs: number[]): { mean: number; std: number } | undefined {
  if (!xs.length) return undefined
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length
  const std = xs.length > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1)) : 0
  return { mean, std }
}

/** The table as tab-separated text (to paste into a spreadsheet or the paper). */
export function evalTableTsv(t: EvalTable, label: (r: EvalRow) => string): string {
  const head = ['', ...t.columns.map((c) => (c.sub ? `${c.metric} (${c.sub})` : c.metric))]
  const fmt = (x: number | undefined) => (x === undefined ? '' : String(Number(x.toPrecision(6))))
  const lines = t.rows.map((r) => [label(r), ...r.values.map((v, i) => (r.std && v !== undefined ? `${fmt(v)} ± ${fmt(r.std[i])}` : fmt(v)))].join('\t'))
  return [head.join('\t'), ...lines].join('\n')
}

export type EvalPicture = { name: string; samples: { step: number; label: string }[] }

/** The result pictures recorded on `name`: per picture name, its samples in order. */
export function evalPictures(evals: EvalRecord[], name: string): EvalPicture[] {
  const out: EvalPicture[] = []
  for (const e of evals) {
    if (e.name !== name) continue
    for (const m of e.media ?? []) {
      if (!m || typeof m.name !== 'string' || typeof m.path !== 'string') continue
      let p = out.find((x) => x.name === m.name)
      if (!p) out.push((p = { name: m.name, samples: [] }))
      const label = typeof m.sample === 'string' && m.sample ? m.sample : String(m.step)
      if (!p.samples.some((s) => s.label === label)) p.samples.push({ step: Number.isInteger(m.step) ? m.step : 0, label })
    }
  }
  for (const p of out) p.samples.sort((a, b) => a.step - b.step || (a.label < b.label ? -1 : 1))
  return out
}

/** One evaluation's picture of a sample. */
export function pictureOf(e: EvalRecord, name: string, sample: string): MediaEntry | undefined {
  return (e.media ?? []).find((m) => m.name === name && (typeof m.sample === 'string' && m.sample ? m.sample : String(m.step)) === sample)
}
