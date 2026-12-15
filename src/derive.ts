// Pure derivations over version and run records: summaries, effective hyperparameters /
// architecture / data flow, version detail, and the bundle format. No Node or Orca APIs, so the
// worker (local disk) and the dashboard editor (bundle file, possibly on a remote server) share it.
import type {
  Architecture,
  FlowStep,
  HparamChange,
  Json,
  MetricPoint,
  RunRecord,
  RunSummary,
  VersionDetail,
  VersionRecord,
  VersionStatus,
  VersionSummary
} from './model'

export const STATUSES: VersionStatus[] = ['draft', 'running', 'done', 'success', 'failed', 'abandoned']
export const MAX_SERIES = 400
export const BUNDLE_SCHEMA = 'rnote.bundle/1'

export type Bundle = { schema: string; generatedAt: string; versions: VersionRecord[]; runs: RunRecord[] }

export function isObject(value: unknown): value is Record<string, Json> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function normalizeVersion(v: VersionRecord): VersionRecord {
  return {
    ...v,
    number: typeof v.number === 'number' ? v.number : Number(String(v.id).replace(/\D/g, '')) || 0,
    parent: v.parent ?? null,
    title: v.title ?? v.id,
    author: v.author ?? 'user',
    status: STATUSES.includes(v.status) ? v.status : 'draft',
    idea: v.idea ?? '',
    summary: v.summary ?? '',
    changes: Array.isArray(v.changes) ? v.changes : [],
    hparams: isObject(v.hparams) ? v.hparams : {},
    dataflow: Array.isArray(v.dataflow) ? v.dataflow : [],
    architecture: v.architecture && Array.isArray(v.architecture.nodes) ? v.architecture : null,
    metrics: isObject(v.metrics) ? v.metrics : {},
    result: v.result ?? '',
    tags: Array.isArray(v.tags) ? v.tags : [],
    git: v.git ?? null
  }
}

export function sortVersions(versions: VersionRecord[]): VersionRecord[] {
  return versions
    .filter((r) => !!r && typeof r.id === 'string')
    .map(normalizeVersion)
    .sort((a, b) => a.number - b.number)
}

export function summarizeRun(run: RunRecord): RunSummary {
  const series = Array.isArray(run.metrics) ? run.metrics : []
  const keys = new Set<string>()
  for (const p of series) for (const k of Object.keys(p)) if (k !== 't' && typeof p[k] === 'number') keys.add(k)
  const lastPoint = series.length ? series[series.length - 1] : {}
  const last: Record<string, Json> = {}
  for (const [k, v] of Object.entries(lastPoint)) if (k !== 't') last[k] = v as Json
  return {
    id: run.id,
    version: run.version,
    name: run.name ?? run.id,
    status: run.status ?? 'unknown',
    startedAt: run.startedAt,
    endedAt: run.endedAt ?? null,
    updatedAt: run.updatedAt ?? null,
    final: isObject(run.final) ? run.final : {},
    last,
    metricKeys: [...keys],
    points: series.length,
    error: run.error ?? null,
    hasArchitecture: !!run.architecture && Array.isArray(run.architecture.nodes)
  }
}

/** Evenly thins a metric series so a chart never ships thousands of points. */
export function thin(series: MetricPoint[], max = MAX_SERIES): MetricPoint[] {
  if (series.length <= max) return series
  const step = (series.length - 1) / (max - 1)
  return Array.from({ length: max }, (_, i) => series[Math.round(i * step)])
}

function runsOf(runs: RunRecord[], id: string): RunRecord[] {
  return runs.filter((r) => r.version === id)
}

/** The newest run (runs sort by start time) that recorded `key`; a running one reflects the latest code. */
function newestRunWith<K extends keyof RunRecord>(runs: RunRecord[], key: K): RunRecord | undefined {
  for (let i = runs.length - 1; i >= 0; i--) {
    const value = runs[i][key]
    if (value && (!Array.isArray(value) || value.length)) return runs[i]
  }
  return undefined
}

/** Run hyperparameters (what actually ran) under the version's declared ones. */
export function effectiveHparams(v: VersionRecord, runs: RunRecord[]): Record<string, Json> {
  const run = newestRunWith(runsOf(runs, v.id), 'hparams')
  return { ...(run?.hparams ?? {}), ...v.hparams }
}

export function effectiveArchitecture(
  v: VersionRecord,
  runs: RunRecord[]
): { architecture: Architecture | null; source: 'run' | 'version' | null } {
  const run = newestRunWith(runsOf(runs, v.id), 'architecture')
  if (run?.architecture) return { architecture: run.architecture, source: 'run' }
  if (v.architecture) return { architecture: v.architecture, source: 'version' }
  return { architecture: null, source: null }
}

export function effectiveDataflow(v: VersionRecord, runs: RunRecord[]): FlowStep[] {
  if (v.dataflow.length) return v.dataflow
  return newestRunWith(runsOf(runs, v.id), 'dataflow')?.dataflow ?? []
}

export function hparamChanges(from: Record<string, Json>, to: Record<string, Json>): HparamChange[] {
  const keys = [...new Set([...Object.keys(from), ...Object.keys(to)])].sort()
  return keys
    .filter((k) => JSON.stringify(from[k]) !== JSON.stringify(to[k]))
    .map((k) => {
      const change: HparamChange = { key: k }
      if (k in from) change.from = from[k]
      if (k in to) change.to = to[k]
      return change
    })
}

function headlineMetrics(v: VersionRecord, runs: RunRecord[]): Record<string, Json> {
  if (Object.keys(v.metrics).length) return v.metrics
  const mine = runsOf(runs, v.id)
  for (let i = mine.length - 1; i >= 0; i--) {
    const s = summarizeRun(mine[i])
    if (Object.keys(s.final).length) return s.final
    if (Object.keys(s.last).length && s.status !== 'running') {
      const { step: _step, ...rest } = s.last
      return rest
    }
  }
  return {}
}

export function summarize(versions: VersionRecord[], runs: RunRecord[]): VersionSummary[] {
  const byId = new Map(versions.map((v) => [v.id, v]))
  return versions.map((v) => {
    const parent = v.parent ? byId.get(v.parent) : undefined
    const mine = runsOf(runs, v.id)
    return {
      id: v.id,
      number: v.number,
      title: v.title,
      status: v.status,
      author: v.author,
      createdAt: v.createdAt,
      parent: v.parent,
      summary: v.summary,
      metrics: headlineMetrics(v, runs),
      hparamChanges: parent ? hparamChanges(effectiveHparams(parent, runs), effectiveHparams(v, runs)) : [],
      changeCount: v.changes.length,
      runCount: mine.length,
      running: mine.some((r) => r.status === 'running')
    }
  })
}

export function detailOf(versions: VersionRecord[], runs: RunRecord[], id?: string | null): VersionDetail | null {
  if (!versions.length) return null
  const version = (id && versions.find((v) => v.id === id)) || versions[versions.length - 1]
  const parent = version.parent ? versions.find((v) => v.id === version.parent) ?? null : null
  const withSeries = (r: RunRecord) => ({ ...summarizeRun(r), series: thin(Array.isArray(r.metrics) ? r.metrics : []) })
  const arch = effectiveArchitecture(version, runs)
  return {
    version,
    parent,
    runs: runsOf(runs, version.id).map(withSeries),
    parentRuns: parent ? runsOf(runs, parent.id).map(withSeries) : [],
    hparams: effectiveHparams(version, runs),
    parentHparams: parent ? effectiveHparams(parent, runs) : null,
    architecture: arch.architecture,
    architectureSource: arch.source,
    parentArchitecture: parent ? effectiveArchitecture(parent, runs).architecture : null,
    dataflow: effectiveDataflow(version, runs),
    parentDataflow: parent ? effectiveDataflow(parent, runs) : null
  }
}

export function hparamTableOf(versions: VersionRecord[], runs: RunRecord[]) {
  return versions.map((v) => ({ id: v.id, title: v.title, status: v.status, hparams: effectiveHparams(v, runs) }))
}

// ------------------------------------------------------------------ bundle

/**
 * Everything the dashboard needs in one JSON file (.rnote/dashboard.rnote), so Orca can hand it to
 * the editor even when the project lives on a remote server. Metric series are thinned, and only
 * the run each version's architecture comes from keeps its architecture. python/rnote.py writes
 * the same shape (write_bundle).
 */
export function makeBundle(versions: VersionRecord[], runs: RunRecord[], generatedAt: string): Bundle {
  const keepArch = new Set<string>()
  for (const v of versions) {
    const run = newestRunWith(runsOf(runs, v.id), 'architecture')
    if (run) keepArch.add(run.id)
  }
  return {
    schema: BUNDLE_SCHEMA,
    generatedAt,
    versions,
    runs: runs.map((r) => ({
      ...r,
      metrics: thin(Array.isArray(r.metrics) ? r.metrics : []),
      architecture: keepArch.has(r.id) ? r.architecture : null
    }))
  }
}

/** The bundle in a dashboard file, or null when the file holds something else (an old placeholder). */
export function parseBundle(text: string): Bundle | null {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  if (!isObject(data) || data.schema !== BUNDLE_SCHEMA) return null
  const raw = data as unknown as Bundle
  const versions = sortVersions(Array.isArray(raw.versions) ? raw.versions : [])
  const runs = (Array.isArray(raw.runs) ? raw.runs : []).filter((r) => !!r && typeof r.id === 'string')
  return { schema: BUNDLE_SCHEMA, generatedAt: String(raw.generatedAt ?? ''), versions, runs }
}
