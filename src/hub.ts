// The research hub: one file per project, .rnote/project.rnote, that the hub editor shows and
// edits. It holds what people and agents write while designing the research (question, ideas,
// plan, references); later stages (analysis, paper) will add their own sections. Agents edit
// the same JSON file directly, so everything here must tolerate hand-written, partial input:
// normalizeHub() turns any JSON into a complete Hub, and mergeHub() reconciles an outside write
// (an agent, git, another editor) with unsaved edits in the tab.

import { encodeDoc, normDocs, type DesignDoc } from './docs'
import { ARTIFACT_ID_RE, cleanSpec, encodeArtifact, normArtifacts, type Artifact, type ArtifactSpec } from './artifacts'
import { cleanCodeAsk, normCodeView, type CodeAsk, type CodeView } from './code'
import { encodeHypothesis, encodeLogCheck, normHypotheses, normLogCheck, type Hypothesis, type LogCheck } from './hypotheses'
import { cleanNoteDir, normNotes, type NoteEntry } from './notes'
import { encodeModelList, normModelList, type ModelOption } from './models'
import type { Lang } from './i18n'
import { encodeSkill, normSkills, SKILL_STAGES, stageSkill, type Skill, type SkillStage } from './skills'
import { TASK_ID_RE } from './skill-tasks'
import { VERDICTS, type Verdict } from './analysis'
import { normEvalMetrics, type EvalMetric } from './evals'
import { cleanHpPath, HP_MAX_ENTRIES, HP_VALUE_MAX, normHpFile, type HpFile } from './hparams'
import { CONTAINER_RE, normDockerContainers, WORKDIR_RE, type DockerContainer, type DockerStart } from './runner'
import { cleanScriptPath, DOCKER_IMAGE_RE, DOCKER_SCRIPT_MAX, defaultRunner, normDockerImages, normRunner, runnerIsDefault, type DockerImage, type Runner } from './runner'

export const HUB_SCHEMA = 'rnote.project/1'
export const HUB_FILE = 'project.rnote'

export const IDEA_STATUSES = ['new', 'adopted', 'hold', 'dropped'] as const
export type IdeaStatus = (typeof IDEA_STATUSES)[number]

/**
 * An idea card. `text` is its short title; `detail` and `how` keep what it is and how to build it,
 * so neither the person nor an agent has to dig it out of a long conversation. `stage` is the
 * design.flow step it touches. Only adopted ideas belong in the design: `applied` is the status an
 * agent last carried into it ('adopted' once it is in design.flow; another status, or empty, once it
 * is out), so a card waits only when it must go in or come out.
 */
export type Idea = {
  id: string
  text: string
  status: IdeaStatus
  author: string
  note: string
  createdAt: string
  detail: string
  how: string
  stage: string
  applied: string
}

/** The idea must go into the design (adopted) or come out of it (no longer adopted), not done yet. */
export function ideaPending(idea: Idea): boolean {
  return (idea.status === 'adopted') !== (idea.applied === 'adopted')
}
/** Where a reference was used and what for: in the research (the design, a version, the
 *  analysis) or in the paper (a section). `by`: the agent that wrote it, none for the person. */
export type RefUse = { kind: 'research' | 'paper'; where: string; what: string; by?: string; at?: string }
export const REF_USE_KINDS = ['research', 'paper'] as const

/**
 * A paper, document or other source. The research note keeps one list: what was read while
 * designing and changing experiments (uses of kind "research") and what the paper cites (kind
 * "paper", with its BibTeX `key`). `verified`: an agent checked it exists as written.
 */
export type Reference = {
  id: string
  title: string
  url: string
  note: string
  author: string
  authors?: string
  year?: string
  venue?: string
  doi?: string
  arxiv?: string
  key?: string
  verified?: boolean
  uses: RefUse[]
}

const REF_KEY_RE = /^[A-Za-z0-9_:.\/+-]{1,100}$/
const AGENT_BY_RE = /^[a-z][a-z0-9-]{0,15}$/

function normRefUse(v: unknown): RefUse | null {
  const o = obj(v)
  const kind = o.kind === 'paper' ? 'paper' : 'research'
  const where = str(o.where).trim().slice(0, 200)
  const what = str(o.what ?? o.note).trim().slice(0, 1000)
  if (!where && !what) return null
  const u: RefUse = { kind, where, what }
  if (AGENT_BY_RE.test(str(o.by))) u.by = str(o.by)
  if (str(o.at)) u.at = str(o.at).slice(0, 40)
  return u
}

/** The paper's LaTeX template: what was uploaded (its files listed in the note) and where it went. */
export type PaperTemplate = {
  name: string
  /** The .tex file with \documentclass the paper is written into. */
  main: string
  files: string[]
  size: number
  at: string
  /** When rnote.py put it into the paper's folder; until then `upload` holds it. */
  unpacked?: string
}

/** An uploaded template waiting to be unpacked on the machine with the project (base64). */
export type PaperUpload = { name: string; kind: 'zip' | 'tex'; data: string; at: string }

export const PAPER_SECTION_STATUSES = ['todo', 'outline', 'draft', 'polished'] as const
export type PaperSectionStatus = (typeof PAPER_SECTION_STATUSES)[number]
/**
 * A section of the paper. The outline sub-tab sets which sections there are, what each must say
 * (`points`, one bullet each) and what it should cite (`refs`, ids in design.references); the
 * writing sub-tab follows them. `note`: where the writing stands (what is missing, what to fix).
 */
export type PaperSection = { id: string; title: string; status: PaperSectionStatus; note: string; points: string[]; refs: string[]; by?: string; /** A loose length target, in pages. */ pages?: number; /** The figures and tables (artifact ids, src/artifacts.ts) it shows. */ figs?: string[] }
export const PAPER_POINTS_MAX = 60
export const PAPER_POINT_MAX = 1000
export const PAPER_SECTION_REFS_MAX = 40
const REF_ID_RE = /^[A-Za-z0-9_.:-]{1,80}$/

/** The compiled paper (rnote.py paper --compile, or found by paper --check): where it is, relative to
 *  the project; `ok`/`error`: how the last compile went. */
export type PaperPdf = { path: string; at: string; pages: number; size: number; ok?: boolean; error?: string; compiled?: string; layout?: PaperLayout }
/** Where a part of the compiled paper starts: its page, its position in pages from the top of the
 *  first page (2.5: half-way down page 3), and whether it opens its page. */
export type PageMark = { page: number; pos: number; first: boolean }
/** A section heading of the compiled paper and how many pages it runs (`id`: the outline section it is). */
export type LaidSection = { id: string; num: string; title: string; page: number; pages: number; appendix?: boolean }
/** How the compiled paper is laid out (rnote.py measures it; `how`: from the PDF's text, or only the .aux pages). */
export type PaperLayout = { how: 'text' | 'aux'; total: number; end: number; refs?: PageMark; appendix?: PageMark; sections: LaidSection[] }
/** A [CITATION NEEDED] marker left in the LaTeX. */
export type PaperNeeded = { file: string; line: number; what: string }
/** A cited entry that is an arXiv preprint; `published`: the venue a lookup found it published in. */
export type PaperPreprint = { key: string; title: string; published?: string; error?: string }
/** What the paper still lacks (rnote.py paper --check / --refs / --compile, cite --check). `looked`: a
 *  lookup for published versions ran. */
export type PaperChecks = { at: string; needed: PaperNeeded[]; missing: string[]; preprints: PaperPreprint[]; looked: boolean }
const PDF_PATH_RE = /^[A-Za-z0-9_./-]{1,300}\.pdf$/

/** A path the note may open as the paper's PDF: inside the project, not in .rnote, ending in .pdf. */
export function paperPdfPathOk(path: unknown): path is string {
  return typeof path === 'string' && PDF_PATH_RE.test(path) && !path.split('/').some((x) => x === '' || x === '.' || x === '..') && !path.startsWith('.rnote')
}

export type Paper = {
  /** The paper's language. */
  lang: 'en' | 'ko'
  venue: string
  /** The venue's rules the person adds: page limit, anonymity, required sections. */
  guide: string
  /** The paper's story: title, main claim, contributions, which results show them. */
  plan: string
  planBy: string
  /** The folder the paper is written in, relative to the project. */
  dir: string
  template: PaperTemplate | null
  upload: PaperUpload | null
  sections: PaperSection[]
  /** The most pages the paper may have (0: none); whether the references and appendix count toward it. */
  pageLimit: number
  countRefs: boolean
  countAppendix: boolean
  pdf: PaperPdf | null
  checks: PaperChecks | null
}

/** The sections an ML paper starts with until the plan says otherwise. */
export const DEFAULT_PAPER_SECTIONS: [string, string, string][] = [
  ['abstract', 'Abstract', '초록'],
  ['intro', 'Introduction', '서론'],
  ['related', 'Related Work', '관련 연구'],
  ['method', 'Method', '방법'],
  ['experiments', 'Experiments', '실험'],
  ['conclusion', 'Conclusion', '결론']
]

/** Section sets to start from: an ML conference paper, or a journal article (IMRaD). */
export const PAPER_SECTION_PRESETS: Record<'conference' | 'journal', [string, string, string][]> = {
  conference: DEFAULT_PAPER_SECTIONS,
  journal: [
    ['abstract', 'Abstract', '초록'],
    ['intro', 'Introduction', '서론'],
    ['method', 'Methods', '방법'],
    ['results', 'Results', '결과'],
    ['discussion', 'Discussion', '논의'],
    ['conclusion', 'Conclusion', '결론']
  ]
}

/** Pasted or typed lines as bullets: trimmed, a leading "-", "•", "*" or "1." dropped, empty ones left out.
 *  (The note keeps a section's points as they are, empty ones too: one may be being typed.) */
export function cleanPoints(v: unknown): string[] {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split('\n') : []
  return list
    .map((x) => (typeof x === 'string' ? x : '').replace(/^\s*(?:[-•*·]|\d+[.)])\s+/, '').trim().slice(0, PAPER_POINT_MAX))
    .filter(Boolean)
    .slice(0, PAPER_POINTS_MAX)
}

/** A paper template kept in the note at most this big (the zip, before base64). */
export const PAPER_UPLOAD_MAX = 4 * 1024 * 1024
const PAPER_DIR_RE = /^[A-Za-z0-9_.-][A-Za-z0-9_./-]{0,99}$/

export const emptyPaper = (): Paper => ({ lang: 'en', venue: '', guide: '', plan: '', planBy: '', dir: 'paper', template: null, upload: null, sections: [], pageLimit: 0, countRefs: false, countAppendix: false, pdf: null, checks: null })

/** A page count as kept: a quarter-page step from 0 to 200, else 0 (not set). */
export function pageNumber(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  return Number.isFinite(n) && n > 0 && n <= 200 ? Math.round(n * 4) / 4 : 0
}

function normMark(v: unknown): PageMark | undefined {
  const o = obj(v)
  const page = Number(o.page)
  const pos = Number(o.pos)
  return Number.isInteger(page) && page >= 1 && Number.isFinite(pos) && pos >= 0 ? { page, pos, first: o.first === true } : undefined
}

function normLayout(v: unknown): PaperLayout | undefined {
  const o = obj(v)
  const total = Number(o.total)
  if (!Number.isInteger(total) || total < 0 || !Array.isArray(o.sections)) return undefined
  const num = (x: unknown) => (Number.isFinite(Number(x)) ? Math.max(0, Number(x)) : 0)
  const out: PaperLayout = {
    how: o.how === 'aux' ? 'aux' : 'text',
    total,
    end: num(o.end) || total,
    sections: o.sections.slice(0, 80).map(obj).map((x) => {
      const s: LaidSection = { id: str(x.id).slice(0, 40), num: str(x.num).slice(0, 10), title: str(x.title).slice(0, 200), page: Math.max(1, Math.floor(num(x.page))), pages: num(x.pages) }
      if (x.appendix === true) s.appendix = true
      return s
    })
  }
  const refs = normMark(o.refs)
  const app = normMark(o.appendix)
  if (refs) out.refs = refs
  if (app) out.appendix = app
  return out
}

export function paperDirOk(dir: string): boolean {
  return PAPER_DIR_RE.test(dir) && !dir.split('/').some((p) => p === '..' || p === '.' || p === '') && !dir.startsWith('.rnote')
}

function normPaper(v: unknown): Paper {
  const o = obj(v)
  const p = emptyPaper()
  if (o.lang === 'ko') p.lang = 'ko'
  p.venue = str(o.venue).slice(0, 200)
  p.guide = str(o.guide).slice(0, 20000)
  p.plan = str(o.plan).slice(0, 40000)
  if (p.plan && AGENT_BY_RE.test(str(o.planBy))) p.planBy = str(o.planBy)
  const dir = str(o.dir).trim().replace(/\/+$/, '')
  if (dir && paperDirOk(dir)) p.dir = dir
  const t = obj(o.template)
  if (str(t.name) && str(t.main)) {
    p.template = {
      name: str(t.name).slice(0, 200),
      main: str(t.main).slice(0, 300),
      files: (Array.isArray(t.files) ? t.files : []).map(str).filter(Boolean).slice(0, 500),
      size: Number.isFinite(t.size) ? Number(t.size) : 0,
      at: str(t.at)
    }
    if (str(t.unpacked)) p.template.unpacked = str(t.unpacked)
  }
  const u = obj(o.upload)
  if (str(u.data) && str(u.name) && str(u.data).length <= Math.ceil(PAPER_UPLOAD_MAX / 3) * 4 + 4) p.upload = { name: str(u.name).slice(0, 200), kind: u.kind === 'tex' ? 'tex' : 'zip', data: str(u.data), at: str(u.at) }
  const seen = new Set<string>()
  for (const raw of Array.isArray(o.sections) ? o.sections : []) {
    const x = obj(raw)
    const id = str(x.id).trim().slice(0, 40)
    const title = str(x.title).trim().slice(0, 200)
    if (!id || seen.has(id) || !title) continue
    seen.add(id)
    const refs = [...new Set((Array.isArray(x.refs) ? x.refs : []).map(str).filter((r) => REF_ID_RE.test(r)))].slice(0, PAPER_SECTION_REFS_MAX)
    const sec: PaperSection = { id, title, status: PAPER_SECTION_STATUSES.includes(x.status as PaperSectionStatus) ? (x.status as PaperSectionStatus) : 'todo', note: str(x.note).slice(0, 4000), points: (Array.isArray(x.points) ? x.points : []).map((pt) => str(pt).slice(0, PAPER_POINT_MAX)).slice(0, PAPER_POINTS_MAX), refs }
    if (AGENT_BY_RE.test(str(x.by))) sec.by = str(x.by)
    if (pageNumber(x.pages)) sec.pages = pageNumber(x.pages)
    const figs = [...new Set((Array.isArray(x.figs) ? x.figs : []).map(str).filter((f) => ARTIFACT_ID_RE.test(f)))].slice(0, 20)
    if (figs.length) sec.figs = figs
    p.sections.push(sec)
    if (p.sections.length >= 40) break
  }
  p.pageLimit = pageNumber(o.pageLimit)
  p.countRefs = o.countRefs === true
  p.countAppendix = o.countAppendix === true
  const pdf = obj(o.pdf)
  if (paperPdfPathOk(pdf.path)) {
    p.pdf = { path: pdf.path, at: str(pdf.at).slice(0, 40), pages: Number.isFinite(pdf.pages) ? Math.max(0, Math.floor(Number(pdf.pages))) : 0, size: Number.isFinite(pdf.size) ? Number(pdf.size) : 0 }
    if (typeof pdf.ok === 'boolean') p.pdf.ok = pdf.ok
    if (str(pdf.error)) p.pdf.error = str(pdf.error).slice(0, 1500)
    if (str(pdf.compiled)) p.pdf.compiled = str(pdf.compiled).slice(0, 40)
    const layout = normLayout(pdf.layout)
    if (layout) p.pdf.layout = layout
  } else if (pdf.ok === false && str(pdf.error)) {
    // a compile that made no PDF: only its error
    p.pdf = { path: '', at: '', pages: 0, size: 0, ok: false, error: str(pdf.error).slice(0, 1500), compiled: str(pdf.compiled).slice(0, 40) }
  }
  const c = obj(o.checks)
  if (str(c.at)) {
    const list = (v: unknown) => (Array.isArray(v) ? v : []).slice(0, 50).map(obj)
    p.checks = {
      at: str(c.at).slice(0, 40),
      needed: list(c.needed).map((x) => ({ file: str(x.file).slice(0, 300), line: Number.isFinite(x.line) ? Number(x.line) : 0, what: str(x.what).slice(0, 300) })).filter((x) => x.file),
      missing: (Array.isArray(c.missing) ? c.missing : []).map(str).filter(Boolean).slice(0, 50).map((k) => k.slice(0, 100)),
      preprints: list(c.preprints)
        .map((x) => {
          const pp: PaperPreprint = { key: str(x.key).slice(0, 100), title: str(x.title).slice(0, 300) }
          if (str(x.published)) pp.published = str(x.published).slice(0, 200)
          if (str(x.error)) pp.error = str(x.error).slice(0, 200)
          return pp
        })
        .filter((x) => x.key),
      looked: c.looked === true
    }
  }
  return p
}

const paperEmpty = (p: Paper) => JSON.stringify(p) === JSON.stringify(emptyPaper())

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

/** Fields from the earlier fixed layout that the step flow replaced ('background' still shows with the references). */
export const LEGACY_FIELDS: DesignField[] = DESIGN_FIELDS.filter((f) => f !== 'background')
/** The earlier-layout fields that still hold something. */
export function legacyFields(hub: Hub): DesignField[] {
  return LEGACY_FIELDS.filter((f) => hub.design[f].trim())
}

/** How the design screen groups the fields (ideas and references are their own sections). */
export const DESIGN_SECTIONS: { id: 'question' | 'ideas' | 'plan' | 'refs'; fields: DesignField[] }[] = [
  { id: 'question', fields: ['question', 'goal', 'success'] },
  { id: 'ideas', fields: [] },
  { id: 'plan', fields: ['hypothesis', 'variables', 'baseline', 'metrics', 'data', 'plan', 'resources', 'risks'] },
  { id: 'refs', fields: ['background'] }
]

/**
 * One message of the design conversation; `role` is 'me' or the agent that wrote it. `task`: the
 * button that sent it rather than typing (re-summarise, polish, a skill's own button), sent to the
 * conversation's agent like a message; the screen shows it as a small label.
 */
/** One conversation serves every tab; `stage` is the tab a message was sent from (absent: design). */
/** `suggest`: on an agent's answer, what the person might send next (shown faintly in the empty chat box). */
export type ChatMessage = { id: string; role: string; text: string; createdAt: string; task?: string; stage?: SkillStage; suggest?: string[] }

/** At most this many suggested next messages, each at most this long. */
export const SUGGEST_MAX = 3
export const SUGGEST_LEN = 200

export const FLOW_STATUSES = ['todo', 'discussing', 'decided'] as const
export type FlowStatus = (typeof FLOW_STATUSES)[number]
/**
 * One node of the design's data-flow graph (a dataset, a preprocessing, a model, a fusion…). The
 * agent keeps these in step with the conversation; people edit, add, connect and move them too.
 */
export type FlowStage = {
  id: string
  title: string
  /** What sort of step it is: one of the skill's sections (data, model…), or 'merge' / 'other'. */
  kind: string
  /** The nodes whose data comes into this one (the edges, pointing here). */
  inputs: string[]
  summary: string
  /** Concrete decisions and settings, one per entry. */
  points: string[]
  /** What this step hands to the next (shape, size, format). */
  output: string
  /** Questions not settled yet. */
  open: string[]
  status: FlowStatus
  /** Where a person placed it in the drawing; without it the layout places it. `down` marks a
   *  place in the top-to-bottom drawing: places from the older left-to-right one are dropped. */
  pos?: { x: number; y: number; down: true }
}

export type Design = Record<DesignField, string> & {
  ideas: Idea[]
  references: Reference[]
  chat: ChatMessage[]
  /** The conversation's id; a new one (after clearing) starts the agent afresh. */
  chatId: string
  flow: FlowStage[]
}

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
  /** The first turn of a design conversation (later turns reach its agent through the file); or
   *  `job`: start a training run, `prompt` being its command (no agent involved);
   *  `hparams`: change values in the config file, `prompt` being its path;
   *  `version`: open a draft ("New version") or discard one, `prompt` being 'new' or 'discard';
   *  `note`: start a new note in a folder of the project, `prompt` being its folder;
   *  `artifact`: make a figure or table from the records (rnote.py figure / table);
   *  `setup`: get the project ready for experiments (tools, agent rules, git), `prompt` being the
   *  language of the guides;
   *  `code`: read a version's code back into the note, or copy it out (rnote.py code). */
  kind?: 'chat' | 'job' | 'hparams' | 'version' | 'note' | 'artifact' | 'setup' | 'code'
  chat?: string
  /** For a job: what `rnote.py run` gets besides the command. */
  job?: JobStart
  /** For hparams: the values to write (only if the file is still as it was read). */
  hparams?: HpEdit
  /** For version: the version to copy, or the draft to discard. */
  version?: VersionAction
  /** For note: the new note's folder and title. */
  note?: { dir: string; title: string }
  /** For artifact: what to make (checked again before it reaches rnote.py). */
  artifact?: ArtifactSpec
  /** For code: which version, and against which. */
  code?: CodeAsk
  /** The terminal the agent was launched in, written by the helper. */
  terminalId?: string
}

/**
 * The design conversation's agent waiting for the next message in its own terminal (written by
 * .rnote/agent/chat_wait.py, which the agent runs between turns). While it is fresh, a new message
 * only has to reach the file: no new agent, no context sent again.
 */
export type Listener = {
  chat: string
  agent: string
  /** Which waiting agent owns the conversation; a newer one takes over and the old one stops. */
  token: string
  /** Waiting (or answering) until this time; after it the hub starts a new agent. */
  until: string
  /** Answering a message it just took (rather than waiting). */
  busy: boolean
  /** The last of the person's messages it took. */
  seen: string
  /** Idea statuses already handed to the agent (id → status), so none is handed over twice. */
  ideas: Record<string, string>
  /** The agent's process and the machine it runs on: the helper there frees the conversation once
   *  the process is gone (its terminal was closed). */
  pid?: number
  host?: string
}
/**
 * A long command (training) started with `rnote.py run`: its detached runner keeps this summary
 * current (the full record is .rnote/jobs/<id>.json). The note writes only `stop`.
 */
export const JOB_STATUSES = ['starting', 'running', 'finished', 'failed', 'stopped', 'lost'] as const
export type JobStatus = (typeof JOB_STATUSES)[number]
export const JOB_ID_RE = /^j-\d{8}-\d{6}-[0-9a-f]{4,8}$/
export type Job = {
  id: string
  status: JobStatus
  version?: string
  title?: string
  author?: string
  gpu?: string
  command: string
  createdAt?: string
  startedAt?: string
  endedAt?: string
  /** The runner writes at least every few minutes while it runs. */
  heartbeatAt?: string
  exitCode?: number
  note?: string
  /** The latest metrics of its rnote.log run (final ones win). */
  metrics?: Record<string, number | string>
  runs?: string[]
  /** The last lines of its output. */
  tail?: string
  /** Set by the note: please stop (the runner checks the file). */
  stop?: string
  /** When the runner took the stop. */
  stoppedAt?: string
  /** Ran in a container of this image ("(script)": the person's run script names it). */
  image?: string
  /** Started by this run script on the server. */
  script?: string
  /** Where it ran: on the server (host) or in docker with the default script, a written one, or a script file. */
  use?: JobUse
  /** The command it ran when that differs from `command` (which is how it is shown). */
  runCommand?: string
  /** The hyperparameter config it started with (a copy is in its .rnote/jobs record). */
  config?: string
  /** That config's text as it was at the start (the newest runs only; small configs only). */
  configText?: string
  /** use 'exec': the existing container it ran in, and the project's path there. */
  container?: string
  workdir?: string
  /** A short trial (rnote.py run --trial): no version, nothing locked, no training record. */
  trial?: boolean
}
/** The longest config text a job entry keeps (python/rnote.py HUB_CONFIG_MAX). */
export const JOB_CONFIG_MAX = 8 * 1024
export const JOB_USES = ['host', 'default', 'text', 'file', 'exec'] as const
export type JobUse = (typeof JOB_USES)[number]
/** A running job's runner writes the file at least this often; much longer means it may be gone. */
export const JOB_SILENT_MS = 15 * 60 * 1000

/** A training run the note asks to start (the command itself travels as the request's prompt).
 *  With `docker`, it runs in a container (an image, and the person's run script if any). */
export type JobStart = { title: string; version: string; gpu: string; docker?: DockerStart }
const VERSION_ARG_RE = /^v?\d{1,6}$/
const GPU_ARG_RE = /^[0-9, ]{0,40}$/

/** The start fields as `rnote.py run` may take them, or null when one isn't safe to pass on. */
export function cleanJobStart(v: unknown): JobStart | null {
  const o = obj(v)
  const title = str(o.title).replace(/\s+/g, ' ').trim().slice(0, 200)
  const version = str(o.version).trim()
  const gpu = str(o.gpu).replace(/\s+/g, '')
  if ((version && !VERSION_ARG_RE.test(version)) || !GPU_ARG_RE.test(gpu)) return null
  if (o.docker === undefined || o.docker === null || o.docker === false) return { title, version, gpu }
  const dk = obj(o.docker)
  const container = str(dk.container).trim()
  if (container) {
    const workdir = str(dk.workdir).trim()
    if (!CONTAINER_RE.test(container) || (workdir && !WORKDIR_RE.test(workdir))) return null
    return { title, version, gpu, docker: { image: '', script: '', scriptFile: '', container, workdir, asUser: dk.asUser !== false } }
  }
  const image = str(dk.image).trim()
  const script = str(dk.script)
  const rawFile = str(dk.scriptFile).trim()
  const scriptFile = cleanScriptPath(rawFile)
  if (rawFile && !scriptFile) return null
  if ((image && !DOCKER_IMAGE_RE.test(image)) || (!image && !script.trim() && !scriptFile) || script.length > DOCKER_SCRIPT_MAX) return null
  return { title, version, gpu, docker: { image, script: scriptFile ? '' : script, scriptFile } }
}

/** Values to write into the config file `file`, read when it had this mtime. */
export type HpEdit = { file: string; mtime: number; edits: Record<string, string> }

export function cleanHpEdit(v: unknown): HpEdit | null {
  const o = obj(v)
  const file = cleanHpPath(str(o.file))
  const mtime = typeof o.mtime === 'number' && Number.isFinite(o.mtime) ? o.mtime : -1
  const edits: Record<string, string> = {}
  for (const [k, val] of Object.entries(obj(o.edits)).slice(0, HP_MAX_ENTRIES)) {
    if (typeof val !== 'string' || !k || k.length > 200 || val.length > HP_VALUE_MAX || /[\n\r]/.test(val)) return null
    edits[k] = val
  }
  return file && mtime >= 0 && Object.keys(edits).length ? { file, mtime, edits } : null
}

export type HelperInfo = {
  protocol: number
  version: string
  nonce: string
  seenAt: string
  /** Codex's model list on the server, so the PC can offer the models the server really has. */
  codexModels?: ModelOption[]
  /** The docker images on the server, so the PC can offer them. */
  dockerImages?: DockerImage[]
  /** The hyperparameter config on the server, so the PC can show and edit it. */
  hparams?: HpFile
  /** The containers on the server, so the PC can pick one to run in. */
  dockerContainers?: DockerContainer[]
  /** The project is in no git repository, so versions can't keep their code. */
  noGit?: true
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
  /** A person's own skill per stage; a stage without one uses the built-in skill. */
  skills: Partial<Record<SkillStage, Skill>>
  /** The conversation's agent waiting for the next message; only chat_wait.py writes it. */
  listener: Listener | null
  /** Runs started with `rnote.py run`, oldest first; their runner writes them. */
  jobs: Job[]
  /** Where runs happen (on the server, or in a docker container); rnote.py reads it too. */
  runner: Runner
  /** Each version's data-flow graph (a copy of its source's, or of the design's, made by rnote.py
   *  when the version opens; a draft's is changed here). */
  versionFlows: Record<string, FlowStage[]>
  /** A draft's title and idea as the person typed them; rnote.py moves them into the record when
   *  training starts. */
  versionNotes: Record<string, VersionNote>
  /** Every version and run as one JSON text (python/rnote.py keeps it current); read-only here. */
  records: string
  /** A run an agent got ready (`rnote.py prepare`) for the person to check and start; it fills
   *  the start form. Cleared when a run starts. */
  nextRun: NextRun | null
  /** The analysis tab: verdicts and readings of each version's result, and the overall reading
   *  (an agent writes them with `rnote.py analysis`; the person can change them). */
  analysis: Analysis
  /** The paper tab: its template, plan and sections (the text itself is LaTeX in the project). */
  paper: Paper
  /** Design documents brought from outside (a design brief, an earlier proposal) that the design
   *  starts from (src/docs.ts). */
  docs: DesignDoc[]
  /** Each version's hypotheses, by version id (src/hypotheses.ts); rnote.py hypo writes them. */
  hypotheses: Record<string, Hypothesis[]>
  /** What the training code logs, as rnote.py last checked it (a trial run or a recorded run). */
  logCheck: LogCheck | null
  /** Figures and tables made from the records (src/artifacts.ts); rnote.py figure / table write them. */
  artifacts: Artifact[]
  /** The version's code last asked for (src/code.ts); rnote.py code writes it. */
  codeView: CodeView | null
  /** The metrics the Evaluation tab's table shows (src/evals.ts): the person picks them there, or an
   *  agent from the design with `rnote.py eval --metrics`. */
  evalMetrics: EvalMetric[]
  /** The note's folder in the project ('' for the project's own note in .rnote/), and every note
   *  of the project: written by the worker or server helper, which know where the file is (the
   *  note itself is only handed its text). */
  dir: string
  notes: NoteEntry[]
  /** The folder this note moved to (rnote.py note move): what is left at the top only points there. */
  movedTo: string
  /** Keys this version doesn't know, kept so an older plugin never drops a newer one's data. */
  extra: Record<string, unknown>
}

/**
 * What the person typed for a draft in the note: its title and idea, and `pending`, the graph nodes
 * they changed that the code doesn't have yet (an agent clears them with `rnote.py flow`).
 */
export type VersionNote = { title?: string; idea?: string; pending?: string[] }

/** One version's verdict (none: the tab's own from the numbers), reading and the version it is
 *  compared with (none: its nearest ancestor with the metric). `by`: the agent that wrote them,
 *  none when the person did. */
export type VersionVerdict = { verdict?: Verdict; note?: string; vs?: string; by?: string }

export type Analysis = {
  /** The metric results are compared by (none: the one most versions report). */
  metric: string
  /** What the results say overall: findings, what worked, what didn't, what to try next. */
  summary: string
  summaryBy: string
  versions: Record<string, VersionVerdict>
}

export const emptyAnalysis = (): Analysis => ({ metric: '', summary: '', summaryBy: '', versions: {} })

const BY_RE = /^[a-z][a-z0-9-]{0,15}$/

export function normAnalysis(v: unknown): Analysis {
  const o = obj(v)
  const a = emptyAnalysis()
  a.metric = str(o.metric).trim().slice(0, 100)
  a.summary = str(o.summary).slice(0, 20000)
  if (a.summary && BY_RE.test(str(o.summaryBy))) a.summaryBy = str(o.summaryBy)
  for (const [k, raw] of Object.entries(obj(o.versions))) {
    if (!VERSION_KEY_RE.test(k)) continue
    const n = obj(raw)
    const e: VersionVerdict = {}
    if (VERDICTS.includes(n.verdict as Verdict)) e.verdict = n.verdict as Verdict
    if (typeof n.note === 'string' && n.note.trim()) e.note = n.note.slice(0, 4000)
    if (typeof n.vs === 'string' && VERSION_KEY_RE.test(n.vs) && n.vs !== k) e.vs = n.vs
    const any = !!(e.verdict || e.note || e.vs)
    if (any && BY_RE.test(str(n.by))) e.by = str(n.by)
    if (any) a.versions[k] = e
  }
  return a
}

const analysisEmpty = (a: Analysis) => !a.metric && !a.summary && !Object.keys(a.versions).length
export type NextRun = { command: string; title: string; gpu: string; version: string; by: string; at: string }

function normNextRun(v: unknown): NextRun | null {
  const o = obj(v)
  const command = str(o.command).slice(0, 4000)
  if (!command.trim() || !str(o.at)) return null
  return { command, title: str(o.title).slice(0, 200), gpu: str(o.gpu).slice(0, 64), version: VERSION_KEY_RE.test(str(o.version)) ? str(o.version) : '', by: str(o.by).slice(0, 40), at: str(o.at) }
}
export const VERSION_KEY_RE = /^v\d{3,6}$/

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
  const applied = IDEA_STATUSES.includes(o.applied as IdeaStatus) && o.applied !== 'new' ? (o.applied as string) : ''
  return {
    id: str(o.id) || `i-${i}`,
    text,
    status,
    author: str(o.author) || 'me',
    note: str(o.note ?? o.comment),
    createdAt: str(o.createdAt),
    detail: str(o.detail ?? o.description),
    how: str(o.how ?? o.implementation),
    stage: str(o.stage),
    applied
  }
}

function normRef(v: unknown, i: number): Reference | null {
  const o = typeof v === 'string' ? { title: v } : obj(v)
  const title = str(o.title ?? o.name)
  const url = str(o.url ?? o.link)
  if (!title.trim() && !url.trim()) return null
  const r: Reference = { id: str(o.id) || `r-${i}`, title, url, note: str(o.note ?? o.summary), author: str(o.author) || 'me', uses: [] }
  for (const k of ['authors', 'year', 'venue', 'doi', 'arxiv'] as const) {
    const x = str(o[k]).trim().slice(0, k === 'authors' ? 1000 : 300)
    if (x) r[k] = x
  }
  if (REF_KEY_RE.test(str(o.key))) r.key = str(o.key)
  if (o.verified === true) r.verified = true
  r.uses = (Array.isArray(o.uses) ? o.uses : []).map(normRefUse).filter((x): x is RefUse => !!x).slice(0, 100)
  return r
}

function normRequest(v: unknown, i: number): AgentRequest | null {
  const o = obj(v)
  if (!str(o.agent)) return null
  const status = REQUEST_STATUSES.includes(o.status as RequestStatus) ? (o.status as RequestStatus) : 'pending'
  const r: AgentRequest = { id: str(o.id) || `q-${i}`, agent: str(o.agent), prompt: str(o.prompt), status, createdAt: str(o.createdAt), nonce: str(o.nonce), handledAt: str(o.handledAt), error: str(o.error) }
  if (str(o.model)) r.model = str(o.model)
  if (str(o.effort)) r.effort = str(o.effort)
  if (o.kind === 'chat') {
    r.kind = 'chat'
    if (str(o.chat)) r.chat = str(o.chat)
  }
  if (o.kind === 'job') {
    r.kind = 'job'
    const job = o.job && typeof o.job === 'object' ? cleanJobStart(o.job) : null
    if (job) r.job = job // a request without it is never run
  }
  if (o.kind === 'hparams') {
    r.kind = 'hparams'
    const hp = o.hparams && typeof o.hparams === 'object' ? cleanHpEdit(o.hparams) : null
    if (hp) r.hparams = hp
  }
  if (o.kind === 'version') {
    r.kind = 'version'
    // a request whose version was dropped as malformed must not read back as "copy the newest"
    const va = o.version && typeof o.version === 'object' ? cleanVersionAction(r.prompt, o.version) : null
    if (va) r.version = va
  }
  if (o.kind === 'note') {
    r.kind = 'note'
    const n = obj(o.note)
    const dir = cleanNoteDir(n.dir)
    if (dir) r.note = { dir, title: str(n.title).trim().slice(0, 200) }
  }
  if (o.kind === 'artifact') {
    r.kind = 'artifact'
    const spec = cleanSpec(o.artifact)
    if (spec) r.artifact = spec
  }
  if (o.kind === 'setup') r.kind = 'setup'
  if (o.kind === 'code') {
    r.kind = 'code'
    const ask = cleanCodeAsk(o.code)
    if (ask) r.code = ask
  }
  if (str(o.terminalId)) r.terminalId = str(o.terminalId)
  return r
}

/** "New version" (copy `from`, default the newest) or discarding the draft `discard`. */
export type VersionAction = { from?: string; discard?: string }

export function cleanVersionAction(action: string, v: unknown): VersionAction | null {
  const o = obj(v)
  if (action === 'new') {
    const from = str(o.from)
    if (from && !VERSION_KEY_RE.test(from)) return null
    return from ? { from } : {}
  }
  if (action === 'discard') {
    const id = str(o.discard)
    return VERSION_KEY_RE.test(id) ? { discard: id } : null
  }
  return null
}

const lines = (v: unknown): string[] =>
  (Array.isArray(v) ? v.map(str) : typeof v === 'string' ? v.split('\n') : []).map((x) => x.replace(/^\s*[-*•]\s+/, '').trim()).filter(Boolean)

function normChat(v: unknown, i: number): ChatMessage | null {
  const o = typeof v === 'string' ? { text: v } : obj(v)
  const text = str(o.text ?? o.content ?? o.message)
  if (!text.trim()) return null
  const role = str(o.role ?? o.author ?? o.from).toLowerCase()
  const m: ChatMessage = { id: str(o.id) || `m-${i}`, role: !role || role === 'user' || role === 'person' ? 'me' : role, text, createdAt: str(o.createdAt ?? o.at) }
  if (typeof o.task === 'string' && TASK_ID_RE.test(o.task)) m.task = o.task
  if (SKILL_STAGES.includes(o.stage as SkillStage) && o.stage !== 'design') m.stage = o.stage as SkillStage
  const sug = Array.isArray(o.suggest) ? o.suggest : Array.isArray(o.suggestions) ? o.suggestions : []
  const suggest = [...new Set(sug.filter((x): x is string => typeof x === 'string').map((x) => x.replace(/\s+/g, ' ').trim()).filter((x) => x && x.length <= SUGGEST_LEN))].slice(0, SUGGEST_MAX)
  if (m.role !== 'me' && suggest.length) m.suggest = suggest
  return m
}

/** What the person might send next: the newest answer's suggestions, while it is the last message. */
export function chatSuggestions(hub: Hub): string[] {
  const last = hub.design.chat[hub.design.chat.length - 1]
  return last && last.role !== 'me' ? last.suggest ?? [] : []
}

function normFlow(v: unknown, i: number): FlowStage | null {
  const o = obj(v)
  const id = str(o.id).trim()
  const title = str(o.title ?? o.name).trim()
  if (!id && !title) return null
  const status = FLOW_STATUSES.includes(o.status as FlowStatus) ? (o.status as FlowStatus) : 'todo'
  const node: FlowStage = {
    id: id || `s${i + 1}`,
    title: title || id,
    kind: str(o.kind ?? o.type).trim().slice(0, 32),
    inputs: nodeInputs(o.inputs ?? o.from),
    summary: str(o.summary),
    points: lines(o.points ?? o.decisions),
    output: str(o.output ?? o.out),
    open: lines(o.open ?? o.questions),
    status
  }
  const pos = obj(o.pos)
  if (pos.down === true && Number.isFinite(pos.x) && Number.isFinite(pos.y)) node.pos = { x: clampPos(pos.x as number), y: clampPos(pos.y as number), down: true }
  return node
}

const clampPos = (v: number) => Math.round(Math.min(20000, Math.max(0, v)))

/** The ids a node takes data from (a single id is fine too). */
function nodeInputs(v: unknown): string[] {
  const list = (Array.isArray(v) ? v : typeof v === 'string' ? [v] : []).map((x) => str(x).trim()).filter(Boolean)
  return [...new Set(list)].slice(0, 24)
}

/**
 * A flow from before the graph (a plain list of steps, no inputs anywhere) becomes a chain in its
 * order. The built-in skill's problem statement is not a step data passes through, so it stays apart.
 */
function chainOldFlow(raw: unknown[], flow: FlowStage[]): void {
  if (!flow.length || raw.some((v) => { const o = obj(v); return 'inputs' in o || 'from' in o })) return
  let prev = ''
  for (const n of flow) {
    if (n.id === 'problem') continue
    if (!n.kind) n.kind = n.id
    if (prev) n.inputs = [prev]
    prev = n.id
  }
  const problem = flow.find((n) => n.id === 'problem')
  if (problem && !problem.kind) problem.kind = 'problem'
}

function normHelper(v: unknown): HelperInfo | null {
  const o = obj(v)
  const protocol = typeof o.protocol === 'number' ? o.protocol : 0
  if (!protocol) return null
  const info: HelperInfo = { protocol, version: str(o.version), nonce: str(o.nonce), seenAt: str(o.seenAt) }
  const models = normModelList(o.codexModels)
  if (models.length) info.codexModels = models
  const images = normDockerImages(o.dockerImages)
  if (images.length) info.dockerImages = images
  const containers = normDockerContainers(o.dockerContainers)
  if (containers.length) info.dockerContainers = containers
  const hp = normHpFile(o.hparams)
  if (hp) info.hparams = hp
  if (o.noGit === true) info.noGit = true
  return info
}

function normListener(v: unknown): Listener | null {
  const o = obj(v)
  const ideas: Record<string, string> = {}
  for (const [k, v] of Object.entries(obj(o.ideas))) if (typeof v === 'string') ideas[k] = v
  const l: Listener = { chat: str(o.chat), agent: str(o.agent), token: str(o.token), until: str(o.until), busy: o.busy === true, seen: str(o.seen), ideas }
  if (typeof o.pid === 'number' && Number.isInteger(o.pid) && o.pid > 1) l.pid = o.pid
  if (str(o.host)) l.host = str(o.host).slice(0, 255)
  return l.chat && l.agent && l.token && l.until ? l : null
}

const JOB_TEXT = ['version', 'title', 'author', 'gpu', 'image', 'script', 'runCommand', 'config', 'container', 'workdir', 'createdAt', 'startedAt', 'endedAt', 'heartbeatAt', 'note', 'tail', 'stop', 'stoppedAt'] as const

function normJob(v: unknown): Job | null {
  const o = obj(v)
  const id = str(o.id)
  if (!JOB_ID_RE.test(id)) return null
  const status = JOB_STATUSES.includes(o.status as JobStatus) ? (o.status as JobStatus) : 'lost'
  const job: Job = { id, status, command: str(o.command).slice(0, 300) }
  for (const k of JOB_TEXT) {
    const t = str(o[k]).slice(0, k === 'tail' ? 4000 : 300)
    if (t) job[k] = t
  }
  if (typeof o.exitCode === 'number' && Number.isFinite(o.exitCode)) job.exitCode = o.exitCode
  if (JOB_USES.includes(o.use as JobUse)) job.use = o.use as JobUse
  const metrics: Record<string, number | string> = {}
  for (const [k, m] of Object.entries(obj(o.metrics)).slice(0, 12)) {
    if (typeof m === 'number' && Number.isFinite(m)) metrics[k.slice(0, 40)] = m
    else if (typeof m === 'string') metrics[k.slice(0, 40)] = m.slice(0, 40)
  }
  if (Object.keys(metrics).length) job.metrics = metrics
  const runs = (Array.isArray(o.runs) ? o.runs : []).map(str).filter(Boolean).slice(-5)
  if (runs.length) job.runs = runs
  if (o.trial === true) job.trial = true
  if (job.config && typeof o.configText === 'string' && o.configText.length <= JOB_CONFIG_MAX) job.configText = o.configText
  return job
}

/** Started or running, but its runner hasn't written in a long while (the server may be down). */
export function jobSilent(job: Job, now = Date.now()): boolean {
  if (job.status !== 'running' && job.status !== 'starting') return false
  const at = Date.parse(job.heartbeatAt ?? job.startedAt ?? job.createdAt ?? '')
  return !Number.isFinite(at) || now - at > JOB_SILENT_MS
}

/** The agent waiting in this conversation, if it is still there. */
export function liveListener(hub: Hub, agent: string, now = Date.now()): Listener | null {
  const l = hub.listener
  if (!l || l.chat !== hub.design.chatId || l.agent !== agent) return null
  const until = Date.parse(l.until)
  return Number.isFinite(until) && until > now ? l : null
}

/** How long an unanswered message still counts as being worked on when the screen opens again. */
export const PENDING_TURN_MS = 30 * 60 * 1000

/**
 * The person's newest message has no answer yet: rebuilt from the file, so the "writing an answer"
 * line comes back when the screen is opened again (it lives only in the screen otherwise).
 * `relay`: an agent waits in this conversation and takes the message from the file.
 */
export function pendingTurn(hub: Hub, fallbackAgent: string, now = Date.now()): { agent: string; at: number; relay: boolean; msgId: string } | null {
  const list = hub.design.chat
  const last = list[list.length - 1]
  if (!last || last.role !== 'me') return null
  const at = Date.parse(last.createdAt)
  if (!Number.isFinite(at) || now - at > PENDING_TURN_MS || at - now > 60000) return null
  const l = hub.listener
  if (l && l.chat === hub.design.chatId && hub.design.chatId) return { agent: l.agent, at, relay: true, msgId: last.id }
  let agent = fallbackAgent
  for (const r of hub.requests) if (r.kind === 'chat' && r.chat === hub.design.chatId && r.status !== 'failed') agent = r.agent
  return { agent, at, relay: false, msgId: last.id }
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
  return {
    schema: HUB_SCHEMA,
    title: '',
    titleCandidates: [],
    createdAt,
    design: { ...design, ideas: [], references: [], chat: [], chatId: '', flow: [] },
    filledBy: {},
    requests: [],
    helper: null,
    skills: {},
    listener: null,
    jobs: [],
    runner: defaultRunner(),
    versionFlows: {},
    versionNotes: {},
    records: '',
    nextRun: null,
    analysis: emptyAnalysis(),
    paper: emptyPaper(),
    docs: [],
    hypotheses: {},
    logCheck: null,
    artifacts: [],
    codeView: null,
    evalMetrics: [],
    dir: '',
    notes: [],
    movedTo: '',
    extra: {}
  }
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
  hub.design.chat = uniqueIds((Array.isArray(d.chat) ? d.chat : []).map(normChat).filter((x): x is ChatMessage => !!x))
  hub.design.chatId = str(d.chatId)
  const rawFlow = Array.isArray(d.flow) ? d.flow : []
  hub.design.flow = uniqueIds(rawFlow.map(normFlow).filter((x): x is FlowStage => !!x))
  chainOldFlow(rawFlow, hub.design.flow)
  for (const [k, v] of Object.entries(obj(o.filledBy))) if (typeof v === 'string' && v) hub.filledBy[k] = v
  hub.requests = uniqueIds((Array.isArray(o.requests) ? o.requests : []).map(normRequest).filter((x): x is AgentRequest => !!x))
  hub.helper = normHelper(o.helper)
  hub.skills = normSkills(o.skills)
  hub.listener = normListener(o.listener)
  hub.jobs = uniqueIds((Array.isArray(o.jobs) ? o.jobs : []).map(normJob).filter((x): x is Job => !!x)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  hub.runner = normRunner(o.runner)
  for (const [k, v] of Object.entries(obj(o.versionFlows))) {
    if (!VERSION_KEY_RE.test(k) || !Array.isArray(v)) continue
    hub.versionFlows[k] = uniqueIds(v.map(normFlow).filter((x): x is FlowStage => !!x))
  }
  for (const [k, v] of Object.entries(obj(o.versionNotes))) {
    if (!VERSION_KEY_RE.test(k)) continue
    const n = obj(v)
    const note: VersionNote = {}
    if (typeof n.title === 'string') note.title = n.title.slice(0, 300)
    if (typeof n.idea === 'string') note.idea = n.idea.slice(0, 2000)
    if (Array.isArray(n.pending)) {
      const ids = [...new Set(n.pending.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.slice(0, 64)))].slice(0, 200)
      if (ids.length) note.pending = ids
    }
    if (Object.keys(note).length) hub.versionNotes[k] = note
  }
  hub.records = typeof o.records === 'string' ? o.records : ''
  hub.nextRun = normNextRun(o.nextRun)
  hub.analysis = normAnalysis(o.analysis)
  hub.paper = normPaper(o.paper)
  hub.docs = normDocs(o.docs)
  hub.hypotheses = normHypotheses(o.hypotheses)
  hub.logCheck = normLogCheck(o.logCheck)
  hub.artifacts = normArtifacts(o.artifacts)
  hub.codeView = normCodeView(o.codeView)
  hub.evalMetrics = normEvalMetrics(o.evalMetrics)
  hub.dir = cleanNoteDir(o.dir) ?? ''
  hub.notes = normNotes(o.notes)
  hub.movedTo = cleanNoteDir(o.movedTo) ?? ''
  for (const [k, v] of Object.entries(o)) if (!['schema', 'title', 'titleCandidates', 'createdAt', 'design', 'filledBy', 'requests', 'helper', 'skills', 'listener', 'jobs', 'runner', 'versionFlows', 'versionNotes', 'records', 'nextRun', 'analysis', 'paper', 'docs', 'hypotheses', 'logCheck', 'artifacts', 'codeView', 'evalMetrics', 'dir', 'notes', 'movedTo'].includes(k)) hub.extra[k] = v
  // unknown design keys survive too
  const knownDesign = new Set<string>([...DESIGN_FIELDS, 'ideas', 'references', 'chat', 'chatId', 'flow'])
  const extraDesign = Object.fromEntries(Object.entries(d).filter(([k]) => !knownDesign.has(k)))
  if (Object.keys(extraDesign).length) hub.extra.__design = extraDesign
  return hub
}

/** The file text: stable key order and indentation so agents and git diffs read it easily. */
export function encodeHub(hub: Hub): string {
  const { __design, ...extra } = hub.extra as Record<string, unknown>
  const { chat, chatId, flow, ...fields } = hub.design
  // the conversation and its summary first: they are what agents read and write most
  // an idea's empty optional fields stay out of the file
  const ideas = fields.ideas.map(({ detail, how, stage, applied, ...rest }) => ({ ...rest, ...(detail ? { detail } : {}), ...(how ? { how } : {}), ...(stage ? { stage } : {}), ...(applied ? { applied } : {}) }))
  const design: Record<string, unknown> = { flow, ...fields, ideas, chat, ...(chatId ? { chatId } : {}), ...(obj(__design)) }
  const tail: Record<string, unknown> = {}
  const skills = Object.entries(hub.skills).filter(([, v]) => !!v)
  if (skills.length) tail.skills = Object.fromEntries(skills.map(([k, v]) => [k, encodeSkill(v as Skill)]))
  if (!runnerIsDefault(hub.runner)) tail.runner = hub.runner
  if (hub.nextRun) tail.nextRun = hub.nextRun
  if (hub.jobs.length) tail.jobs = hub.jobs
  if (hub.requests.length) tail.requests = hub.requests
  if (hub.listener) {
    const { ideas, ...listener } = hub.listener
    tail.listener = Object.keys(ideas).length ? hub.listener : listener
  }
  if (hub.helper) {
    const { codexModels, dockerImages, ...helper } = hub.helper
    tail.helper = { ...helper, ...(codexModels?.length ? { codexModels: encodeModelList(codexModels) } : {}), ...(dockerImages?.length ? { dockerImages } : {}) }
  }
  if (Object.keys(hub.versionNotes).length) tail.versionNotes = hub.versionNotes
  if (Object.keys(hub.versionFlows).length) tail.versionFlows = hub.versionFlows
  if (!analysisEmpty(hub.analysis)) {
    const { summaryBy, ...rest } = hub.analysis
    tail.analysis = summaryBy ? hub.analysis : rest
  }
  if (!paperEmpty(hub.paper)) {
    const { template, upload, planBy, pdf, checks, ...rest } = hub.paper
    // the uploaded template last: one long line
    tail.paper = { ...rest, ...(planBy ? { planBy } : {}), ...(pdf ? { pdf } : {}), ...(checks ? { checks } : {}), ...(template ? { template } : {}), ...(upload ? { upload } : {}) }
  }
  const head: Record<string, unknown> = { schema: HUB_SCHEMA, title: hub.title }
  if (hub.titleCandidates.length) head.titleCandidates = hub.titleCandidates
  if (Object.keys(hub.hypotheses).length) tail.hypotheses = Object.fromEntries(Object.entries(hub.hypotheses).map(([k, v]) => [k, v.map(encodeHypothesis)]))
  if (hub.logCheck) tail.logCheck = encodeLogCheck(hub.logCheck)
  if (hub.artifacts.length) tail.artifacts = hub.artifacts.map(encodeArtifact)
  if (hub.evalMetrics.length) tail.evalMetrics = hub.evalMetrics
  if (hub.docs.length) tail.docs = hub.docs.map(encodeDoc)
  if (hub.dir) tail.dir = hub.dir
  if (hub.notes.length) tail.notes = hub.notes
  if (hub.movedTo) tail.movedTo = hub.movedTo
  // the records last: one long line agents can skip
  const records = { ...(hub.codeView ? { codeView: hub.codeView } : {}), ...(hub.records ? { records: hub.records } : {}) }
  return `${JSON.stringify({ ...head, createdAt: hub.createdAt, design, filledBy: hub.filledBy, ...tail, ...extra, ...records }, null, 2)}\n`
}

/** The tiny file the worker creates; the editor fills in the rest on first edit. A note in a
 *  folder of the project says which (and its title, when it was started with one). */
export function hubTemplate(createdAt = new Date().toISOString(), note?: { dir: string; title?: string }): string {
  const dir = note ? cleanNoteDir(note.dir) : ''
  return JSON.stringify({ schema: HUB_SCHEMA, ...(note?.title?.trim() ? { title: note.title.trim().slice(0, 200) } : {}), createdAt, ...(dir ? { dir } : {}) })
}

/** Nothing written yet: the editor shows the start screen. */
export function isPristine(hub: Hub): boolean {
  return (
    !hub.title.trim() &&
    DESIGN_FIELDS.every((f) => !hub.design[f].trim()) &&
    !hub.design.ideas.length &&
    !hub.design.references.length &&
    !hub.design.chat.length &&
    !hub.design.flow.some(stageHasContent)
  )
}

export function stageHasContent(s: FlowStage): boolean {
  return !!(s.summary.trim() || s.points.length || s.output.trim() || s.open.length)
}

/** A skill section as the graph uses it: a kind of node, and a step of the starting chain. */
export type FlowSection = { id: string; title: string; standalone?: boolean }

/**
 * The graph's nodes: what the file holds; while it holds none, the skill's sections as a starting
 * chain (sections marked standalone, like the problem statement, sit apart), saved once touched.
 */
export function flowStages(hub: Hub, sections: FlowSection[]): FlowStage[] {
  if (hub.design.flow.length) return hub.design.flow
  let prev = ''
  return sections.map((sec) => {
    const node: FlowStage = { id: sec.id, title: sec.title, kind: sec.id, inputs: [], summary: '', points: [], output: '', open: [], status: 'todo' }
    if (!sec.standalone) {
      if (prev) node.inputs = [prev]
      prev = sec.id
    }
    return node
  })
}

/** How many steps of the summary are decided, for the progress line. */
export function designProgress(hub: Hub, sections: FlowSection[]): { filled: number; total: number } {
  const stages = flowStages(hub, sections)
  return { filled: stages.filter((s) => s.status === 'decided').length, total: stages.length }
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

/** Field by field, so an agent clearing `pending` and the person typing a title both stay. */
function mergeNotes<T extends object>(base: Record<string, T>, outside: Record<string, T>, mine: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {}
  for (const k of new Set([...Object.keys(base), ...Object.keys(outside), ...Object.keys(mine)])) {
    const note = pickObj(base[k] ?? {}, outside[k] ?? {}, mine[k] ?? {}) as T
    if (Object.keys(note).length) out[k] = note
  }
  return out
}

function mergeFlows(base: Record<string, FlowStage[]>, outside: Record<string, FlowStage[]>, mine: Record<string, FlowStage[]>): Record<string, FlowStage[]> {
  const out: Record<string, FlowStage[]> = {}
  for (const k of new Set([...Object.keys(base), ...Object.keys(outside), ...Object.keys(mine)])) {
    const v = base[k] && outside[k] && mine[k] ? mergeList(base[k], outside[k], mine[k]) : pick(base[k], outside[k], mine[k])
    if (v) out[k] = v
  }
  return out
}

/** Three-way merge of the hub: `base` is what both sides started from. */
export function mergeHub(base: Hub, outside: Hub, mine: Hub): Hub {
  const design = {} as Design
  for (const f of DESIGN_FIELDS) design[f] = pick(base.design[f], outside.design[f], mine.design[f])
  design.ideas = mergeList(base.design.ideas, outside.design.ideas, mine.design.ideas)
  design.references = mergeList(base.design.references, outside.design.references, mine.design.references)
  design.chat = mergeList(base.design.chat, outside.design.chat, mine.design.chat)
  design.chatId = pick(base.design.chatId, outside.design.chatId, mine.design.chatId)
  design.flow = mergeList(base.design.flow, outside.design.flow, mine.design.flow)
  return {
    schema: HUB_SCHEMA,
    title: pick(base.title, outside.title, mine.title),
    titleCandidates: pick(base.titleCandidates, outside.titleCandidates, mine.titleCandidates),
    createdAt: mine.createdAt || outside.createdAt,
    design,
    filledBy: pickObj(base.filledBy, outside.filledBy, mine.filledBy) as Record<string, string>,
    requests: mergeList(base.requests, outside.requests, mine.requests),
    helper: pick(base.helper, outside.helper, mine.helper),
    skills: pickObj(base.skills, outside.skills, mine.skills) as Hub['skills'],
    listener: pick(base.listener, outside.listener, mine.listener),
    runner: pickObj(base.runner, outside.runner, mine.runner) as Runner,
    jobs: mergeList(base.jobs, outside.jobs, mine.jobs).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    versionFlows: mergeFlows(base.versionFlows, outside.versionFlows, mine.versionFlows),
    versionNotes: mergeNotes(base.versionNotes, outside.versionNotes, mine.versionNotes),
    records: pick(base.records, outside.records, mine.records),
    nextRun: pick(base.nextRun, outside.nextRun, mine.nextRun),
    analysis: {
      metric: pick(base.analysis.metric, outside.analysis.metric, mine.analysis.metric),
      summary: pick(base.analysis.summary, outside.analysis.summary, mine.analysis.summary),
      summaryBy: pick(base.analysis.summaryBy, outside.analysis.summaryBy, mine.analysis.summaryBy),
      versions: mergeNotes(base.analysis.versions, outside.analysis.versions, mine.analysis.versions) as Record<string, VersionVerdict>
    },
    paper: mergePaper(base.paper, outside.paper, mine.paper),
    docs: mergeList(base.docs, outside.docs, mine.docs),
    hypotheses: mergeHypotheses(base.hypotheses, outside.hypotheses, mine.hypotheses),
    logCheck: pick(base.logCheck, outside.logCheck, mine.logCheck),
    artifacts: mergeList(base.artifacts, outside.artifacts, mine.artifacts),
    codeView: pick(base.codeView, outside.codeView, mine.codeView),
    evalMetrics: pick(base.evalMetrics, outside.evalMetrics, mine.evalMetrics),
    dir: pick(base.dir, outside.dir, mine.dir),
    notes: pick(base.notes, outside.notes, mine.notes),
    movedTo: pick(base.movedTo, outside.movedTo, mine.movedTo),
    extra: pickObj(base.extra, outside.extra, mine.extra) as Record<string, unknown>
  }
}

/** Version by version, each one's hypotheses by id. */
function mergeHypotheses(base: Record<string, Hypothesis[]>, outside: Record<string, Hypothesis[]>, mine: Record<string, Hypothesis[]>): Record<string, Hypothesis[]> {
  const out: Record<string, Hypothesis[]> = {}
  for (const k of new Set([...Object.keys(mine), ...Object.keys(outside), ...Object.keys(base)])) {
    const list = mergeList(base[k] ?? [], outside[k] ?? [], mine[k] ?? [])
    if (list.length) out[k] = list
  }
  return out
}

/** Field by field; sections by id, so the person editing one and an agent another both stay. */
function mergePaper(base: Paper, outside: Paper, mine: Paper): Paper {
  const out = pickObj({ ...base, sections: [] }, { ...outside, sections: [] }, { ...mine, sections: [] }) as Paper
  out.sections = mergeList(base.sections, outside.sections, mine.sections)
  return out
}

// ------------------------------------------------------------------ server helper

/** Whether the helper may run this request now; anything else is expired, never run. */
export function requestRunnable(r: AgentRequest, helperNonce: string, now = Date.now()): boolean {
  // a run from a script file may have no command of its own
  const empty = !r.prompt.trim() && !(r.kind === 'job' && r.job?.docker?.scriptFile)
  if (r.status !== 'pending' || empty || !helperNonce || r.nonce !== helperNonce) return false
  const at = Date.parse(r.createdAt)
  if (!Number.isFinite(at)) return false
  return at <= now + REQUEST_MAX_SKEW_MS && now - at <= REQUEST_MAX_AGE_MS
}

export function newNonce(): string {
  return Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 8)).join('')
}

/** Keep the last few handled requests (prompts dropped) so the file stays small. */
export const KEEP_REQUESTS = 20

// ------------------------------------------------------------------ skills

/** The skill the design stage follows: the person's own, else the built-in data-flow skill. */
export function designSkill(hub: Hub, lang: Lang): Skill {
  return stageSkill(hub.skills, 'design', lang)
}
