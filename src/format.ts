// Small display helpers shared by the sidebar panel and the dashboard editor.
import { t, type MessageKey } from './i18n'
import type { Json, VersionStatus } from './model'

export const STATUSES: VersionStatus[] = ['draft', 'running', 'done', 'success', 'failed', 'abandoned']

/** A version status in the current language. */
export function statusLabel(status: VersionStatus): string {
  return t(`status.${status}` as MessageKey)
}

export const STATUS_TONE: Record<VersionStatus, 'neutral' | 'accent' | 'success' | 'warning' | 'danger'> = {
  draft: 'neutral',
  running: 'accent',
  done: 'neutral',
  success: 'success',
  failed: 'danger',
  abandoned: 'warning'
}

const RUN_STATUSES = ['running', 'finished', 'failed', 'interrupted', 'unknown']

/** A training run's status in the current language (an unknown one as written). */
export function runStatusLabel(status: string): string {
  return RUN_STATUSES.includes(status) ? t(`run.${status}` as MessageKey) : status
}

export function fmtNumber(n: number): string {
  if (!Number.isFinite(n)) return String(n)
  if (Number.isInteger(n)) return Math.abs(n) >= 10000 ? n.toLocaleString('en-US') : String(n)
  const abs = Math.abs(n)
  if (abs !== 0 && (abs < 1e-3 || abs >= 1e5)) return n.toExponential(2).replace(/\.?0+e/, 'e')
  return String(Number(n.toPrecision(4)))
}

export function fmtValue(v: Json | undefined): string {
  if (v === undefined) return '—'
  if (v === null) return 'null'
  if (typeof v === 'number') return fmtNumber(v)
  if (typeof v === 'string') return v
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  const text = JSON.stringify(v)
  return text.length > 60 ? `${text.slice(0, 57)}…` : text
}

export function fmtParams(n: number | undefined | null): string {
  if (n === undefined || n === null || !Number.isFinite(n)) return '—'
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`
  return String(n)
}

export function fmtMetrics(m: Record<string, Json>, limit = 3): string {
  return Object.entries(m)
    .filter(([k]) => k !== 'step' && k !== 't')
    .slice(0, limit)
    .map(([k, v]) => `${k} ${fmtValue(v)}`)
    .join(' · ')
}

export function fmtShape(shape: Json | undefined): string {
  if (shape && typeof shape === 'object' && !Array.isArray(shape)) {
    return Object.entries(shape)
      .map(([k, v]) => (fmtShape(v as Json) ? `${k} ${fmtShape(v as Json)}` : ''))
      .filter(Boolean)
      .join(', ')
  }
  if (!Array.isArray(shape)) return ''
  if (shape.every((s) => typeof s === 'number')) return `[${shape.join('×')}]`
  return shape.map((s) => fmtShape(s as Json)).filter(Boolean).join(', ')
}

export function parseTime(iso: string | null | undefined): number | null {
  if (!iso) return null
  const t = Date.parse(iso)
  return Number.isNaN(t) ? null : t
}

export function fmtDate(iso: string | null | undefined): string {
  const t = parseTime(iso)
  if (t === null) return ''
  const d = new Date(t)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
