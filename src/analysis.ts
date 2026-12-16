// The analysis tab's numbers: each version's main metric, the version it is compared with (its
// nearest ancestor that has the metric) and a verdict from the difference. An agent or the person
// can set another verdict; this is what the tab shows until they do. Pure, tested in Node, and
// python/rnote.py (`analysis`) does the same (a test keeps them equal).

import type { Json, VersionSummary } from './model'

export const VERDICTS = ['improved', 'neutral', 'worse', 'error', 'baseline'] as const
export type Verdict = (typeof VERDICTS)[number]
/** A verdict, or what a version without one is: still training, or nothing to judge yet. */
export type Judged = Verdict | 'running' | 'none'

/** Lower is better for losses and errors, higher for everything else. */
export function higherIsBetter(metric: string): boolean {
  return !/loss|err|perplex|ppl|mse|mae|rmse|wer|cer|fid/i.test(metric)
}

/** A metric's name without the `_mean` of a several-seed run, so `acc` and `acc_mean` compare. */
export function metricBase(key: string): string {
  return key.endsWith('_mean') ? key.slice(0, -5) : key
}

const num = (v: Json | undefined): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

export type MetricValue = { value: number; std?: number }

/** A version's value of a metric: `<base>_mean` (with `<base>_std`) or `<base>`. */
export function metricOf(metrics: Record<string, Json>, base: string): MetricValue | null {
  const value = num(metrics[`${base}_mean`]) ?? num(metrics[base])
  if (value === undefined) return null
  const std = num(metrics[`${base}_std`])
  return std === undefined ? { value } : { value, std }
}

/** The metrics versions report, the one most of them have first. */
export function metricBases(summaries: VersionSummary[]): string[] {
  const count = new Map<string, number>()
  for (const s of summaries) {
    const seen = new Set<string>()
    for (const [k, v] of Object.entries(s.metrics)) {
      if (num(v) === undefined || k.endsWith('_std')) continue
      seen.add(metricBase(k))
    }
    for (const b of seen) count.set(b, (count.get(b) ?? 0) + 1)
  }
  return [...count].sort((a, b) => b[1] - a[1]).map(([k]) => k)
}

export type AnalysisRow = {
  id: string
  value: MetricValue | null
  /** The version it is compared with, and that version's value. */
  ref: string | null
  refValue: MetricValue | null
  delta: number | null
  auto: Judged
}

/**
 * A difference counts when it is bigger than the seeds' spread (either side's std) and than 0.5%
 * of the value compared with; otherwise it is "no effect". `vs` sets what a version is compared
 * with (an agent's or the person's pick, used when that version has the metric).
 */
export function analysisRows(summaries: VersionSummary[], base: string, vs: Record<string, string> = {}): AnalysisRow[] {
  const byId = new Map(summaries.map((s) => [s.id, s]))
  const value = new Map(summaries.map((s) => [s.id, metricOf(s.metrics, base)]))
  const higher = higherIsBetter(base)
  const rows: AnalysisRow[] = []
  for (const s of summaries) {
    if (s.status === 'draft') continue
    const v = value.get(s.id) ?? null
    let ref: string | null = vs[s.id] && vs[s.id] !== s.id && value.get(vs[s.id]) ? vs[s.id] : null
    const seen = new Set([s.id])
    for (let p = ref ? null : s.parent; p && !seen.has(p) && byId.has(p); p = byId.get(p)!.parent) {
      seen.add(p)
      if (value.get(p)) {
        ref = p
        break
      }
    }
    const rv = ref ? value.get(ref)! : null
    let auto: Judged
    let delta: number | null = null
    if (s.running) auto = 'running'
    else if (!v) auto = s.status === 'failed' ? 'error' : 'none'
    else if (!rv) auto = 'baseline'
    else {
      delta = v.value - rv.value
      const tol = Math.max(v.std ?? 0, rv.std ?? 0, Math.abs(rv.value) * 0.005)
      auto = Math.abs(delta) <= tol ? 'neutral' : delta > 0 === higher ? 'improved' : 'worse'
    }
    rows.push({ id: s.id, value: v, ref, refValue: rv, delta, auto })
  }
  return rows
}
