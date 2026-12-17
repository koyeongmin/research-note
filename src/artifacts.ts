// Figures and tables made from the records (rnote.py figure / table): learning curves, a comparison
// of the versions' results, prediction samples, the results table and the hyperparameter table.
// Each lives in the paper folder (figures/auto/<id>.pdf, tables/auto/<id>.tex) and in the note's
// "artifacts" with what it was made from (`basis`: the finished runs), a preview (a figure's PNG,
// a table's cells) and, through the paper sections' `figs`, where the paper uses it.
//
// The note asks for one with a spec (kind, versions, metrics, picture name, title) that becomes
// rnote.py's arguments here, after checking every part, so nothing else reaches the command line.
import type { RunRecord } from './model'

export const ARTIFACT_KINDS = ['curves', 'compare', 'samples', 'results', 'hparams'] as const
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number]
export const FIGURE_KINDS: readonly ArtifactKind[] = ['curves', 'compare', 'samples']
export const isFigure = (k: ArtifactKind) => FIGURE_KINDS.includes(k)

export type Artifact = {
  id: string
  kind: ArtifactKind
  title: string
  versions: string[]
  metrics: string[]
  /** samples: the run.log_image name. */
  name: string
  /** Relative to the project: paper/figures/auto/<id>.pdf or paper/tables/auto/<id>.tex. */
  file: string
  /** A figure's preview (base64 PNG). */
  thumb: string
  /** A table's cells, the head first. */
  rows: string[][]
  /** The finished runs it was made from. */
  basis: string[]
  at: string
  by: string
}

/** What the note asks rnote.py to make (`id`: remake that one). */
export type ArtifactSpec = { kind: ArtifactKind; versions: string[]; metrics: string[]; name?: string; title?: string; id?: string }

export const ARTIFACT_ID_RE = /^[ft]-[0-9a-f]{6}$/
export const ARTIFACTS_MAX = 40
const VERSION_RE = /^v\d{1,6}$/
const METRIC_RE = /^[A-Za-z0-9_][A-Za-z0-9_./:-]{0,79}$/
const NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,79}$/
const FILE_RE = /^[A-Za-z0-9_./-]{1,200}\/(figures|tables)\/auto\/[ft]-[0-9a-f]{6}\.(pdf|tex)$/
const THUMB_MAX = 160_000
const B64_RE = /^[A-Za-z0-9+/]+=*$/

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const list = (v: unknown, re: RegExp, max: number) => [...new Set((Array.isArray(v) ? v : []).map((x) => str(x, 200)).filter((x) => re.test(x)))].slice(0, max)

export function normArtifact(v: unknown): Artifact | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const id = str(o.id, 10)
  const kind = o.kind as ArtifactKind
  if (!ARTIFACT_ID_RE.test(id) || !ARTIFACT_KINDS.includes(kind) || (id[0] === 'f') !== isFigure(kind)) return null
  const file = str(o.file, 200)
  const thumb = typeof o.thumb === 'string' && o.thumb.length <= THUMB_MAX && B64_RE.test(o.thumb) ? o.thumb : ''
  const rows = (Array.isArray(o.rows) ? o.rows : [])
    .slice(0, 31)
    .map((r) => (Array.isArray(r) ? r.slice(0, 13).map((c) => str(String(c ?? ''), 60)) : []))
    .filter((r) => r.length)
  return {
    id,
    kind,
    title: str(o.title, 200),
    versions: list(o.versions, VERSION_RE, 12),
    metrics: list(o.metrics, METRIC_RE, 6),
    name: NAME_RE.test(str(o.name, 80)) ? str(o.name, 80) : '',
    file: FILE_RE.test(file) && !file.split('/').some((x) => x === '..' || x === '.') && !file.startsWith('.rnote') ? file : '',
    thumb: isFigure(kind) ? thumb : '',
    rows: isFigure(kind) ? [] : rows,
    basis: (Array.isArray(o.basis) ? o.basis : []).map((x) => str(x, 80)).filter(Boolean).slice(0, 200),
    at: str(o.at, 40),
    by: str(o.by, 40)
  }
}

export function normArtifacts(v: unknown): Artifact[] {
  const seen = new Set<string>()
  const out: Artifact[] = []
  for (const x of Array.isArray(v) ? v : []) {
    const a = normArtifact(x)
    if (!a || seen.has(a.id)) continue
    seen.add(a.id)
    out.push(a)
  }
  return out.slice(-ARTIFACTS_MAX)
}

/** The file entry: empty fields left out. */
export function encodeArtifact(a: Artifact): Record<string, unknown> {
  const out: Record<string, unknown> = { id: a.id, kind: a.kind }
  for (const k of ['title', 'name', 'file', 'thumb', 'at', 'by'] as const) if (a[k]) out[k] = a[k]
  for (const k of ['versions', 'metrics', 'rows', 'basis'] as const) if (a[k].length) out[k] = a[k]
  return out
}

/** A spec checked part by part, or null. */
export function cleanSpec(v: unknown): ArtifactSpec | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const kind = o.kind as ArtifactKind
  if (!ARTIFACT_KINDS.includes(kind)) return null
  const versions = Array.isArray(o.versions) ? o.versions : []
  const metrics = Array.isArray(o.metrics) ? o.metrics : []
  if (versions.length > 12 || metrics.length > 6 || !versions.every((x) => typeof x === 'string' && VERSION_RE.test(x)) || !metrics.every((x) => typeof x === 'string' && METRIC_RE.test(x))) return null
  const name = typeof o.name === 'string' ? o.name.trim() : ''
  if (name && !NAME_RE.test(name)) return null
  if (kind === 'samples' && !name && !o.id) return null
  const id = typeof o.id === 'string' ? o.id : ''
  if (id && !ARTIFACT_ID_RE.test(id)) return null
  // a title is one line of text, and goes into the note only
  const title = typeof o.title === 'string' ? o.title.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 200) : ''
  return { kind, versions: versions as string[], metrics: metrics as string[], ...(name ? { name } : {}), ...(title ? { title } : {}), ...(id ? { id } : {}) }
}

/** rnote.py's arguments for a checked spec. */
export function artifactArgs(spec: ArtifactSpec): string[] {
  const s = cleanSpec(spec)
  if (!s) throw new Error('bad artifact spec')
  const args = [isFigure(s.kind) ? 'figure' : 'table', s.kind]
  // `--opt=value`: a value is never read as an option
  if (s.versions.length) args.push(`--versions=${s.versions.join(',')}`)
  for (const m of s.metrics) args.push(`--metric=${m}`)
  if (s.name) args.push(`--name=${s.name}`)
  if (s.title) args.push(`--title=${s.title}`)
  if (s.id) args.push(`--id=${s.id}`)
  return args
}

/** The finished runs of its versions now, as rnote.py counts them for `basis`. */
export function artifactBasis(a: Pick<Artifact, 'versions'>, runs: Pick<RunRecord, 'id' | 'version' | 'status'>[]): string[] {
  const ids = new Set(a.versions)
  return runs.filter((r) => ids.has(r.version) && r.status === 'finished').map((r) => r.id).sort().slice(0, 200)
}

/** A new run (or one gone) since it was made. */
export function artifactStale(a: Artifact, runs: Pick<RunRecord, 'id' | 'version' | 'status'>[]): boolean {
  const now = artifactBasis(a, runs)
  return now.length !== a.basis.length || now.some((x, i) => x !== a.basis[i])
}

/** How the paper puts it in, from the paper folder. */
export function artifactUse(a: Pick<Artifact, 'id' | 'kind'>): string {
  return isFigure(a.kind) ? `\\includegraphics[width=\\linewidth]{figures/auto/${a.id}.pdf}` : `\\input{tables/auto/${a.id}.tex}`
}
