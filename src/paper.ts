// The paper tab's pure parts: what an uploaded LaTeX template holds (its files as rnote.py will
// unpack them, and the main .tex), and which references each sub-tab of the References tab lists.

import type { Paper, PaperLayout, PaperSection, Reference, RefUse } from './hub'

/** A zip entry's path inside the paper folder, or null (absolute, climbing out, macOS litter). Same rule as rnote.py. */
export function safeMember(name: string): string | null {
  const n = name.replace(/\\/g, '/')
  if (n.startsWith('/') || /^[A-Za-z]:/.test(n) || n.includes('\0')) return null
  const parts = n.split('/').filter((x) => x !== '')
  if (!parts.length || parts.some((x) => x === '.' || x === '..') || parts[0] === '__MACOSX' || parts[parts.length - 1].startsWith('._') || parts[parts.length - 1] === '.DS_Store') return null
  return parts.join('/')
}

/**
 * The files of a template zip as they land in the paper folder: unsafe entries left out, and a
 * single folder around everything dropped. `strip` is that folder (with its slash) or ''.
 */
export function templateFiles(paths: string[]): { files: string[]; strip: string } {
  const files = paths.filter((p) => !p.endsWith('/')).map(safeMember).filter((x): x is string => !!x)
  const tops = new Set(files.map((f) => f.split('/')[0]))
  if (files.length && tops.size === 1 && files.every((f) => f.includes('/'))) {
    const strip = `${[...tops][0]}/`
    return { files: files.map((f) => f.slice(strip.length)), strip }
  }
  return { files, strip: '' }
}

/** Whether a .tex file starts a document (an uncommented \documentclass). */
export function isMainTex(text: string): boolean {
  return text.split('\n').some((line) => /^\s*\\documentclass\b/.test(line.replace(/(^|[^\\])%.*$/, '$1')))
}

const MAIN_NAMES = /(^|\/)(main|paper|root|template|manuscript|article)\.tex$/i
const SAMPLE_NAMES = /(sample|example|demo|supp|supplement|appendix|rebuttal|response)/i

/**
 * The template's main file among its .tex files (paths as in the zip): one with \documentclass,
 * preferring the usual names, then not a sample or supplement, then the shallowest path.
 */
export function findMainTex(texts: { path: string; text: string }[]): string {
  const mains = texts.filter((x) => x.path.toLowerCase().endsWith('.tex') && isMainTex(x.text)).map((x) => x.path)
  if (!mains.length) return ''
  const score = (p: string) => (MAIN_NAMES.test(p) ? 0 : 2) + (SAMPLE_NAMES.test(p.split('/').pop() ?? '') ? 1 : 0)
  return [...mains].sort((a, b) => score(a) - score(b) || a.split('/').length - b.split('/').length || a.localeCompare(b))[0]
}

export type LibTab = 'research' | 'paper'

/** A reference's uses on one sub-tab of the References tab. */
export const usesOf = (r: Reference, tab: LibTab): RefUse[] => r.uses.filter((u) => u.kind === tab)

/** Where the paper outline plans to cite each reference: reference id → the sections' titles. */
export function plannedSections(sections: PaperSection[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const s of sections) for (const id of s.refs) out.set(id, [...(out.get(id) ?? []), s.title])
  return out
}

/**
 * The references a sub-tab lists: those used there. A reference with no use at all (added in the
 * design tab, or before uses existed) belongs to the research it was found for, unless it was
 * cited (it has a BibTeX key) or the paper outline plans to cite it (`planned`).
 */
export function libraryRefs(refs: Reference[], tab: LibTab, planned: ReadonlyMap<string, unknown> = new Map()): Reference[] {
  return refs.filter((r) => usesOf(r, tab).length > 0 || (tab === 'research' && r.uses.length === 0 && !r.key && !planned.has(r.id)))
}

/** References the paper outline plans to cite that the paper doesn't cite yet (shown apart on the Paper sub-tab). */
export function plannedOnly(refs: Reference[], planned: ReadonlyMap<string, unknown>): Reference[] {
  return refs.filter((r) => planned.has(r.id) && usesOf(r, 'paper').length === 0)
}

/** Whether a reference matches a search (title, authors, venue, year, key, note and its uses). */
export function refMatches(r: Reference, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const hay = [r.title, r.authors, r.venue, r.year, r.key, r.note, r.url, ...r.uses.flatMap((u) => [u.where, u.what])].filter(Boolean).join('\n').toLowerCase()
  return q.split(/\s+/).every((w) => hay.includes(w))
}

/** "A. Author, B. Author et al." from a BibTeX-style author list. */
export function shortAuthors(authors: string | undefined): string {
  const list = (authors ?? '').split(/\s+and\s+|;\s*/).map((x) => x.trim()).filter(Boolean)
  const name = (a: string) => (a.includes(',') ? a.split(',')[0].trim() : a.split(/\s+/).pop() ?? a)
  if (!list.length) return ''
  if (list.length <= 2) return list.map(name).join(', ')
  return `${name(list[0])} et al.`
}

// ------------------------------------------------------------------ length

/** The loose range a section's page target allows: ±0.5 page, or ±25% for longer ones. Same rule as rnote.py. */
export function sectionRange(target: number): [number, number] {
  const d = Math.max(0.5, target * 0.25)
  const r = (n: number) => Math.round(n * 100) / 100
  return [Math.max(0, r(target - d)), r(target + d)]
}

/** Where a section's measured length falls against its target. */
export function lengthFit(target: number, pages: number): 'ok' | 'short' | 'long' {
  const [lo, hi] = sectionRange(target)
  return pages > hi ? 'long' : pages < lo ? 'short' : 'ok'
}

/** The pages counting toward the limit: up to the references or appendix (those it leaves out), a
 *  part opening a page leaving that page out. Same rule as rnote.py. */
export function countedPages(layout: PaperLayout, paper: Pick<Paper, 'countRefs' | 'countAppendix'>): number {
  const ends = [!paper.countRefs && layout.refs, !paper.countAppendix && layout.appendix].filter((x): x is NonNullable<PaperLayout['refs']> => !!x)
  if (!ends.length) return layout.total
  const e = ends.reduce((a, b) => (b.pos < a.pos ? b : a))
  return Math.max(1, e.page - (e.first ? 1 : 0))
}

/** How far the counted part runs, in pages (2.6: past half of page 3). */
export function countedSpan(layout: PaperLayout, paper: Pick<Paper, 'countRefs' | 'countAppendix'>): number {
  const ends = [!paper.countRefs && layout.refs, !paper.countAppendix && layout.appendix].filter((x): x is NonNullable<PaperLayout['refs']> => !!x).map((x) => x.pos)
  return Math.round((ends.length ? Math.min(...ends) : layout.end || layout.total) * 10) / 10
}

/** The measured length of each outline section, by id. */
export function laidById(layout: PaperLayout | undefined): Map<string, number> {
  const out = new Map<string, number>()
  for (const s of layout?.sections ?? []) if (s.id && !out.has(s.id)) out.set(s.id, s.pages)
  return out
}
