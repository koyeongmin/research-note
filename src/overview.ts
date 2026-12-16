// A research note in a few lines, for the sidebar panel: the title and question, then where each
// tab stands (design, experiments, analysis, paper, references). Pure: the worker builds it from
// the project's files, and the note builds it for a project on another computer and reports it.

import { analysisRows, higherIsBetter, metricBases } from './analysis'
import type { Hub } from './hub'
import type { VersionStatus, VersionSummary } from './model'
import { libraryRefs, plannedOnly, plannedSections } from './paper'

export type HubOverview = {
  title: string
  /** The research question (else the goal), on one line. */
  question: string
  flow: { total: number; decided: number }
  ideas: { total: number; pending: number }
  versions: { count: number; latest: { id: string; title: string; status: VersionStatus; running: boolean } | null }
  /** Runs starting or running now. */
  jobs: number
  analysis: {
    /** Each verdict's count (the person's or an agent's, else the automatic one). */
    counts: Record<string, number>
    best: { metric: string; id: string; value: number } | null
    summary: boolean
  }
  paper: { venue: string; template: string; sections: number; drafted: number; polished: number; plan: boolean }
  refs: { research: number; paper: number }
  /** The newest time anything in the note was written (a message, a run, a version), or ''. */
  lastActivity: string
}

const QUESTION_MAX = 160

function oneLine(text: string): string {
  const line = text.split('\n').map((l) => l.replace(/^[\s#>*\-•]+/, '').trim()).find(Boolean) ?? ''
  return line.length > QUESTION_MAX ? `${line.slice(0, QUESTION_MAX - 1)}…` : line
}

function newest(times: (string | undefined)[]): string {
  let best = ''
  let at = -Infinity
  for (const t of times) {
    const ms = t ? Date.parse(t) : NaN
    if (Number.isFinite(ms) && ms > at) {
      at = ms
      best = t!
    }
  }
  return best
}

export function hubOverview(hub: Hub, versions: VersionSummary[]): HubOverview {
  const d = hub.design
  const shown = versions.filter((v) => v.status !== 'draft' || v.running)
  const last = versions[versions.length - 1] ?? null

  const bases = metricBases(versions.filter((v) => v.status !== 'draft'))
  const metric = bases.includes(hub.analysis.metric) ? hub.analysis.metric : bases[0] ?? ''
  const counts: Record<string, number> = {}
  let best: HubOverview['analysis']['best'] = null
  if (metric) {
    const marks = hub.analysis.versions
    const picks = Object.fromEntries(Object.entries(marks).filter(([, m]) => m.vs).map(([k, m]) => [k, m.vs!]))
    const higher = higherIsBetter(metric)
    for (const r of analysisRows(versions, metric, picks)) {
      const verdict = marks[r.id]?.verdict ?? r.auto
      counts[verdict] = (counts[verdict] ?? 0) + 1
      if (r.value && (!best || (higher ? r.value.value > best.value : r.value.value < best.value))) best = { metric, id: r.id, value: r.value.value }
    }
  }

  const p = hub.paper
  const planned = plannedSections(p.sections)
  return {
    title: hub.title.trim(),
    question: oneLine(d.question) || oneLine(d.goal),
    flow: { total: d.flow.length, decided: d.flow.filter((s) => s.status === 'decided').length },
    ideas: { total: d.ideas.length, pending: d.ideas.filter((i) => i.status === 'new').length },
    versions: { count: shown.length, latest: last ? { id: last.id, title: last.title, status: last.status, running: last.running } : null },
    jobs: hub.jobs.filter((j) => j.status === 'starting' || j.status === 'running').length,
    analysis: { counts, best, summary: !!hub.analysis.summary.trim() },
    paper: {
      venue: p.venue.trim(),
      template: p.template?.name ?? p.upload?.name ?? '',
      sections: p.sections.length,
      drafted: p.sections.filter((s) => s.status === 'draft' || s.status === 'polished').length,
      polished: p.sections.filter((s) => s.status === 'polished').length,
      plan: !!p.plan.trim()
    },
    // the paper's: cited, and planned in the outline but not cited yet
    refs: { research: libraryRefs(d.references, 'research', planned).length, paper: libraryRefs(d.references, 'paper').length + plannedOnly(d.references, planned).length },
    lastActivity: newest([
      hub.createdAt,
      ...d.chat.map((m) => m.createdAt),
      ...d.ideas.map((i) => i.createdAt),
      ...hub.jobs.flatMap((j) => [j.createdAt, j.startedAt, j.endedAt]),
      ...versions.map((v) => v.createdAt)
    ])
  }
}

/** Nothing written in the note yet. */
export function overviewEmpty(o: HubOverview): boolean {
  return (
    !o.title &&
    !o.question &&
    !o.flow.total &&
    !o.ideas.total &&
    !o.versions.count &&
    !o.jobs &&
    !o.analysis.summary &&
    !o.paper.sections &&
    !o.paper.template &&
    !o.paper.plan &&
    !o.refs.research &&
    !o.refs.paper
  )
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0)
const text = (v: unknown, max = 300): string => (typeof v === 'string' ? v.slice(0, max) : '')
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** An overview a note reported (another plugin build may send another shape): made whole, or null. */
export function cleanOverview(v: unknown): HubOverview | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = rec(v)
  const flow = rec(o.flow)
  const ideas = rec(o.ideas)
  const vers = rec(o.versions)
  const latest = rec(vers.latest)
  const ana = rec(o.analysis)
  const best = rec(ana.best)
  const paper = rec(o.paper)
  const refs = rec(o.refs)
  const counts: Record<string, number> = {}
  for (const [k, n] of Object.entries(rec(ana.counts))) if (/^[a-z]{1,12}$/.test(k) && num(n)) counts[k] = num(n)
  return {
    title: text(o.title),
    question: text(o.question, QUESTION_MAX),
    flow: { total: num(flow.total), decided: num(flow.decided) },
    ideas: { total: num(ideas.total), pending: num(ideas.pending) },
    versions: {
      count: num(vers.count),
      latest: typeof latest.id === 'string' && latest.id
        ? { id: text(latest.id, 40), title: text(latest.title), status: text(latest.status, 20) as VersionStatus, running: latest.running === true }
        : null
    },
    jobs: num(o.jobs),
    analysis: {
      counts,
      best: typeof best.metric === 'string' && typeof best.value === 'number' && Number.isFinite(best.value) ? { metric: text(best.metric, 80), id: text(best.id, 40), value: best.value } : null,
      summary: ana.summary === true
    },
    paper: {
      venue: text(paper.venue, 200),
      template: text(paper.template, 200),
      sections: num(paper.sections),
      drafted: num(paper.drafted),
      polished: num(paper.polished),
      plan: paper.plan === true
    },
    refs: { research: num(refs.research), paper: num(refs.paper) },
    lastActivity: text(o.lastActivity, 40)
  }
}
