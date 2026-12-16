// Skills: what the AI follows when it works with the researcher in a tab. Every tab ships a
// built-in skill (design: data-flow design; experiment; analysis; paper: the paper guide;
// references). A person can read and edit the one in use, or drop in their own (a Markdown file,
// or a zip with SKILL.md and its files); either is kept in the hub file so every computer and the
// server helper see the same one. The built-in ones are also written into .rnote/skills/ (the
// paper's is .rnote/PAPER_GUIDE.md) for `rnote.py skill <tab>`.
//
// Format: Markdown with an optional front matter block.
//   ---
//   name: my-skill
//   title: Shown name
//   description: One line
//   stage: design
//   sections:            (optional: the kinds of node in the data-flow graph and its starting chain;
//     - id: data          without it, the AI picks the ones that fit the skill)
//       title: Dataset
//       hint: what to settle here
//       standalone: true  (optional: starts unconnected, like a problem statement)
//   ---
//   Instructions for the AI…
// Other people's skills (a plain SKILL.md with only name and description) work as they are.
// A bundle may also carry tasks/*.md: the requests of the AI buttons (see skill-tasks.ts).

import { DATA_FLOW_EN, DATA_FLOW_KO } from './skill-data-flow'
import { paperGuideEn, paperGuideKo, skillAnalysisEn, skillAnalysisKo, skillExperimentEn, skillExperimentKo, skillLibraryEn, skillLibraryKo } from './generated/assets'
import type { Lang } from './i18n'

export const SKILL_STAGES = ['design', 'experiment', 'analysis', 'paper', 'library'] as const
export type SkillStage = (typeof SKILL_STAGES)[number]

/** A section is a kind of node in the design's data-flow graph and a step of its starting chain;
 *  `standalone` ones (a problem statement) start unconnected. */
export type SkillSection = { id: string; title: string; hint: string; standalone?: boolean }
export type SkillFile = { path: string; text: string }
export type Skill = {
  name: string
  title: string
  description: string
  source: 'builtin' | 'custom'
  /** The instructions: the Markdown without its front matter. */
  body: string
  /** The summary's sections; empty means the AI chooses them. */
  sections: SkillSection[]
  /** Other text files that came with it (a zip), for the AI to read. */
  files: SkillFile[]
  addedAt: string
  /** When the person last edited its text in the note (a built-in one edited becomes their own). */
  edited?: string
}

/** Limits for a skill kept in the hub file. */
export const SKILL_BODY_MAX = 60_000
export const SKILL_FILES_MAX = 40
export const SKILL_FILES_TOTAL_MAX = 200_000
export const SKILL_SECTIONS_MAX = 16

const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** A section id: lowercase letters, digits and dashes, from whatever was written. */
export function slug(v: string, fallback: string): string {
  const s = v.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32)
  return s || fallback
}

function unquote(v: string): string {
  const s = v.trim()
  if (s.length >= 2 && ((s[0] === '"' && s.at(-1) === '"') || (s[0] === "'" && s.at(-1) === "'"))) {
    return s[0] === '"' ? s.slice(1, -1).replace(/\\"/g, '"').replace(/\\n/g, '\n') : s.slice(1, -1).replace(/''/g, "'")
  }
  return s
}

type FrontMatter = { meta: Record<string, string>; sections: Record<string, string>[]; body: string }

/**
 * Splits off the front matter and reads the small YAML subset skills use: `key: value` lines, and
 * a `sections:` list of `- key: value` items. Anything else in it is ignored, never an error.
 */
export function readFrontMatter(text: string): FrontMatter {
  const src = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(src)
  if (!m) return { meta: {}, sections: [], body: src.trim() }
  const meta: Record<string, string> = {}
  const sections: Record<string, string>[] = []
  let inSections = false
  let item: Record<string, string> | null = null
  for (const raw of m[1].split('\n')) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue
    const indent = raw.length - raw.trimStart().length
    const line = raw.trim()
    if (indent === 0) {
      inSections = false
      item = null
      const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line)
      if (!kv) continue
      if (kv[1] === 'sections' && !kv[2].trim()) {
        inSections = true
        continue
      }
      meta[kv[1]] = unquote(kv[2])
      continue
    }
    if (!inSections) continue
    const dash = /^-\s*(.*)$/.exec(line)
    if (dash) {
      item = {}
      sections.push(item)
      const rest = dash[1].trim()
      const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(rest)
      if (kv) item[kv[1]] = unquote(kv[2])
      else if (rest) item.title = unquote(rest)
      continue
    }
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line)
    if (kv && item) item[kv[1]] = unquote(kv[2])
  }
  return { meta, sections, body: src.slice(m[0].length).trim() }
}

function normSections(list: unknown[]): SkillSection[] {
  const seen = new Set<string>()
  const out: SkillSection[] = []
  for (const [i, v] of list.entries()) {
    const o = typeof v === 'string' ? { title: v } : obj(v)
    const title = str(o.title ?? o.name).trim()
    let id = slug(str(o.id) || title, `s${i + 1}`)
    if (!title && !str(o.id)) continue
    while (seen.has(id)) id = `${id}-${i + 1}`
    seen.add(id)
    const sec: SkillSection = { id, title: title || id, hint: str(o.hint ?? o.description ?? o.ask).trim() }
    if (o.standalone === true || /^(true|yes)$/i.test(str(o.standalone).trim())) sec.standalone = true
    out.push(sec)
    if (out.length >= SKILL_SECTIONS_MAX) break
  }
  return out
}

/** The first `# Heading` of a Markdown body, for a skill without a title. */
function firstHeading(body: string): string {
  return /^#\s+(.+)$/m.exec(body)?.[1].trim() ?? ''
}

/** A skill from its Markdown (SKILL.md), plus the other files that came with it. */
export function parseSkill(markdown: string, files: SkillFile[] = [], source: Skill['source'] = 'custom', addedAt = ''): Skill {
  const fm = readFrontMatter(markdown)
  const body = fm.body.slice(0, SKILL_BODY_MAX)
  const name = slug(fm.meta.name ?? '', '') || slug(firstHeading(body), 'skill')
  return {
    name,
    title: (fm.meta.title ?? '').trim() || firstHeading(body) || fm.meta.name || name,
    description: (fm.meta.description ?? '').trim(),
    source,
    body,
    sections: normSections(fm.sections),
    files: limitFiles(files),
    addedAt
  }
}

function limitFiles(files: SkillFile[]): SkillFile[] {
  const out: SkillFile[] = []
  let total = 0
  for (const f of files) {
    if (out.length >= SKILL_FILES_MAX || !f.path) break
    const room = SKILL_FILES_TOTAL_MAX - total
    if (room <= 0) break
    const text = f.text.slice(0, room)
    out.push({ path: f.path, text })
    total += text.length
  }
  return out
}

/** Text files a skill zip may carry; anything else (images, binaries) is left out. */
export const SKILL_TEXT_EXT = /\.(md|markdown|txt|ya?ml|json|toml|py|sh|js|ts|tex|bib|csv)$/i

/**
 * A skill from the files of a dropped zip or folder: SKILL.md (any folder, the shallowest wins),
 * else the only Markdown file, else README.md. Throws when none fits.
 */
export function skillFromFiles(files: SkillFile[], addedAt = ''): Skill {
  const text = files.filter((f) => SKILL_TEXT_EXT.test(f.path) && !/(^|\/)(__MACOSX|\.git)\//.test(f.path))
  const depth = (p: string) => p.split('/').length
  const byDepth = (a: SkillFile, b: SkillFile) => depth(a.path) - depth(b.path)
  const named = (re: RegExp) => text.filter((f) => re.test(f.path.split('/').pop() ?? '')).sort(byDepth)[0]
  const md = text.filter((f) => /\.(md|markdown)$/i.test(f.path))
  const main = named(/^skill\.md$/i) ?? (md.length === 1 ? md[0] : undefined) ?? named(/^readme\.md$/i)
  if (!main) throw new Error('no SKILL.md')
  // other files keep their path relative to the skill's folder
  const dir = main.path.includes('/') ? main.path.slice(0, main.path.lastIndexOf('/') + 1) : ''
  const rest = text
    .filter((f) => f !== main && f.path.startsWith(dir))
    .map((f) => ({ path: f.path.slice(dir.length), text: f.text }))
  return parseSkill(main.text, rest, 'custom', addedAt)
}

/** The paper guide as a skill: its front matter added (the guide file itself has none). */
function paperSkillText(lang: Lang): string {
  const meta =
    lang === 'ko'
      ? '---\nname: paper-writing\ntitle: 논문 작성 안내 (연구노트)\ndescription: 기록에서 논문을 쓰는 방법 — 이야기 잡기, 숫자는 기록에서만, 출판본으로 인용, AI 티 없애기 (.rnote/PAPER_GUIDE.md)\nstage: paper\n---\n\n'
      : '---\nname: paper-writing\ntitle: Paper writing guide (Research Note)\ndescription: How to write the paper from the records: the story, numbers only from the records, citations in their published form, no AI tells (.rnote/PAPER_GUIDE.md)\nstage: paper\n---\n\n'
  return meta + (lang === 'ko' ? paperGuideKo : paperGuideEn)
}

/** A tab's built-in skill as its Markdown (SKILL.md). */
export function builtinSkillText(stage: SkillStage, lang: Lang): string {
  const ko = lang === 'ko'
  switch (stage) {
    case 'design':
      return ko ? DATA_FLOW_KO : DATA_FLOW_EN
    case 'experiment':
      return ko ? skillExperimentKo : skillExperimentEn
    case 'analysis':
      return ko ? skillAnalysisKo : skillAnalysisEn
    case 'paper':
      return paperSkillText(lang)
    case 'library':
      return ko ? skillLibraryKo : skillLibraryEn
  }
}

export function builtinSkill(stage: SkillStage, lang: Lang): Skill {
  return parseSkill(builtinSkillText(stage, lang), [], 'builtin')
}

/** The skill a tab follows: the person's own (uploaded or edited), else the built-in one. */
export function stageSkill(skills: Partial<Record<SkillStage, Skill>>, stage: SkillStage, lang: Lang): Skill {
  return skills[stage] ?? builtinSkill(stage, lang)
}

const fmValue = (v: string) => (/^\s|\s$|^["']|[\n#]|:\s/.test(v) ? JSON.stringify(v) : v)

/** A skill back as its Markdown (SKILL.md): front matter (name, title, description, stage, sections), then the instructions. */
export function skillMarkdown(s: Skill, stage?: SkillStage): string {
  const lines = ['---', `name: ${s.name}`, `title: ${fmValue(s.title)}`]
  if (s.description) lines.push(`description: ${fmValue(s.description)}`)
  if (stage) lines.push(`stage: ${stage}`)
  if (s.sections.length) {
    lines.push('sections:')
    for (const x of s.sections) {
      lines.push(`  - id: ${x.id}`, `    title: ${fmValue(x.title)}`)
      if (x.hint) lines.push(`    hint: ${fmValue(x.hint)}`)
      if (x.standalone) lines.push('    standalone: true')
    }
  }
  lines.push('---', '', s.body)
  return `${lines.join('\n')}\n`
}

/** A stored custom skill, or null when the value isn't one. */
export function normSkill(v: unknown): Skill | null {
  const o = obj(v)
  const body = str(o.body).slice(0, SKILL_BODY_MAX)
  if (!body.trim()) return null
  const files = (Array.isArray(o.files) ? o.files : [])
    .map((f) => ({ path: str(obj(f).path), text: str(obj(f).text) }))
    .filter((f) => f.path)
  return {
    name: slug(str(o.name), 'skill'),
    title: str(o.title).trim() || str(o.name) || 'skill',
    description: str(o.description),
    source: 'custom',
    body,
    sections: normSections(Array.isArray(o.sections) ? o.sections : []),
    files: limitFiles(files),
    addedAt: str(o.addedAt),
    ...(str(o.edited) ? { edited: str(o.edited) } : {})
  }
}

/** The file form: the parsed parts, without the `source` (a stored skill is always custom). */
export function encodeSkill(s: Skill): Record<string, unknown> {
  const out: Record<string, unknown> = { name: s.name, title: s.title, description: s.description, sections: s.sections, body: s.body, addedAt: s.addedAt }
  if (s.files.length) out.files = s.files
  if (s.edited) out.edited = s.edited
  return out
}

export function normSkills(v: unknown): Partial<Record<SkillStage, Skill>> {
  const o = obj(v)
  const out: Partial<Record<SkillStage, Skill>> = {}
  for (const stage of SKILL_STAGES) {
    const s = normSkill(o[stage])
    if (s) out[stage] = s
  }
  return out
}
