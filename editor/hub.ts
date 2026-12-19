// The research hub: Orca opens .rnote/project.rnote in this editor. Unlike the dashboard, this
// file is the source of truth: what people type here is written back to it (Ctrl+S saves), and
// Claude Code / Codex, asked from here, edit the same file; their writes merge into the screen.
// Stages: design (working now), experiments (links to the dashboard), analysis and paper (later).
import '../src/protocol'
import {
  DESIGN_FIELDS,
  stageHasContent,
  HELPER_PROTOCOL,
  designProgress,
  designSkill,
  emptyHub,
  encodeHub,
  FLOW_STATUSES,
  flowStages,
  IDEA_STATUSES,
  cleanJobStart,
  isPristine,
  jobSilent,
  LEGACY_FIELDS,
  legacyFields,
  ideaPending,
  liveListener,
  pendingTurn,
  chatSuggestions,
  mergeHub,
  newId,
  normalizeHub,
  type ChatMessage,
  type DesignField,
  type FlowStage,
  type FlowStatus,
  type Hub,
  type Idea,
  type IdeaStatus,
  type Job,
  type JobStart,
  type JobStatus,
  type JobUse,
  PAPER_SECTION_STATUSES,
  PAPER_UPLOAD_MAX,
  PAPER_POINTS_MAX,
  PAPER_SECTION_PRESETS,
  cleanPoints,
  paperDirOk,
  pageNumber,
  type PaperSection,
  type PaperSectionStatus,
  type PaperTemplate,
  type PaperUpload,
  type Reference,
  type RefUse
} from '../src/hub'
import { countedPages, countedSpan, findMainTex, isMainTex, laidById, lengthFit, libraryRefs, plannedOnly, plannedSections, refMatches, safeMember, sectionRange, shortAuthors, templateFiles, usesOf, type LibTab } from '../src/paper'
import { cleanHpPath, hpFormat, parseHparams, type HpEntry, type HpFile } from '../src/hparams'
import { builtinSkillText, parseSkill, SKILL_TEXT_EXT, skillFromFiles, skillMarkdown, stageSkill, type Skill } from '../src/skills'
import { listZip, readZipTexts, writeZip, ZIP_MAX_BYTES } from './zip'
import { noteDirProblem, noteLabel, suggestNoteDir } from '../src/notes'
import { decodeText, DOC_OFFICE_MAX, DOC_PDF_MAX, DOC_TEXT_FILE_MAX, DOC_TEXT_MAX, docKind, docsInUse, DOCS_MAX, DOCS_TEXT_TOTAL_MAX, newDocId, officeParts, officeText, tidyText, type DesignDoc } from '../src/docs'
import { ARTIFACT_KINDS, artifactStale, isFigure, type Artifact, type ArtifactKind, type ArtifactSpec } from '../src/artifacts'
import { HYP_VERDICTS, missingItems, type CheckKey, type Hypothesis, type HypVerdict, type LogCheckItem } from '../src/hypotheses'
import { allTasks, defaultTaskFile, fillAgent, PLACE_STAGE, stageTaskIds, type SkillTask, type TaskPlace } from '../src/skill-tasks'
import { canvasSize, edgeRefusal, newNodeId, placeNodes, removeNode } from '../src/flow'
import { DOCKER_SCRIPT, dockerScriptTemplate, runnerProblem, runnerStart, type DockerContainer, type DockerImage, type ScriptUse } from '../src/runner'
import { clampZoom, flowCanvas } from './flow-canvas'
import { getLang, LANG_KEY, resolveLang, setLang, t, type Lang, type MessageKey } from '../src/i18n'
import type { ProjectState, VersionRecord, VersionSummary } from '../src/model'
import { CLAUDE_MODELS, CODEX_FALLBACK, cleanChoice, DEFAULT_CHOICE, effortsFor, isDefault, validModel, type ModelChoice, type ModelOption } from '../src/models'
import { AGENT_NAME, AGENTS, buildPrompt, EXTRA_KINDS, lastMineId, TAB_NAME, type AgentId, type Task } from '../src/prompts'
import { h, truncate, type Child } from './dom'
import { architectureTab, hparamsAcrossTab, metricsTab, overviewTab, statusChip, stepsFlowTab, vs, type VCtx } from './vview'
import { vviewCss } from './vview-style'
import { cleanCodeAsk, fmtBytes, type CodeAsk, type CodeView } from '../src/code'
import { codeCss, codeView, type CodePick } from './code-view'
import { evalCss, evalTab } from './eval-view'
import { analysisCss, resultChart, type ChartRow } from './analysis-view'
import { paperCss } from './paper-view'
import { analysisRows, higherIsBetter, metricBases, VERDICTS, type Judged, type Verdict } from '../src/analysis'
import { hubOverview } from '../src/overview'
import { detailOf, hparamTableOf, parseBundle, summarize, type Bundle } from '../src/derive'
import { fmtDate, statusLabel } from '../src/format'
import { hubCss } from './hub-style'

type Stage = 'design' | 'experiment' | 'analysis' | 'paper' | 'library'
type PaperTab = 'outline' | 'write'
type VTab = 'overview' | 'arch' | 'flow' | 'hparams' | 'metrics' | 'eval' | 'code'
const STAGES: [Stage, MessageKey][] = [
  ['design', 'h.stage.design'],
  ['experiment', 'h.stage.experiment'],
  ['analysis', 'h.stage.analysis'],
  ['paper', 'h.stage.paper'],
  ['library', 'h.stage.library']
]
type Sel = null | { type: 'node' | 'idea'; id: string }
type ResetKind = 'ideas' | 'design' | 'chat' | 'legacy'
const AGENT_KEY = 'agent'
const MODEL_KEY = 'agentModel'
const CUSTOM = '__custom'

/** What the file decodes to: a hub, or the reason it isn't one (then nothing is written back). */
type Doc = { ok: true; hub: Hub } | { ok: false; error: string }

type Session = {
  readonly value: Doc
  readonly readOnly: boolean
  change(next: Doc): void
  flush(): Promise<void>
  onReplace(handler: (value: Doc) => void): unknown
}

const ui = {
  status: 'loading' as 'loading' | 'ok' | 'bad' | 'none',
  /** The analysis tab shows only versions with this verdict ('' for all). */
  anaFilter: '' as Judged | '',
  /** The new figure or table being set up in the analysis tab. */
  artForm: null as null | { kind: ArtifactKind; versions: string[]; metrics: string[]; name: string; title: string },
  artBusy: false,
  /** Getting the project ready for experiments: asked for and not done yet. */
  prepBusy: false,
  /** The code tab: what is being read, the version compared with per version, the file shown, and
   *  the code already read (by version and base). */
  codeBusy: '',
  codeBase: {} as Record<string, string>,
  codePick: { file: '', whole: false, all: false } as CodePick,
  /** The References tab's sub-tab, and its search. */
  libTab: 'research' as LibTab,
  libQuery: '',
  /** The Paper tab's sub-tab: the outline (sections, bullets, references) or the writing. */
  paperTab: 'outline' as PaperTab,
  /** Why the paper's PDF didn't open. */
  pdfMsg: '',
  /** What is typed in each section's "new reference" box. */
  refDraft: {} as Record<string, string>,
  badError: '',
  readOnly: false,
  stage: 'design' as Stage,
  /** What the design stage shows under the graph: a node, or an idea card. */
  sel: null as Sel,
  /** The graph edge selected (its × removes it). */
  selEdge: null as null | { from: string; to: string },
  /** A node waiting for "really delete?". */
  nodeConfirm: '',
  /** A job waiting for "really stop?". */
  jobConfirm: '',
  /** Jobs whose last output lines are shown. */
  openJobs: new Set<string>(),
  /** The kind the "+ Node" button adds. */
  newKind: '',
  /** The graph's scale, and whether it fills the whole window. */
  zoom: 1,
  flowFull: false,
  /** Beside the full-window graph: the selected node, or the conversation. */
  fullSide: 'node' as 'node' | 'chat',
  /** Where the graph should scroll after the next render (to keep a zoom's anchor in place). */
  flowScroll: null as null | [number, number],
  /** The graph's height when a person resized it (CSS length). */
  flowHeight: '',
  /** The width the person dragged the graph to (beside the node details). */
  flowWidth: '',
  chatDraft: '',
  /** Which of the newest answer's suggested next messages the empty chat box shows faintly. */
  sugAt: { id: '', i: 0 },
  /** Agents this screen started for a conversation, until they wait in the file (listener). */
  launched: new Map<string, { agent: AgentId; at: number }>(),
  /** A conversation turn was sent and its answer hasn't arrived; `relay`: the waiting agent takes
   *  it from the file (rather than a new agent starting). */
  thinking: null as null | { agent: AgentId; at: number; relay?: boolean; msgId?: string },
  /** The message whose wait the person stopped (or whose sending failed): not rebuilt from the file. */
  stoppedTurn: '',
  /** Messages sent again to a new agent after the waiting one was closed (each only once). */
  resent: new Set<string>(),
  /** The tab whose skill panel is open, and the skill text being edited per tab (unsaved). */
  skillOpen: '' as Stage | '',
  skillDraft: {} as Partial<Record<Stage, string>>,
  dragOver: false,
  /** Past the start screen. Decided once when the file first loads (empty file: start screen), then
   *  only by the person's choice, so typing a title or a helper write never swaps the screen away. */
  started: false,
  loaded: false,
  seed: '',
  ideaDraft: '',
  /** Idea cards shown with their detail and how-to. */
  openIdeas: new Set<string>(),
  agent: 'claude' as AgentId,
  /** Model and reasoning effort per agent ('' = the CLI's own setting); kept in plugin storage. */
  models: { claude: { ...DEFAULT_CHOICE }, codex: { ...DEFAULT_CHOICE } } as Record<AgentId, ModelChoice>,
  modelOpen: false,
  /** "Type a model name" is open for this agent (also when the saved model isn't in the list). */
  customModel: null as AgentId | null,
  customDraft: '',
  /** Codex's models as this computer's Codex lists them (the server helper's list wins). */
  codexLocal: [] as ModelOption[],
  notice: null as null | { tone: 'info' | 'error'; text: string; undo?: boolean },
  /** "New note": the form's title and folder (folder '' follows the title), or null when closed. */
  noteForm: null as null | { title: string; dir: string; error: string; busy: boolean },
  /** New notes this screen queued for the server helper: request id → folder to open once made. */
  noteWait: new Map<string, string>(),
  /** The design documents' card: a file dragged over it, and the document shown in full. */
  docDrag: false,
  docOpen: '' as string,
  /** A reset waiting for "really?" (inline, since isolated frames may not show confirm()). */
  confirm: null as null | ResetKind,
  /** What a reset removed, for its Undo (Orca keeps no undo history for custom editors). */
  undo: null as null | { design: Hub['design']; filledBy: Hub['filledBy']; started: boolean },
  /** agent.launch failed: the prompt to paste by hand, with why and diagnostics. */
  fallback: null as null | { agent: AgentId; prompt: string; reason: string; detail?: string; copied?: boolean; helperHint?: boolean },
  /** Prompts this screen queued for the server helper, by request id (the helper drops them from the file). */
  queued: new Map<string, { agent: AgentId; prompt: string; job?: boolean; hparams?: boolean; version?: boolean; artifact?: boolean; setup?: boolean; code?: CodeAsk }>(),
  /** The training start form, filled from the newest run (again when a newer one shows up, until edited). */
  jobForm: null as null | { command: string; title: string; version: string; gpu: string },
  /** The run the form was filled from, and whether the person has typed in it since. */
  jobFormFrom: '',
  jobFormTouched: false,
  jobStarting: false,
  /** A "run again" waiting for its confirmation (a run id). */
  jobAgain: '',
  /** The hyperparameter config: read here (`ui.hp`), or stamped by the server helper. */
  hpFrom: null as null | 'here' | 'helper',
  hp: null as null | HpFile,
  hpLoading: false,
  hpError: '',
  /** Values typed but not saved yet, by key. */
  hpEdits: new Map<string, string>(),
  /** A config path typed but not applied yet. */
  hpPath: null as null | string,
  /** The config path field is showing (to name another file). */
  hpPathOpen: false,
  hpSaving: false,
  hpFilter: '',
  /** The experiment board's pick: 'base' (the training base settings), a version id, or '' (the
   *  draft, else the newest). */
  vsel: '',
  vtab: 'overview' as VTab,
  /** "New version" asking which version to copy. */
  newVer: null as null | { from: string },
  verBusy: false,
  discardAsk: false,
  /** The draft whose start waits for "start anyway" (graph edits the code doesn't have yet). */
  pendingAsk: '',
  pendingOk: '',
  /** The docker images where the project is: asked here, or stamped by the server helper. */
  images: null as null | { list: DockerImage[]; from: 'here' | 'helper'; error?: string; loading?: boolean },
  /** The containers where the project is (for "existing container"), the same way. */
  containers: null as null | { list: DockerContainer[]; from: 'here' | 'helper'; error?: string; loading?: boolean },
  /** The run couldn't be started from here: the command to run in the project's terminal. */
  runManual: null as null | { reason: string; command: string; copied?: boolean; failed?: boolean },
  /** An agent was asked and nothing arrived since: the next outside write is announced. */
  waiting: false,
  project: null as ProjectState | null,
  projectError: null as string | null
}

let session: Session | null = null
let hub: Hub = emptyHub()
const app = h('div', { class: 'hub' })

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

// ------------------------------------------------------------------ document

/** A real (non-empty) project file was read; the worker hears it once (`hub.seen`). */
let sawFile = false
let seenSent = false
function reportSeen(): void {
  if (!sawFile || seenSent) return
  seenSent = true
  orca.plugin.request('hub.seen').catch(() => { seenSent = false })
}

function decode(content: { kind: string; text?: string }): Doc {
  const text = content.kind === 'text' ? content.text ?? '' : ''
  if (!text.trim()) return { ok: true, hub: emptyHub() }
  try {
    const doc: Doc = { ok: true, hub: normalizeHub(JSON.parse(text)) }
    sawFile = true
    return doc
  } catch (e) {
    return { ok: false, error: message(e) }
  }
}

function encode(doc: Doc): { kind: 'text'; text: string } {
  // a broken file is never written over: change() is only called with ok docs
  return { kind: 'text', text: doc.ok ? encodeHub(doc.hub) : '' }
}

function merge(base: Doc, outside: Doc, mine: Doc): Doc {
  if (!base.ok || !outside.ok || !mine.ok) return outside
  return { ok: true, hub: mergeHub(base.hub, outside.hub, mine.hub) }
}

/** A server helper (the plugin on the Orca server) stamped this file and can take requests. */
function helperReady(): boolean {
  return !!hub.helper && hub.helper.protocol === HELPER_PROTOCOL && !!hub.helper.nonce
}

/** Announces what the helper did with the requests this screen queued. */
function noticeHelperOutcomes(before: Hub, after: Hub): boolean {
  let told = false
  for (const r of after.requests) {
    const mine = ui.queued.get(r.id)
    const was = before.requests.find((x) => x.id === r.id)
    if (!mine || r.status === 'pending' || was?.status === r.status) continue
    if (mine.hparams) {
      ui.notice = r.status === 'sent' ? { tone: 'info', text: t('h.hp.saved') } : { tone: 'error', text: t('h.hp.saveFailed', { reason: r.status === 'failed' ? r.error : t('h.run.expired') }) }
      ui.queued.delete(r.id)
      told = true
      continue
    }
    if (mine.artifact) {
      ui.notice = r.status === 'sent' ? { tone: 'info', text: t('h.art.made') } : { tone: 'error', text: t('h.art.failed', { reason: r.status === 'failed' ? r.error : t('h.run.expired') }) }
      ui.queued.delete(r.id)
      told = true
      continue
    }
    if (mine.code) {
      codeRead(mine.code, r.status === 'sent' ? null : r.status === 'failed' ? r.error : t('h.run.expired'))
      ui.queued.delete(r.id)
      told = true
      continue
    }
    if (mine.setup) {
      prepared(r.status === 'sent' ? null : r.status === 'failed' ? r.error : t('h.run.expired'))
      ui.queued.delete(r.id)
      told = true
      continue
    }
    if (mine.version) {
      ui.notice = r.status === 'sent' ? { tone: 'info', text: t('h.ver.helperDone') } : { tone: 'error', text: t('h.ver.failed', { reason: r.status === 'failed' ? r.error : t('h.run.expired') }) }
      ui.queued.delete(r.id)
      told = true
      continue
    }
    if (mine.job) {
      if (r.status === 'sent') ui.notice = { tone: 'info', text: t('h.run.startedHelper') }
      else ui.runManual = { reason: r.status === 'failed' ? r.error : t('h.run.expired'), command: mine.prompt }
      ui.queued.delete(r.id)
      told = true
      continue
    }
    const name = AGENT_NAME[mine.agent]
    if (r.status === 'sent') ui.notice = { tone: 'info', text: t('h.ask.helperSent', { agent: name }) }
    else ui.fallback = { agent: mine.agent, prompt: mine.prompt, reason: r.status === 'failed' ? t('h.ask.helperFailed', { agent: name, error: r.error }) : t('h.ask.expired') }
    ui.queued.delete(r.id)
    told = true
  }
  return told
}

function applyDoc(doc: Doc, outside: boolean): void {
  if (!doc.ok) {
    ui.status = 'bad'
    ui.badError = doc.error
  } else {
    ui.status = 'ok'
    const before = hub
    hub = doc.hub
    if (!ui.loaded) {
      ui.loaded = true
      ui.started = !isPristine(hub)
    }
    const told = outside && noticeHelperOutcomes(before, hub)
    if (outside) noteOutcomes()
    // a new answer in the conversation ends the wait (the chat itself shows it)
    const answers = (x: Hub) => x.design.chat.filter((m) => m.role !== 'me').length
    const answered = outside && answers(hub) > answers(before)
    if (answered) ui.thinking = null
    // the conversation's agent was closed (its terminal) and freed the conversation
    if (outside && before.listener && !hub.listener && before.listener.chat === hub.design.chatId) resendFreed()
    if (outside && ui.waiting && !told && !ui.queued.size && !answered) {
      ui.notice = { tone: 'info', text: t('h.ask.arrived') }
      ui.waiting = false
    }
  }
  render()
}

const STALE_AFTER_MS = 45000

/** An agent was started for this conversation recently and may not be waiting in the file yet. */
const STARTING_MS = 5 * 60 * 1000
function agentStarting(chat: string, agent: AgentId, now = Date.now()): boolean {
  const mine = ui.launched.get(chat)
  if (mine && mine.agent === agent && now - mine.at < STARTING_MS) return true
  return hub.requests.some((r) => {
    if (r.kind !== 'chat' || r.chat !== chat || r.agent !== agent) return false
    if (r.status === 'pending') return now - Date.parse(r.createdAt) < STARTING_MS
    return r.status === 'sent' && now - Date.parse(r.handledAt) < STARTING_MS
  })
}

/** Queues a request for the server helper; it runs once the file is saved. */
function queueRequest(agent: AgentId, prompt: string, choice: ModelChoice, chat?: string): void {
  const id = newId('q')
  update((d) => {
    d.requests.push({
      id, agent, prompt, status: 'pending', createdAt: new Date().toISOString(), nonce: hub.helper?.nonce ?? '', handledAt: '', error: '',
      ...(choice.model ? { model: choice.model } : {}),
      ...(choice.effort ? { effort: choice.effort } : {}),
      ...(chat ? { kind: 'chat' as const, chat } : {})
    })
  })
  ui.queued.set(id, { agent, prompt })
  ui.notice = { tone: 'info', text: t('h.ask.queued', { agent: AGENT_NAME[agent] }) }
  setTimeout(() => {
    const r = hub.requests.find((x) => x.id === id)
    if (!r || r.status !== 'pending' || !ui.queued.has(id)) return
    ui.fallback = { agent, prompt, reason: t('h.ask.stale') }
    render()
  }, STALE_AFTER_MS)
}

/** Changes the hub and schedules the write; re-renders only when asked (typing must keep focus). */
function update(fn: (draft: Hub) => void, rerender = false): void {
  if (ui.status !== 'ok' || ui.readOnly || !session) return
  const next = structuredClone(hub)
  fn(next)
  // the note's identity: agents and the worker check it so work never lands in another project's note
  if (!next.createdAt) next.createdAt = new Date().toISOString()
  hub = next
  session.change({ ok: true, hub })
  if (rerender) render()
}

const editable = () => ui.status === 'ok' && !ui.readOnly

// ------------------------------------------------------------------ agents

async function ask(task: Task): Promise<void> {
  const agent = ui.agent
  const name = AGENT_NAME[agent]
  // the editor's pending edits go to Orca first; the prompt carries the screen either way
  await session?.flush().catch(() => {})
  const prompt = buildPrompt(task, hub, agent, getLang())
  const choice = cleanChoice(agent, ui.models[agent])
  ui.fallback = null
  ui.notice = null
  try {
    const r = await orca.plugin.request('agent.ask', { agent, prompt, model: choice.model, effort: choice.effort, note: hub.createdAt, dir: hub.dir })
    if (r.ok) ui.notice = { tone: 'info', text: t('h.ask.sent', { agent: name }) }
    else if (helperReady()) queueRequest(agent, prompt, choice)
    else ui.fallback = { agent, prompt, reason: r.reason ?? t('h.ask.failed', { agent: name, error: '' }), helperHint: true, ...(r.detail ? { detail: r.detail } : {}) }
    // either way the agent's write (launched here or pasted by hand) is announced when it lands
    ui.waiting = true
  } catch (e) {
    ui.fallback = { agent, prompt, reason: t('h.ask.failed', { agent: name, error: message(e) }) }
  }
  render()
}

/**
 * Gets the conversation's newest message to an agent. One agent serves the whole conversation: once
 * started, it waits for the next message itself (chat_wait.py) in the same terminal, so a later
 * turn only has to reach the file. An agent starts (with the skill and the whole note) only when
 * none is waiting or starting, when the person picks another agent, or when asked (`fresh`).
 */
async function chatTurn(fresh = false): Promise<void> {
  const agent = ui.agent
  const name = AGENT_NAME[agent]
  if (!hub.design.chatId) update((d) => { d.design.chatId = newId('c') })
  const chat = hub.design.chatId
  await session?.flush().catch(() => {})
  ui.fallback = null
  ui.notice = null
  if (!fresh && (liveListener(hub, agent) || agentStarting(chat, agent))) {
    ui.thinking = { agent, at: Date.now(), relay: true, msgId: lastMineId(hub) }
    render()
    return
  }
  const prompt = buildPrompt({ kind: 'chat' }, hub, agent, getLang())
  const choice = cleanChoice(agent, ui.models[agent])
  ui.thinking = { agent, at: Date.now() }
  render()
  try {
    const r = await orca.plugin.request('chat.send', { agent, chat, prompt, model: choice.model, effort: choice.effort, note: hub.createdAt, dir: hub.dir })
    if (r.ok) {
      ui.launched.set(chat, { agent, at: Date.now() })
    } else if (helperReady()) {
      queueRequest(agent, prompt, choice, chat)
    } else {
      stopThinking()
      ui.fallback = { agent, prompt, reason: r.reason ?? t('h.ask.failed', { agent: name, error: '' }), helperHint: true, ...(r.detail ? { detail: r.detail } : {}) }
    }
  } catch (e) {
    stopThinking()
    ui.fallback = { agent, prompt, reason: t('h.ask.failed', { agent: name, error: message(e) }) }
  }
  render()
}

/** A message the closed agent never answered goes to a new agent (once; not when the person
 *  stopped waiting for it). */
function resendFreed(): void {
  const p = pendingTurn(hub, ui.agent)
  if (!p || p.msgId === ui.stoppedTurn || ui.resent.has(p.msgId) || !editable()) return
  ui.resent.add(p.msgId)
  ui.thinking = null
  void chatTurn(true)
}

/** The skill's AI buttons in the screen's language (built-in ones as the skill changed them). */
function tasks(): SkillTask[] {
  return allTasks(hub.skills, getLang())
}

/**
 * A "chat" button's request (re-summarise, polish, a skill's own) goes to the conversation's agent
 * like a message: it already knows the conversation, so nothing is sent again; with no agent
 * waiting, the request starts the conversation's agent.
 */
function sendTask(task: SkillTask, extra = ''): void {
  if (!editable()) return
  const text = `[${fillAgent(task.title, AGENT_NAME[ui.agent])}] ${fillAgent(task.body, AGENT_NAME[ui.agent])}${extra ? `\n\n${extra}` : ''}`
  update((d) => {
    d.design.chat.push({ id: newId('m'), role: 'me', text, createdAt: new Date().toISOString(), task: task.id, ...tabOf() })
  })
  void chatTurn()
}

/** A skill's AI button; "agent" buttons start an agent of their own. Hidden ones are not shown. */
function taskButton(id: string, extra = ''): HTMLButtonElement | null {
  const task = tasks().find((x) => x.id === id)
  if (!task || task.hidden) return null
  const agent = AGENT_NAME[ui.agent]
  const run = task.mode === 'chat' ? () => sendTask(task) : () => void ask({ kind: 'task', id: task.id })
  return button([h('span', { class: 'spark', 'aria-hidden': 'true' }, '✦'), fillAgent(task.title, agent)], run, `btn ai ${extra}`, {
    disabled: task.mode === 'chat' ? !editable() : ui.status !== 'ok',
    title: fillAgent(task.tip, agent) || undefined
  })
}

/** The buttons a skill added at one place of the screen. */
function addedButtons(where: TaskPlace, extra = ''): (HTMLButtonElement | null)[] {
  return tasks().filter((x) => x.origin === 'added' && x.where === where).map((x) => taskButton(x.id, extra))
}

/** The tab a message is sent from, recorded unless it is the design tab. */
function tabOf(): Pick<ChatMessage, 'stage'> {
  return ui.stage === 'design' ? {} : { stage: ui.stage }
}

function sendChat(text: string): void {
  const value = text.trim()
  if (!value || !editable()) return
  update((d) => {
    d.design.chat.push({ id: newId('m'), role: 'me', text: value, createdAt: new Date().toISOString(), ...tabOf() })
  })
  ui.chatDraft = ''
  void chatTurn()
}

function setAgent(agent: AgentId): void {
  ui.agent = agent
  orca.storage.set(AGENT_KEY, agent).catch(() => {})
  render()
}

function modelOptions(agent: AgentId): ModelOption[] {
  if (agent === 'claude') return CLAUDE_MODELS
  const fromHelper = hub.helper?.codexModels ?? []
  return fromHelper.length ? fromHelper : ui.codexLocal.length ? ui.codexLocal : CODEX_FALLBACK
}

function modelLabel(o: ModelOption): string {
  return o.alias ? t('h.model.latest', { name: o.label }) : o.label
}

function readModels(v: unknown): void {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  for (const a of AGENTS) ui.models[a] = cleanChoice(a, o[a])
}

function setChoice(agent: AgentId, change: Partial<ModelChoice>, rerender = true): void {
  const next = cleanChoice(agent, { ...ui.models[agent], ...change })
  // an effort the new model doesn't take falls back to the default
  if (next.effort && !effortsFor(agent, next.model, modelOptions(agent)).includes(next.effort as never)) next.effort = ''
  ui.models[agent] = next
  orca.storage.set(MODEL_KEY, ui.models).catch(() => {})
  if (rerender) render()
}

/** "Opus 5.5 · High", or "Default settings" when nothing is chosen. */
function choiceSummary(agent: AgentId): string {
  const c = ui.models[agent]
  if (isDefault(c)) return t('h.model.summaryDefault')
  const opt = modelOptions(agent).find((o) => o.id === c.model)
  const model = c.model ? (opt ? modelLabel(opt) : c.model) : t('h.model.defaultShort')
  return c.effort ? `${model} · ${t(`h.effort.${c.effort}` as MessageKey)}` : model
}

function select(key: string, value: string, options: [string, string][], onChange: (v: string) => void, label: string): HTMLSelectElement {
  const el = h(
    'select',
    { dataset: { focus: key }, 'aria-label': label, onchange: (e: Event) => onChange((e.target as HTMLSelectElement).value) },
    options.map(([v, text]) => h('option', { value: v }, text))
  )
  el.value = value
  return el
}

/** Model and reasoning effort for the chosen agent, under the header. */
function modelRow(): HTMLElement | null {
  if (!ui.modelOpen) return null
  const agent = ui.agent
  const c = ui.models[agent]
  const opts = modelOptions(agent)
  const known = !c.model || opts.some((o) => o.id === c.model)
  const custom = ui.customModel === agent || !known
  const modelOpts: [string, string][] = [
    ['', t('h.model.default', { agent: AGENT_NAME[agent] })],
    ...opts.map((o): [string, string] => [o.id, modelLabel(o)]),
    [CUSTOM, t('h.model.custom')]
  ]
  const efforts = effortsFor(agent, c.model, opts)
  const effortOpts: [string, string][] = [['', t('h.effort.default')], ...efforts.map((e): [string, string] => [e, t(`h.effort.${e}` as MessageKey)])]
  const draftOk = !ui.customDraft.trim() || validModel(agent, ui.customDraft.trim())
  return h(
    'div',
    { class: 'modelrow' },
    h(
      'label',
      null,
      h('span', { class: 'muted small' }, t('h.model.label', { agent: AGENT_NAME[agent] })),
      select('model', custom ? CUSTOM : c.model, modelOpts, (v) => {
        if (v === CUSTOM) {
          ui.customModel = agent
          ui.customDraft = c.model
          render()
          return
        }
        ui.customModel = null
        setChoice(agent, { model: v })
      }, t('h.model.label', { agent: AGENT_NAME[agent] }))
    ),
    custom
      ? input('model-custom', ui.customModel === agent ? ui.customDraft : c.model, t('h.model.customPh', { example: agent === 'claude' ? 'claude-opus-5-5' : 'gpt-6.2-sol' }), (v) => {
          ui.customModel = agent
          ui.customDraft = v
          const m = v.trim()
          if (!m || validModel(agent, m)) setChoice(agent, { model: m }, false)
        }, { class: `modelinput ${draftOk ? '' : 'bad'}`, disabled: false, 'aria-label': t('h.model.custom') })
      : null,
    h(
      'label',
      null,
      h('span', { class: 'muted small' }, t('h.effort.label')),
      select('effort', c.effort, effortOpts, (v) => setChoice(agent, { effort: v }), t('h.effort.label'))
    ),
    h('span', { class: 'muted small hint' }, draftOk ? t('h.model.hint', { agent: AGENT_NAME[agent] }) : t('h.model.invalid')),
    button('×', () => { ui.modelOpen = false; render() }, 'icon', { title: t('h.model.close'), 'aria-label': t('h.model.close') })
  )
}

// ------------------------------------------------------------------ pieces

/** Chromium sizes textareas to their content with `field-sizing`; older engines get measured. */
const AUTO_SIZE = typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content')

function grow(el: HTMLTextAreaElement): void {
  if (AUTO_SIZE) return
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight + 2}px`
}

function textarea(key: string, value: string, placeholder: string, onInput: (v: string) => void, rows = 1): HTMLTextAreaElement {
  const el = h('textarea', {
    rows,
    placeholder,
    dataset: { focus: key },
    disabled: !editable(),
    oninput: (e: Event) => {
      const ta = e.target as HTMLTextAreaElement
      grow(ta)
      onInput(ta.value)
    }
  })
  el.value = value
  requestAnimationFrame(() => grow(el))
  return el
}

function input(key: string, value: string, placeholder: string, onInput: (v: string) => void, extra: Record<string, unknown> = {}): HTMLInputElement {
  const el = h('input', { type: 'text', placeholder, dataset: { focus: key }, disabled: !editable(), oninput: (e: Event) => onInput((e.target as HTMLInputElement).value), ...extra })
  el.value = value
  return el
}

function button(label: Child, onClick: () => void, cls = 'btn', extra: Record<string, unknown> = {}): HTMLButtonElement {
  return h('button', { class: cls, type: 'button', onclick: onClick, ...extra }, label)
}

/** An AI button outside the skill's buttons (setting up recording in the experiment tab). */
function aiButton(label: string, task: Task): HTMLButtonElement {
  return button([h('span', { class: 'spark', 'aria-hidden': 'true' }, '✦'), label], () => void ask(task), 'btn ai', { disabled: ui.status !== 'ok' })
}

function authorName(author: string): string {
  return author === 'me' ? t('h.idea.me') : AGENT_NAME[author as AgentId] ?? author
}

function field(f: DesignField): HTMLElement {
  const by = hub.filledBy[`design.${f}`]
  return h(
    'div',
    { class: 'field' },
    h(
      'div',
      { class: 'flabel' },
      h('label', null, t(`h.f.${f}` as MessageKey)),
      by ? h('span', { class: 'badge ai' }, t('h.filledBy', { agent: authorName(by) })) : null,
    ),
    textarea(`f:${f}`, hub.design[f], t(`h.ph.${f}` as MessageKey), (v) =>
      update((d) => {
        d.design[f] = v
        delete d.filledBy[`design.${f}`]
      })
    )
  )
}

function section(id: string, title: MessageKey, desc: MessageKey, actions: Child, ...body: Child[]): HTMLElement {
  return h(
    'section',
    { class: 'sec', id: `sec-${id}` },
    h('div', { class: 'sechead' }, h('div', null, h('h2', null, t(title)), h('p', { class: 'muted' }, t(desc))), h('div', { class: 'actions' }, actions)),
    ...body
  )
}

/** Whether the idea's status is in the design yet, as a small badge. */
function ideaAppliedBadge(idea: Idea): HTMLElement | null {
  if (ideaPending(idea)) {
    const live = liveListener(hub, ui.agent)
    return h('span', { class: 'badge pending', title: live ? t('h.idea.pendingTip', { agent: AGENT_NAME[ui.agent] }) : t('h.idea.pendingIdleTip') }, t('h.idea.pending'))
  }
  if (idea.status !== 'adopted' || idea.applied !== 'adopted') return null
  return h('span', { class: 'badge applied adopted' }, t('h.idea.applied.adopted'))
}

function ideaCard(idea: Idea, full = false): HTMLElement {
  const setStatus = (status: IdeaStatus) => update((d) => {
    const it = d.design.ideas.find((x) => x.id === idea.id)
    if (it) it.status = it.status === status && status !== 'new' ? 'new' : status
  }, true)
  const edit = (fn: (it: Idea) => void, rerender = false) => update((d) => {
    const it = d.design.ideas.find((x) => x.id === idea.id)
    if (it) fn(it)
  }, rerender)
  const open = full || ui.openIdeas.has(idea.id)
  const toggle = () => {
    if (open) ui.openIdeas.delete(idea.id)
    else ui.openIdeas.add(idea.id)
    render()
  }
  const stages = flowStages(hub, skill().sections)
  const stageTitle = stages.find((x) => x.id === idea.stage)?.title ?? idea.stage
  return h(
    'div',
    { class: `idea ${idea.status}` },
    h(
      'div',
      { class: 'ihead' },
      h('span', { class: `badge ${idea.author === 'me' ? '' : 'ai'}` }, authorName(idea.author)),
      h(
        'div',
        { class: 'chips', role: 'group' },
        IDEA_STATUSES.filter((s) => s !== 'new').map((s) =>
          button(t(`h.idea.status.${s}` as MessageKey), () => setStatus(s), `chip ${s} ${idea.status === s ? 'on' : ''}`, { disabled: !editable(), 'aria-pressed': idea.status === s ? 'true' : 'false' })
        )
      ),
      h('span', { class: 'grow' }),
      button('×', () => { if (ui.sel?.id === idea.id) ui.sel = null; update((d) => { d.design.ideas = d.design.ideas.filter((x) => x.id !== idea.id) }, true) }, 'icon', { title: t('h.idea.delete'), 'aria-label': t('h.idea.delete'), disabled: !editable() })
    ),
    textarea(`i:${idea.id}:text`, idea.text, t('h.idea.title'), (v) => edit((it) => { it.text = v }), 1),
    h(
      'div',
      { class: 'imeta' },
      idea.stage ? h('span', { class: 'chip stage' }, stageTitle) : null,
      ideaAppliedBadge(idea),
      h('span', { class: 'grow' }),
      full ? null : button(open ? t('h.idea.less') : t('h.idea.more'), toggle, 'btn small ghost', { 'aria-expanded': open ? 'true' : 'false' })
    ),
    open
      ? h(
          'div',
          { class: 'idetail' },
          h('label', { class: 'fl' }, h('span', null, t('h.idea.detail')), textarea(`i:${idea.id}:detail`, idea.detail, t('h.idea.detailPh'), (v) => edit((it) => { it.detail = v }), 2)),
          h('label', { class: 'fl' }, h('span', null, t('h.idea.how')), textarea(`i:${idea.id}:how`, idea.how, t('h.idea.howPh'), (v) => edit((it) => { it.how = v }), 2)),
          h(
            'label',
            { class: 'fl' },
            h('span', null, t('h.idea.stage')),
            select(`i:${idea.id}:stage`, idea.stage, [['', t('h.idea.stageNone')], ...stages.map((x): [string, string] => [x.id, x.title])], (v) => edit((it) => { it.stage = v }, true), t('h.idea.stage'))
          ),
          h('label', { class: 'fl' }, h('span', null, t('h.idea.noteLabel')), textarea(`i:${idea.id}:note`, idea.note, t('h.idea.note'), (v) => edit((it) => { it.note = v }), 1)),
          h('div', { class: 'row' }, button(t('h.idea.discuss'), () => discussIdea(idea), 'btn small'))
        )
      : idea.detail
        ? h('p', { class: 'ipreview muted small', onclick: toggle }, truncate(idea.detail, 120))
        : null
  )
}

function discussIdea(idea: Idea): void {
  ui.chatDraft = t('h.idea.discussMsg', { title: idea.text.trim() })
  render()
  requestAnimationFrame(() => app.querySelector<HTMLTextAreaElement>('[data-focus="chat:draft"]')?.focus())
}

function addIdea(text: string): void {
  const value = text.trim()
  if (!value) return
  update((d) => {
    d.design.ideas.push({ id: newId('i'), text: value, status: 'new', author: 'me', note: '', createdAt: new Date().toISOString(), detail: '', how: '', stage: '', applied: '' })
  }, false)
}

function refsSection(): HTMLElement {
  const refs = hub.design.references
  const upd = (id: string, key: 'title' | 'url' | 'note', v: string) => update((d) => {
    const r = d.design.references.find((x) => x.id === id)
    if (r) r[key] = v
  })
  const open = (url: string) => {
    if (/^https?:\/\//i.test(url)) orca.shell?.openExternal(url).catch(() => {})
  }
  return section(
    'refs',
    'h.sec.refs',
    'h.sec.refs.desc',
    [taskButton('references'), ...addedButtons('refs')],
    field('background'),
    refs.length
      ? h(
          'div',
          { class: 'refs' },
          refs.map((r) =>
            h(
              'div',
              { class: 'ref' },
              h(
                'div',
                { class: 'rrow' },
                input(`r:${r.id}:title`, r.title, t('h.ref.title'), (v) => upd(r.id, 'title', v), { class: 'rtitle' }),
                r.author !== 'me' ? h('span', { class: 'badge ai' }, authorName(r.author)) : null,
                button('×', () => update((d) => { d.design.references = d.design.references.filter((x) => x.id !== r.id) }, true), 'icon', { title: t('h.idea.delete'), 'aria-label': t('h.idea.delete'), disabled: !editable() })
              ),
              h(
                'div',
                { class: 'rrow' },
                input(`r:${r.id}:url`, r.url, t('h.ref.url'), (v) => upd(r.id, 'url', v), { class: 'rurl' }),
                /^https?:\/\//i.test(r.url) ? button(t('h.ref.open'), () => open(r.url), 'btn small') : null
              ),
              textarea(`r:${r.id}:note`, r.note, t('h.ref.note'), (v) => upd(r.id, 'note', v))
            )
          )
        )
      : h('p', { class: 'muted empty' }, t('h.ref.empty')),
    button(`+ ${t('h.ref.add')}`, () => update((d) => { d.design.references.push({ id: newId('r'), title: '', url: '', note: '', author: 'me', uses: [] }) }, true), 'btn ghost', { disabled: !editable() }),
    refs.length ? button(t('h.ref.toLib', { n: refs.length }), () => { ui.stage = 'library'; ui.libTab = 'research'; render() }, 'btn small ghost') : null
  )
}

// ------------------------------------------------------------------ stages

function skill(): Skill {
  return designSkill(hub, getLang())
}

function startScreen(): HTMLElement {
  const name = AGENT_NAME[ui.agent]
  const fromDocs = tasks().find((x) => x.id === 'docs' && !x.hidden)
  const withDocs = !!fromDocs && docsInUse(hub.docs).length > 0
  const begin = (talk: boolean | 'docs') => {
    const seed = ui.seed.trim()
    ui.seed = ''
    ui.started = true
    if (talk === 'docs' && fromDocs) sendTask(fromDocs, seed ? t('h.start.docsSeed', { seed }) : '')
    else if (talk) {
      if (seed) sendChat(seed)
      else void chatTurn()
    } else {
      if (seed) addIdea(seed)
      render()
    }
  }
  return h(
    'div',
    { class: 'start' },
    h('h1', null, t('h.start.title')),
    h('p', { class: 'lead' }, t('h.start.desc')),
    h(
      'label',
      { class: 'startlabel' },
      h('span', null, t('h.start.titleLabel')),
      input('title', hub.title, t('h.start.titlePlaceholder'), (v) => update((d) => { d.title = v }), { class: 'starttitle' })
    ),
    h('label', { class: 'startlabel' }, h('span', null, t('h.start.seedLabel'))),
    textarea('seed', ui.seed, t('h.start.placeholder'), (v) => { ui.seed = v }, 4),
    docsStrip(),
    h(
      'div',
      { class: 'startactions' },
      withDocs ? button([h('span', { class: 'spark', 'aria-hidden': 'true' }, '✦'), t('h.start.docs', { agent: name })], () => begin('docs'), 'btn primary', { disabled: !editable() }) : null,
      button([h('span', { class: 'spark', 'aria-hidden': 'true' }, '✦'), t('h.start.meeting', { agent: name })], () => begin(true), withDocs ? 'btn' : 'btn primary', { disabled: !editable() }),
      button(t('h.start.manual'), () => begin(false), 'btn', { disabled: !editable() })
    ),
    h('p', { class: 'muted small' }, t('h.start.note', { agent: name, skill: skill().title })),
    skillBar('design'),
    skillPanel('design')
  )
}

// ------------------------------------------------------------------ skill
//
// Every tab has a skill the AI follows there: the built-in one, or the person's own (uploaded, or
// the one in use edited right here). Each tab shows which one with a bar; its panel shows the
// skill's text to read and edit, the AI buttons it gives, and lets another be uploaded.

type SkillKind = 'builtin' | 'edited' | 'custom'
const skillKind = (sk: Skill): SkillKind => (sk.source === 'builtin' ? 'builtin' : sk.edited ? 'edited' : 'custom')

function stageSkillOf(stage: Stage): Skill {
  return stageSkill(hub.skills, stage, getLang())
}

/** "Skill: Running experiments (built-in) · View · edit". */
function skillBar(stage: Stage): HTMLElement {
  const sk = stageSkillOf(stage)
  const kind = skillKind(sk)
  const open = ui.skillOpen === stage
  return h(
    'div',
    { class: 'skillline' },
    h('span', { class: 'muted small' }, t('h.skill.label')),
    h('strong', { class: 'small', title: sk.description || undefined }, sk.title),
    h('span', { class: `badge ${kind === 'builtin' ? '' : 'ai'}` }, t(`h.skill.kind.${kind}` as MessageKey)),
    button(t(open ? 'h.skill.close' : 'h.skill.open'), () => { ui.skillOpen = open ? '' : stage; render() }, 'btn small ghost', { 'aria-expanded': open ? 'true' : 'false' })
  )
}

const MB = 1024 * 1024

/** Reads a dropped or chosen file into a skill: Markdown as it is, a zip by its SKILL.md. */
async function readSkillFile(file: File): Promise<Skill> {
  const at = new Date().toISOString()
  if (file.size > ZIP_MAX_BYTES) throw new Error(t('h.skill.tooBig', { mb: ZIP_MAX_BYTES / MB }))
  if (/\.zip$/i.test(file.name)) {
    const files = await readZipTexts(await file.arrayBuffer(), (p) => SKILL_TEXT_EXT.test(p))
    try {
      return skillFromFiles(files, at)
    } catch {
      throw new Error(t('h.skill.noMain'))
    }
  }
  if (/\.(md|markdown|txt)$/i.test(file.name)) return parseSkill(await file.text(), [], 'custom', at)
  throw new Error(t('h.skill.badType'))
}

/** Puts a tab's skill in (null: back to the built-in one). */
function applySkill(stage: Stage, next: Skill | null, notice: string): void {
  update((d) => {
    const rest = { ...d.skills }
    delete rest[stage]
    d.skills = next ? { ...rest, [stage]: next } : rest
    // the design conversation's agent learns its skill when it starts: a new conversation id makes
    // the next turn start one. The other tabs' skills it reads when a message comes from there.
    if (stage === 'design' && d.design.chatId) d.design.chatId = newId('c')
  })
  delete ui.skillDraft[stage]
  ui.notice = { tone: 'info', text: notice }
  render()
}

async function takeSkillFiles(stage: Stage, files: FileList | null | undefined): Promise<void> {
  const file = files?.[0]
  if (!file || !editable()) return
  try {
    const sk = await readSkillFile(file)
    applySkill(stage, sk, t(stage === 'design' ? 'h.skill.applied' : 'h.skill.appliedTab', { name: sk.title }))
  } catch (e) {
    ui.notice = { tone: 'error', text: t('h.skill.bad', { error: message(e) }) }
    render()
  }
}

/** The skill's text as the panel shows it: the built-in file, or the person's skill written back out. */
function skillSource(stage: Stage, sk: Skill): string {
  return sk.source === 'builtin' ? builtinSkillText(stage, getLang()) : skillMarkdown(sk, stage)
}

/** Saves the text edited in the panel as the tab's skill (the same as the built-in one: back to it). */
function saveSkillEdit(stage: Stage): void {
  const text = ui.skillDraft[stage]
  const sk = stageSkillOf(stage)
  if (text === undefined || text === skillSource(stage, sk)) {
    ui.notice = { tone: 'info', text: t('h.skill.unchanged') }
    render()
    return
  }
  if (text.trim() === builtinSkillText(stage, getLang()).trim()) {
    applySkill(stage, null, t('h.skill.restored'))
    return
  }
  const now = new Date().toISOString()
  const next = parseSkill(text, sk.files, 'custom', sk.source === 'custom' ? sk.addedAt : now)
  if (!next.body.trim()) {
    ui.notice = { tone: 'error', text: t('h.skill.emptyBody') }
    render()
    return
  }
  next.edited = now
  applySkill(stage, next, t(stage === 'design' ? 'h.skill.saved' : 'h.skill.savedTab', { name: next.title }))
}

/** The skill as a bundle to start from: SKILL.md, its files, and one file per AI button of the tab. */
function downloadSkill(stage: Stage, sk: Skill): void {
  const lang = getLang()
  const dir = sk.name || stage
  const own = sk.source === 'custom' ? sk.files : []
  const have = new Set(own.map((f) => f.path))
  const tasksOf = stageTaskIds(stage)
    .map((id) => ({ path: `tasks/${id}.md`, text: defaultTaskFile(id, lang) }))
    .filter((f) => !have.has(f.path) && !have.has(f.path.replace(/\.md$/, `.${lang}.md`)))
  const files = [{ path: `${dir}/SKILL.md`, text: skillSource(stage, sk) }, ...[...own, ...tasksOf].map((f) => ({ path: `${dir}/${f.path}`, text: f.text }))]
  orca.files?.saveAs({ suggestedName: `${dir}-skill.zip`, mimeType: 'application/zip', data: writeZip(files) }).catch(() => {})
}

function skillPanel(stage: Stage): HTMLElement | null {
  if (ui.skillOpen !== stage) return null
  const sk = stageSkillOf(stage)
  const kind = skillKind(sk)
  const source = skillSource(stage, sk)
  const editing = ui.skillDraft[stage] !== undefined
  const picker = h('input', { type: 'file', accept: '.md,.markdown,.txt,.zip', class: 'hidden', onchange: (e: Event) => void takeSkillFiles(stage, (e.target as HTMLInputElement).files) })
  const drop = h(
    'div',
    {
      class: `dropzone ${ui.dragOver ? 'over' : ''}`,
      ondragover: (e: DragEvent) => {
        e.preventDefault()
        if (!ui.dragOver) { ui.dragOver = true; render() }
      },
      ondragleave: () => { ui.dragOver = false; render() },
      ondrop: (e: DragEvent) => {
        e.preventDefault()
        ui.dragOver = false
        void takeSkillFiles(stage, e.dataTransfer?.files)
      }
    },
    h('span', null, t('h.skill.drop')),
    button(t('h.skill.pick'), () => picker.click(), 'btn small', { disabled: !editable() }),
    picker
  )
  // the text itself, to read and change: a fixed-height box (a skill is long)
  const box = h('textarea', {
    class: 'skilledit',
    spellcheck: false,
    dataset: { focus: `skill:${stage}` },
    disabled: !editable(),
    'aria-label': t('h.skill.textLabel'),
    oninput: (e: Event) => {
      const v = (e.target as HTMLTextAreaElement).value
      const first = ui.skillDraft[stage] === undefined
      ui.skillDraft[stage] = v
      if (first) render()
    }
  }) as HTMLTextAreaElement
  box.value = ui.skillDraft[stage] ?? source
  const agent = AGENT_NAME[ui.agent]
  const mine = tasks().filter((x) => PLACE_STAGE[x.where] === stage)
  const taskChip = (x: SkillTask) =>
    h(
      'span',
      { class: `chip static task ${x.origin} ${x.hidden ? 'off' : ''}`, title: `${t(x.mode === 'chat' ? 'h.skill.task.chat' : 'h.skill.task.agent')}\n\n${fillAgent(x.body, agent).slice(0, 400)}` },
      fillAgent(x.title, agent),
      x.origin !== 'builtin' || x.hidden ? h('span', { class: 'muted small' }, ` · ${t(x.hidden ? 'h.skill.task.hidden' : x.origin === 'added' ? 'h.skill.task.added' : 'h.skill.task.changed')}`) : null
    )
  return h(
    'section',
    { class: 'sec skillpanel' },
    h(
      'div',
      { class: 'sechead' },
      h(
        'div',
        null,
        h('h2', null, sk.title, ' ', h('span', { class: `badge ${kind === 'builtin' ? '' : 'ai'}` }, t(`h.skill.kind.${kind}` as MessageKey))),
        h('p', { class: 'muted small' }, sk.description || t('h.skill.descOf', { tab: TAB_NAME[getLang()][stage] })),
        sk.edited ? h('p', { class: 'muted small' }, t('h.skill.editedAt', { at: fmtDate(sk.edited) })) : null
      ),
      h(
        'div',
        { class: 'actions' },
        kind !== 'builtin' ? button(t('h.skill.reset'), () => applySkill(stage, null, t('h.skill.restored')), 'btn small', { disabled: !editable() }) : null,
        button(t('h.skill.close'), () => { ui.skillOpen = ''; render() }, 'btn small ghost')
      )
    ),
    h('p', { class: 'muted small' }, t(stage === 'design' ? 'h.skill.whatDesign' : 'h.skill.whatTab', { tab: TAB_NAME[getLang()][stage] })),
    stage === 'design'
      ? h(
          'div',
          { class: 'skillsteps' },
          h('span', { class: 'muted small' }, t('h.skill.sections')),
          sk.sections.length ? sk.sections.map((x, i) => h('span', { class: 'chip static', title: x.hint }, `${i + 1}. ${x.title}`)) : h('span', { class: 'muted small' }, t('h.skill.sectionsAuto'))
        )
      : null,
    mine.length ? h('div', { class: 'skillsteps' }, h('span', { class: 'muted small' }, t('h.skill.tasks')), mine.map(taskChip)) : null,
    h('div', { class: 'skillhead' }, h('strong', { class: 'small' }, t('h.skill.text')), h('span', { class: 'muted small' }, t(kind === 'builtin' ? 'h.skill.textHelpBuiltin' : 'h.skill.textHelp'))),
    box,
    h(
      'div',
      { class: 'skillfoot' },
      button(t('h.skill.save'), () => saveSkillEdit(stage), 'btn small primary', { disabled: !editable() || !editing }),
      editing ? button(t('h.skill.discard'), () => { delete ui.skillDraft[stage]; render() }, 'btn small ghost') : null,
      editing ? h('span', { class: 'badge pending' }, t('h.skill.unsaved')) : null,
      h('span', { class: 'grow' }),
      sk.files.length ? h('span', { class: 'muted small', title: sk.files.map((f) => f.path).join('\n') }, t('h.skill.files', { n: sk.files.length })) : null
    ),
    h('div', { class: 'skillhead' }, h('strong', { class: 'small' }, t('h.skill.replace'))),
    drop,
    h('div', { class: 'skillfoot' }, button(t('h.skill.download'), () => downloadSkill(stage, sk), 'btn small ghost', { disabled: !orca.files }), h('span', { class: 'muted small' }, t(stage === 'design' ? 'h.skill.downloadHint' : 'h.skill.downloadHintTab')))
  )
}

// ------------------------------------------------------------------ conversation

/** `**bold**` and `code` in a message; everything else stays plain text. */
function richText(text: string): Child[] {
  const out: Child[] = []
  let last = 0
  for (const m of text.matchAll(/\*\*([^*\n]+)\*\*|`([^`\n]+)`/g)) {
    const at = m.index ?? 0
    if (at > last) out.push(text.slice(last, at))
    out.push(m[1] !== undefined ? h('strong', null, m[1]) : h('code', null, m[2]))
    last = at + m[0].length
  }
  out.push(text.slice(last))
  return out
}

function chatMessage(m: ChatMessage): HTMLElement {
  const mine = m.role === 'me'
  const tab = mine && m.stage ? h('span', { class: 'tabtag' }, TAB_NAME[getLang()][m.stage]) : null
  if (mine && m.task) {
    const task = tasks().find((x) => x.id === m.task)
    return h('div', { class: 'msg me task' }, tab, h('span', { class: 'taskpill', title: m.text }, '✦ ', task ? fillAgent(task.title, AGENT_NAME[ui.agent]) : m.task))
  }
  return h(
    'div',
    { class: `msg ${mine ? 'me' : 'ai'}` },
    mine ? null : h('span', { class: 'badge ai' }, authorName(m.role)),
    tab,
    h('div', { class: 'bubble' }, richText(m.text))
  )
}

const THINKING_HINT_MS = 120000
/** The agent took the message but no answer came for this long: offer a new agent. */
const TAKEN_HINT_MS = 10 * 60 * 1000

/** Ends the wait on the newest message; reopening the screen doesn't bring it back. */
function stopThinking(): void {
  ui.thinking = null
  ui.stoppedTurn = lastMineId(hub)
}

/** The wait shown under the conversation: this screen's own, or (after the screen was opened again)
 *  rebuilt from the file while the newest message is still unanswered. */
function shownThinking(): typeof ui.thinking {
  if (ui.thinking) return ui.thinking
  const p = pendingTurn(hub, ui.agent)
  if (!p || p.msgId === ui.stoppedTurn) return null
  const agent = (AGENTS as readonly string[]).includes(p.agent) ? (p.agent as AgentId) : ui.agent
  return { agent, at: p.at, relay: p.relay, msgId: p.msgId }
}

/** The waiting agent took the message (it reached the saved file); until then it needs a save. */
function relayed(msgId: string | undefined): boolean {
  const l = hub.listener
  if (!l || !msgId || l.chat !== hub.design.chatId) return false
  const ids = hub.design.chat.map((m) => m.id)
  const seen = ids.indexOf(l.seen)
  return seen >= 0 && seen >= ids.indexOf(msgId)
}

function thinkingHint(th: { agent: AgentId; at: number; relay?: boolean; msgId?: string }): HTMLElement {
  const name = AGENT_NAME[th.agent]
  const late = Date.now() - th.at > THINKING_HINT_MS
  if (!th.relay) return h('div', { class: 'muted small' }, t(late ? 'h.chat.noReply' : 'h.chat.thinkingHint', { agent: name }))
  if (relayed(th.msgId)) return h('div', { class: 'muted small' }, t(late ? 'h.chat.noReply' : 'h.chat.delivered', { agent: name }))
  return h('div', { class: 'needsave small' }, t(late ? 'h.chat.noReplyRelay' : 'h.chat.needSave', { agent: name }))
}

/** Questions to start from on the other tabs (also offered above the box there). */
const TAB_STARTERS: Record<Exclude<Stage, 'design'>, MessageKey[]> = {
  experiment: ['h.chat.exp1', 'h.chat.exp2'],
  analysis: ['h.chat.ana1', 'h.chat.ana2'],
  paper: ['h.chat.pap1', 'h.chat.pap2'],
  library: ['h.chat.lib1', 'h.chat.lib2']
}

function chatLog(): HTMLElement {
  // file order: an answer is merged in after the message it answers
  const list = hub.design.chat
  const name = AGENT_NAME[ui.agent]
  // the dataset starter belongs to the built-in data-flow skill
  const keys: MessageKey[] = ui.stage !== 'design' ? TAB_STARTERS[ui.stage] : skill().source === 'builtin' ? ['h.chat.starter1', 'h.chat.starter2', 'h.chat.starter3'] : ['h.chat.starter1', 'h.chat.starter3']
  const starters = keys.map((k) => button(t(k), () => sendChat(t(k)), 'chip starter', { disabled: !editable() }))
  const th = shownThinking()
  return h(
    'div',
    { class: 'chatlog', dataset: { scroll: 'chat' } },
    list.length
      ? list.map(chatMessage)
      : h('div', { class: 'chatempty' }, h('h3', null, t('h.chat.emptyTitle')), h('p', { class: 'muted' }, t('h.chat.emptyDesc', { agent: name, skill: skill().title })), h('div', { class: 'starters' }, starters)),
    th
      ? h(
          'div',
          { class: 'msg ai thinking', role: 'status' },
          h('span', { class: 'badge ai' }, AGENT_NAME[th.agent]),
          h(
            'div',
            { class: 'bubble' },
            h('span', { class: 'dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
            ' ',
            t(th.relay && !relayed(th.msgId) ? 'h.chat.notSent' : 'h.chat.thinking', { agent: AGENT_NAME[th.agent] }),
            thinkingHint(th),
            h(
              'div',
              { class: 'row' },
              th.relay && Date.now() - th.at > (relayed(th.msgId) ? TAKEN_HINT_MS : THINKING_HINT_MS) ? button(t('h.chat.fresh', { agent: AGENT_NAME[th.agent] }), () => void chatTurn(true), 'btn small', { disabled: !editable() }) : null,
              button(t('h.chat.stop'), () => { stopThinking(); render() }, 'btn small ghost')
            )
          )
        )
      : null
  )
}

/** The suggested next messages for the empty chat box (none while an answer is awaited). */
function suggestions(): { list: string[]; i: number } {
  const list = editable() && !shownThinking() ? chatSuggestions(hub) : []
  const id = hub.design.chat[hub.design.chat.length - 1]?.id ?? ''
  if (ui.sugAt.id !== id) ui.sugAt = { id, i: 0 }
  return { list, i: list.length ? ui.sugAt.i % list.length : 0 }
}

function composer(): HTMLElement {
  const send = () => sendChat(ui.chatDraft)
  const sug = suggestions()
  const ghost = () => sug.list[sug.i] ?? ''
  const box = textarea('chat:draft', ui.chatDraft, ghost() || t('h.chat.placeholder'), (v) => { ui.chatDraft = v }, 2)
  const hint = sug.list.length ? h('div', { class: 'sughint muted small', 'aria-live': 'polite' }) : null
  const showHint = () => {
    if (!hint) return
    box.placeholder = ghost()
    box.classList.toggle('ghost', !ui.chatDraft)
    hint.hidden = !!ui.chatDraft
    hint.replaceChildren(
      button([h('kbd', null, 'Tab'), ' ', t('h.chat.sugTake')], take, 'sugbtn', { title: t('h.chat.sugTip') }),
      ...(sug.list.length > 1 ? [button([h('kbd', null, '→'), ' ', t('h.chat.sugNext', { i: String(sug.i + 1), n: String(sug.list.length) })], next, 'sugbtn')] : [])
    )
  }
  // takes the suggestion into the box to edit or send (Enter)
  const take = () => {
    ui.chatDraft = box.value = ghost()
    grow(box)
    box.focus()
    box.setSelectionRange(box.value.length, box.value.length)
    showHint()
  }
  const next = () => {
    sug.i = ui.sugAt.i = (sug.i + 1) % sug.list.length
    showHint()
  }
  showHint()
  box.addEventListener('input', showHint)
  box.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      send()
      return
    }
    if (ui.chatDraft || !sug.list.length || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault()
      take()
    } else if ((e.key === 'ArrowRight' || e.key === 'ArrowDown') && sug.list.length > 1) {
      e.preventDefault()
      next()
    }
  })
  const live = liveListener(hub, ui.agent)
  const quick = ui.stage !== 'design' && hub.design.chat.length
    ? h('div', { class: 'quick' }, TAB_STARTERS[ui.stage].map((k) => button(t(k), () => sendChat(t(k)), 'chip starter', { disabled: !editable() })))
    : null
  return h(
    'div',
    { class: 'composer' },
    quick,
    live ? h('div', { class: 'liveline muted small' }, h('span', { class: 'livedot', 'aria-hidden': 'true' }), t('h.chat.live', { agent: AGENT_NAME[ui.agent] })) : null,
    hint,
    box,
    button(t('h.chat.send'), send, 'btn primary', { disabled: !editable() })
  )
}

/** The conversation, at the right of the design stage, always beside the graph. */
function chatPane(): HTMLElement {
  return h(
    'aside',
    { class: 'sec chat chatpane' },
    h('div', { class: 'sechead' }, h('div', null, h('h2', null, t('h.sub.chat')), ui.stage !== 'design' ? h('p', { class: 'muted small' }, t('h.chat.shared')) : null), h('div', { class: 'actions' }, resetControl('chat'))),
    chatLog(),
    composer()
  )
}

// ------------------------------------------------------------------ data-flow graph

/** Which graph the flow tools show and edit: the design's (''), or a version's (its id). */
let flowTarget = ''

/** The graph as the screen shows it (the skill's starting chain while the file has none). */
function graphNodes(): FlowStage[] {
  return flowTarget ? versionFlow(flowTarget) : flowStages(hub, skill().sections)
}

/** The graph being edited in `d`; the first edit writes what the screen showed. */
function flowOf(d: Hub): FlowStage[] {
  if (flowTarget) {
    if (!d.versionFlows[flowTarget]) d.versionFlows[flowTarget] = structuredClone(versionFlow(flowTarget))
    return d.versionFlows[flowTarget]
  }
  if (!d.design.flow.length) d.design.flow = structuredClone(flowStages(hub, skill().sections))
  return d.design.flow
}

function setFlowOf(d: Hub, flow: FlowStage[]): void {
  if (flowTarget) d.versionFlows[flowTarget] = flow
  else d.design.flow = flow
}

/** The graph may change here: the design's always, a version's only while it is a draft. */
function flowEditable(): boolean {
  return editable() && (!flowTarget || versionOpen(flowTarget))
}

/** Edits one node of the graph; a change to what it says (not its place or status) in a draft's
 *  graph leaves it pending until an agent puts it into the code. */
function editStage(id: string, fn: (st: FlowStage) => void, rerender = false, content = true): void {
  update((d) => {
    const st = flowOf(d).find((x) => x.id === id)
    if (st) {
      fn(st)
      if (content) markPending(d, id)
    }
  }, rerender)
}

/** Nodes of the draft's graph the person changed that the code doesn't have yet. */
function markPending(d: Hub, ...ids: string[]): void {
  if (!flowTarget || !versionOpen(flowTarget)) return
  const note = { ...d.versionNotes[flowTarget] }
  note.pending = [...new Set([...(note.pending ?? []), ...ids])]
  d.versionNotes[flowTarget] = note
}

function pendingOf(id: string): string[] {
  return hub.versionNotes[id]?.pending ?? []
}

const splitLines = (v: string) => v.split('\n').map((x) => x.trim()).filter(Boolean)

/** The kinds a node can be: the skill's sections, then merge and other. */
function kindOptions(): [string, string][] {
  return [...skill().sections.map((x): [string, string] => [x.id, x.title]), ...EXTRA_KINDS.map((k): [string, string] => [k, t(`h.flow.kind.${k}` as MessageKey)])]
}

function kindLabel(kind: string): string {
  return kindOptions().find(([id]) => id === kind)?.[1] ?? kind
}

const KIND_COLORS = ['#3b7dd8', '#2f9e8f', '#8a63d2', '#d9822b', '#c2417a', '#4f8a2e', '#b0802a', '#5a6acf', '#d0453a', '#7a7a7a']

function kindColor(kind: string): string {
  const i = kindOptions().findIndex(([id]) => id === kind)
  return i < 0 ? '#8a8f98' : KIND_COLORS[i % KIND_COLORS.length]
}

function selectNode(id: string | null): void {
  ui.sel = id ? { type: 'node', id } : null
  if (id) ui.fullSide = 'node'
  ui.selEdge = null
  ui.nodeConfirm = ''
  render()
}

/** A new node of `kind`; when a node is selected the new one takes its data. */
function addNode(kind: string): void {
  if (!flowEditable()) return
  const from = ui.sel?.type === 'node' ? ui.sel.id : ''
  let id = ''
  update((d) => {
    const flow = flowOf(d)
    id = newNodeId(flow, kind)
    flow.push({ id, title: kindLabel(kind), kind, inputs: from && flow.some((x) => x.id === from) ? [from] : [], summary: '', points: [], output: '', open: [], status: 'todo' })
    markPending(d, id)
  })
  ui.sel = { type: 'node', id }
  ui.selEdge = null
  render()
  requestAnimationFrame(() => {
    const el = app.querySelector<HTMLInputElement>(`[data-focus="st:${CSS.escape(id)}:title"]`)
    el?.focus()
    el?.select()
  })
}

function connect(from: string, to: string): void {
  const why = edgeRefusal(graphNodes(), from, to)
  if (why) {
    if (why !== 'exists') ui.notice = { tone: 'error', text: t(why === 'loop' ? 'h.flow.edgeLoop' : 'h.flow.edgeBad') }
    render()
    return
  }
  editStage(to, (x) => { x.inputs = [...x.inputs, from] }, true)
}

function removeEdge(e: { from: string; to: string }): void {
  ui.selEdge = null
  editStage(e.to, (x) => { x.inputs = x.inputs.filter((i) => i !== e.from) }, true)
}

function deleteNode(id: string): void {
  update((d) => {
    setFlowOf(d, removeNode(flowOf(d), id))
    markPending(d, id)
  })
  ui.sel = null
  ui.nodeConfirm = ''
  render()
}

function arrange(): void {
  update((d) => {
    for (const n of flowOf(d)) delete n.pos
  }, true)
}

/** Zooms the graph, keeping the middle of what is in view (or `anchor`) where it is. */
function setZoom(next: number, anchor?: { x: number; y: number; vx: number; vy: number }): void {
  const z = clampZoom(next)
  const view = app.querySelector<HTMLElement>('[data-scroll="flow"]')
  const a = anchor ?? (view ? { vx: view.clientWidth / 2, vy: view.clientHeight / 2, x: (view.scrollLeft + view.clientWidth / 2) / ui.zoom, y: (view.scrollTop + view.clientHeight / 2) / ui.zoom } : null)
  ui.zoom = z
  if (a) ui.flowScroll = [Math.max(0, a.x * z - a.vx), Math.max(0, a.y * z - a.vy)]
  render()
}

/** The zoom at which the whole graph fits the visible area. */
function fitZoom(): void {
  const view = app.querySelector<HTMLElement>('[data-scroll="flow"]')
  if (!view) return
  const size = canvasSize(placeNodes(graphNodes()))
  ui.zoom = clampZoom(Math.min(1.5, (view.clientWidth - 24) / size.w, (view.clientHeight - 24) / size.h))
  ui.flowScroll = [0, 0]
  render()
}

function setFull(on: boolean): void {
  ui.flowFull = on
  ui.flowScroll = null
  render()
}

/** The design's graph; `side` (the picked node's details) goes beside it. */
function flowSection(side?: HTMLElement): HTMLElement {
  return flowSectionWith({
    side,
    title: t('h.flow.title'),
    help: t('h.flow.help'),
    actions: [resetControl('design'), taskButton('fill', 'small'), taskButton('organize', 'small'), taskButton('tidy', 'small'), ...addedButtons('summary', 'small')]
  })
}

/** The graph with its tools; a version's shows what changed from its parent (`mark`). */
function flowSectionWith(o: { title: string; help: string; actions: Child[]; mark?: (id: string) => string; notes?: Child[]; full?: boolean; side?: HTMLElement }): HTMLElement {
  const nodes = graphNodes()
  const pos = placeNodes(nodes)
  const kinds = kindOptions()
  const kindPick = select('flow:newkind', ui.newKind || kinds[0]?.[0] || 'other', kinds, (v) => { ui.newKind = v }, t('h.flow.kind'))
  const canvas = flowCanvas({
    nodes,
    pos,
    size: canvasSize(pos),
    selected: ui.sel?.type === 'node' ? ui.sel.id : null,
    selectedEdge: ui.selEdge,
    editable: flowEditable(),
    zoom: ui.zoom,
    onZoom: setZoom,
    kindLabel,
    kindColor,
    statusLabel: (st) => t(`h.flow.status.${st}` as MessageKey),
    labels: { connect: t('h.flow.connect'), removeEdge: t('h.flow.removeEdge'), openCount: (n) => t('h.flow.openCount', { n }) },
    onSelect: selectNode,
    onSelectEdge: (e) => { ui.selEdge = e; render() },
    onMove: (id, p) => editStage(id, (x) => { x.pos = { x: p.x, y: p.y, down: true } }, true, false),
    onConnect: connect,
    onRemoveEdge: removeEdge,
    mark: o.mark,
    onDrag: (active) => {
      dragging = active
      if (!active && renderDeferred) {
        renderDeferred = false
        render()
      }
    }
  })
  if (ui.flowHeight && !ui.flowFull) canvas.style.height = ui.flowHeight
  if (ui.flowWidth && o.side) canvas.style.width = ui.flowWidth
  return h(
    'section',
    { class: `sec flowsec ${ui.flowFull ? 'full' : ''}` },
    h(
      'div',
      { class: 'sechead' },
      h('div', null, h('h2', null, o.title), h('p', { class: 'muted small' }, o.help)),
      h('div', { class: 'actions' }, ...o.actions)
    ),
    ...(o.notes ?? []),
    h(
      'div',
      { class: 'ftools' },
      kindPick,
      button(`+ ${t('h.flow.addNode')}`, () => addNode(ui.newKind || kinds[0]?.[0] || 'other'), 'btn small', { disabled: !flowEditable(), title: t('h.flow.addNodeTip') }),
      button(t('h.flow.arrange'), arrange, 'btn small ghost', { disabled: !flowEditable() || !nodes.some((n) => n.pos), title: t('h.flow.arrangeTip') }),
      h('span', { class: 'grow' }),
      h(
        'div',
        { class: 'zoom', role: 'group', 'aria-label': t('h.flow.zoom') },
        button('−', () => setZoom(ui.zoom / 1.2), 'btn small', { title: t('h.flow.zoomOut'), 'aria-label': t('h.flow.zoomOut'), disabled: ui.zoom <= 0.25 }),
        button(`${Math.round(ui.zoom * 100)}%`, () => setZoom(1), 'btn small ghost zoomval', { title: t('h.flow.zoomReset') }),
        button('+', () => setZoom(ui.zoom * 1.2), 'btn small', { title: t('h.flow.zoomIn'), 'aria-label': t('h.flow.zoomIn'), disabled: ui.zoom >= 2 }),
        button(t('h.flow.fit'), fitZoom, 'btn small ghost', { title: t('h.flow.fitTip') })
      ),
      o.full === false ? null : button(ui.flowFull ? t('h.flow.fullExit') : t('h.flow.full'), () => setFull(!ui.flowFull), 'btn small', { title: ui.flowFull ? t('h.flow.fullExitTip') : t('h.flow.fullTip') })
    ),
    nodes.length
      ? o.side ? h('div', { class: 'fbody' }, canvas, h('div', { class: 'fside', dataset: { scroll: 'fside' } }, o.side)) : canvas
      : h('p', { class: 'muted empty' }, t('h.skill.sectionsAuto'))
  )
}

/** The selected node's (or idea's) details, beside the graph. */
function detailPanel(): HTMLElement {
  const sel = ui.sel
  if (sel?.type === 'idea') {
    const idea = hub.design.ideas.find((x) => x.id === sel.id)
    if (idea) return h('section', { class: 'sec detail ideadetail' }, ideaCard(idea, true))
  }
  const node = sel?.type === 'node' ? graphNodes().find((x) => x.id === sel.id) : undefined
  if (!node) return h('section', { class: 'sec detail empty' }, h('p', { class: 'muted' }, t(flowTarget ? 'h.flow.pickNodeVer' : 'h.flow.pickNode')))
  return nodeDetail(node)
}

function discuss(st: FlowStage): void {
  const q = st.open[0]
  ui.chatDraft = q ? t('h.flow.discussMsgQ', { title: st.title, q }) : t('h.flow.discussMsg', { title: st.title })
  render()
  requestAnimationFrame(() => app.querySelector<HTMLTextAreaElement>('[data-focus="chat:draft"]')?.focus())
}

function nodeDetail(st: FlowStage): HTMLElement {
  const el = nodeDetailInner(st)
  // a locked version's graph is shown as it was
  if (!flowEditable()) el.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select').forEach((x) => { x.disabled = true })
  return el
}

function nodeDetailInner(st: FlowStage): HTMLElement {
  const nodes = graphNodes()
  const hint = skill().sections.find((x) => x.id === st.kind)?.hint ?? ''
  const setStatus = (status: FlowStatus) => editStage(st.id, (x) => { x.status = status }, true, false)
  const title = (id: string) => nodes.find((x) => x.id === id)?.title ?? id
  const outs = nodes.filter((x) => x.inputs.includes(st.id))
  const canTake = nodes.filter((x) => x.id !== st.id && !st.inputs.includes(x.id) && !edgeRefusal(nodes, x.id, st.id))
  const del = ui.nodeConfirm === st.id
    ? h(
        'span',
        { class: 'confirm', role: 'alert' },
        h('span', null, t('h.flow.deleteAsk', { title: st.title })),
        button(t('h.reset.yes'), () => deleteNode(st.id), 'btn small danger', { disabled: !flowEditable() }),
        button(t('h.reset.no'), () => { ui.nodeConfirm = ''; render() }, 'btn small ghost')
      )
    : button(t('h.flow.delete'), () => { ui.nodeConfirm = st.id; render() }, 'btn small ghost reset', { disabled: !flowEditable() })
  return h(
    'section',
    { class: `sec detail stagecard ${st.status}`, id: `stage-${st.id}`, style: `--kind:${kindColor(st.kind)}` },
    h(
      'div',
      { class: 'sechead' },
      h(
        'div',
        { class: 'dtitle' },
        input(`st:${st.id}:title`, st.title, t('h.flow.nodeTitle'), (v) => editStage(st.id, (x) => { x.title = v }), { class: 'ntitle', 'aria-label': t('h.flow.nodeTitle') }),
        select(`st:${st.id}:kind`, st.kind, kindOptions().some(([id]) => id === st.kind) ? kindOptions() : [[st.kind, st.kind || '-'], ...kindOptions()], (v) => editStage(st.id, (x) => { x.kind = v }, true), t('h.flow.kind'))
      ),
      h(
        'div',
        { class: 'actions' },
        h(
          'div',
          { class: 'chips', role: 'group' },
          FLOW_STATUSES.map((s) => button(t(`h.flow.status.${s}` as MessageKey), () => setStatus(s), `chip fs-${s} ${st.status === s ? 'on' : ''}`, { disabled: !flowEditable(), 'aria-pressed': st.status === s ? 'true' : 'false' }))
        ),
        button(t('h.flow.discuss'), () => discuss(st), 'btn small'),
        del
      )
    ),
    hint ? h('p', { class: 'muted small' }, hint) : null,
    h(
      'div',
      { class: 'links' },
      h('span', { class: 'muted small' }, t('h.flow.inputs')),
      st.inputs.length
        ? st.inputs.map((id) =>
            h('span', { class: 'chip static link' }, title(id), flowEditable() ? button('×', () => removeEdge({ from: id, to: st.id }), 'icon', { title: t('h.flow.removeEdge'), 'aria-label': t('h.flow.removeEdge') }) : null)
          )
        : h('span', { class: 'muted small' }, t('h.flow.none')),
      canTake.length && flowEditable()
        ? select(`st:${st.id}:addin`, '', [['', `+ ${t('h.flow.addInput')}`], ...canTake.map((x): [string, string] => [x.id, x.title])], (v) => { if (v) connect(v, st.id) }, t('h.flow.addInput'))
        : null,
      h('span', { class: 'muted small sep' }, t('h.flow.outputsTo')),
      outs.length ? outs.map((x) => button(x.title, () => selectNode(x.id), 'chip link')) : h('span', { class: 'muted small' }, t('h.flow.none'))
    ),
    h(
      'div',
      { class: 'fields' },
      h('label', { class: 'fl' }, h('span', null, t('h.flow.summary')), textarea(`st:${st.id}:summary`, st.summary, hint, (v) => editStage(st.id, (x) => { x.summary = v }))),
      h(
        'div',
        { class: 'fields two' },
        h('label', { class: 'fl' }, h('span', null, t('h.flow.points')), textarea(`st:${st.id}:points`, st.points.join('\n'), t('h.flow.pointsPh'), (v) => editStage(st.id, (x) => { x.points = splitLines(v) }), 2)),
        h('label', { class: 'fl' }, h('span', null, t('h.flow.open')), textarea(`st:${st.id}:open`, st.open.join('\n'), t('h.flow.openPh'), (v) => editStage(st.id, (x) => { x.open = splitLines(v) }), 2))
      ),
      h('label', { class: 'fl' }, h('span', null, t('h.flow.output')), input(`st:${st.id}:output`, st.output, t('h.flow.outputPh'), (v) => editStage(st.id, (x) => { x.output = v }))),
      stageIdeas(st)
    )
  )
}

/** The adopted ideas that belong to this node, so the graph shows where each one went. */
function stageIdeas(st: FlowStage): HTMLElement | null {
  const ideas = hub.design.ideas.filter((i) => i.stage === st.id && i.status === 'adopted')
  if (!ideas.length) return null
  return h(
    'div',
    { class: 'fl stageideas' },
    h('span', null, t('h.flow.ideas')),
    h('div', { class: 'chips' }, ideas.map((i) => button([i.text, ideaPending(i) ? ` · ${t('h.idea.pending')}` : ''], () => { ui.sel = { type: 'idea', id: i.id }; render() }, `chip adopted ${ideaPending(i) ? 'pendingidea' : ''}`, { title: [i.detail, i.how].filter(Boolean).join('\n\n') || i.text })))
  )
}

// ------------------------------------------------------------------ idea board (strip)

/** The idea board as one row across the top: small cards; pressing one opens it under the graph. */
function ideaStrip(): HTMLElement {
  const ideas = hub.design.ideas
  const add = () => {
    const value = ui.ideaDraft.trim()
    if (!value) return
    let id = ''
    update((d) => {
      id = newId('i')
      d.design.ideas.push({ id, text: value, status: 'new', author: 'me', note: '', createdAt: new Date().toISOString(), detail: '', how: '', stage: '', applied: '' })
    }, false)
    ui.ideaDraft = ''
    ui.sel = { type: 'idea', id }
    render()
  }
  const box = input('idea:new', ui.ideaDraft, t('h.idea.placeholder'), (v) => { ui.ideaDraft = v }, {
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault()
        add()
      }
    }
  })
  const order: Record<IdeaStatus, number> = { adopted: 0, new: 1, hold: 2, dropped: 3 }
  const sorted = [...ideas].sort((a, b) => order[a.status] - order[b.status])
  const card = (i: Idea) => {
    const on = ui.sel?.type === 'idea' && ui.sel.id === i.id
    return button(
      [
        h('span', { class: 'irow' }, h('span', { class: `chip mini ${i.status}` }, t(`h.idea.status.${i.status}` as MessageKey)), h('span', { class: `who ${i.author === 'me' ? '' : 'ai'}` }, authorName(i.author)), ideaPending(i) ? h('span', { class: 'badge pending' }, t('h.idea.pending')) : null),
        h('span', { class: 'itext' }, truncate(i.text, 70))
      ],
      () => { ui.sel = on ? null : { type: 'idea', id: i.id }; ui.selEdge = null; render() },
      `ichip ${i.status} ${on ? 'on' : ''}`,
      { 'aria-pressed': on ? 'true' : 'false', title: [i.text, i.detail].filter(Boolean).join('\n\n') }
    )
  }
  return h(
    'section',
    { class: 'sec ideastrip', id: 'sec-ideas' },
    h(
      'div',
      { class: 'sechead' },
      h('div', null, h('h2', null, t('h.sec.ideas')), h('p', { class: 'muted small' }, t('h.idea.stripHelp'))),
      h('div', { class: 'actions' }, resetControl('ideas'), taskButton('meeting', 'small'), ...addedButtons('ideas', 'small'))
    ),
    h(
      'div',
      { class: 'istrip', dataset: { scroll: 'ideas' } },
      h('div', { class: 'iadd' }, box, button(t('h.idea.add'), add, 'btn small', { disabled: !editable() })),
      sorted.length ? sorted.map(card) : h('p', { class: 'muted small empty' }, t('h.idea.empty'))
    )
  )
}

function legacySection(): HTMLElement | null {
  const filled = legacyFields(hub)
  if (!filled.length && ui.confirm !== 'legacy') return null
  return h(
    'details',
    { class: 'sec legacy', open: ui.confirm === 'legacy' || undefined },
    h('summary', null, h('strong', null, t('h.flow.legacy')), ' ', h('span', { class: 'muted small' }, t('h.flow.legacyDesc'))),
    h('div', { class: 'actions' }, resetControl('legacy')),
    h('div', { class: 'fields two' }, filled.map(field))
  )
}

/**
 * The design stage on one screen: the idea board across the top; below it the data-flow graph
 * with the selected node's details under it (left) and the conversation (right), so the design can
 * be read, edited and talked about at the same time.
 */
// ------------------------------------------------------------------ design documents
// Files from outside (a design brief written with another AI, an earlier proposal) the design
// starts from. The note keeps their text; a PDF rides along until the project's machine writes it
// into .rnote/docs/. Every request names the ones marked for the AI (prompts.ts docsBlock).

/** Reads a chosen or dropped file into a design document (its text, or a PDF's bytes). */
async function readDoc(file: File): Promise<{ doc: DesignDoc; cut: boolean }> {
  const kind = docKind(file.name)
  if (kind === 'old') throw new Error(t('h.docs.old'))
  if (!kind) throw new Error(t('h.docs.badType'))
  const doc: DesignDoc = { id: newDocId(), name: file.name.slice(0, 200), kind, size: file.size, addedAt: new Date().toISOString(), note: '', use: true, text: '', data: '', file: '' }
  const max = kind === 'pdf' ? DOC_PDF_MAX : kind === 'text' ? DOC_TEXT_FILE_MAX : DOC_OFFICE_MAX
  if (file.size > max) throw new Error(t('h.docs.tooBig', { mb: Math.round(max / MB) }))
  const buf = await file.arrayBuffer()
  if (kind === 'pdf') {
    doc.data = toBase64(buf)
    return { doc, cut: false }
  }
  let text = ''
  if (kind === 'text') text = decodeText(new Uint8Array(buf))
  else {
    const limits = { maxBytes: DOC_OFFICE_MAX, entryMax: 16 * MB }
    const parts = officeParts(kind, listZip(buf, limits).map((x) => x.path))
    const got = await readZipTexts(buf, (p) => parts.includes(p), limits)
    const texts = parts.map((p) => got.find((g) => g.path === p)?.text ?? '').map((x) => officeText(x, kind))
    text = kind === 'pptx' ? texts.map((x, i) => `[${t('h.docs.slide', { n: i + 1 })}]\n${x}`).join('\n\n') : texts.join('\n\n')
  }
  text = tidyText(text)
  if (!text) throw new Error(t('h.docs.empty'))
  const cut = text.length > DOC_TEXT_MAX
  doc.text = cut ? text.slice(0, DOC_TEXT_MAX) : text
  return { doc, cut }
}

async function takeDocs(files: FileList | null | undefined): Promise<void> {
  if (!files?.length || !editable()) return
  const added: string[] = []
  const problems: string[] = []
  for (const file of Array.from(files)) {
    if (hub.docs.length + added.length >= DOCS_MAX) {
      problems.push(t('h.docs.tooMany', { max: DOCS_MAX }))
      break
    }
    try {
      const { doc, cut } = await readDoc(file)
      const total = hub.docs.reduce((n, d) => n + d.text.length, 0)
      if (total + doc.text.length > DOCS_TEXT_TOTAL_MAX) throw new Error(t('h.docs.full'))
      update((d) => { d.docs.push(doc) }, false)
      added.push(cut ? t('h.docs.cutName', { name: file.name }) : file.name)
    } catch (e) {
      problems.push(`${file.name}: ${message(e)}`)
    }
  }
  ui.notice = problems.length
    ? { tone: 'error', text: [added.length ? t('h.docs.added', { names: added.join(', ') }) : '', ...problems].filter(Boolean).join(' · ') }
    : { tone: 'info', text: t('h.docs.added', { names: added.join(', ') }) }
  render()
}

function docSize(n: number): string {
  return n >= MB ? `${(n / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`
}

const DOC_KIND_LABEL: Record<DesignDoc['kind'], string> = { text: 'TXT', docx: 'Word', hwpx: 'HWPX', pptx: 'PPT', pdf: 'PDF' }

function docRow(d: DesignDoc): HTMLElement {
  const edit = (fn: (x: DesignDoc) => void, now = true) => update((h) => { const x = h.docs.find((y) => y.id === d.id); if (x) fn(x) }, now)
  const open = ui.docOpen === d.id
  const ext = /\.(md|markdown)$/i.test(d.name) ? 'MD' : DOC_KIND_LABEL[d.kind]
  const where = d.kind === 'pdf' ? (d.file ? t('h.docs.pdfSaved', { path: d.file }) : t('h.docs.pdfWaiting')) : t('h.docs.chars', { n: d.text.length.toLocaleString() })
  const use = h('input', { type: 'checkbox', disabled: !editable(), onchange: (e: Event) => edit((x) => { x.use = (e.target as HTMLInputElement).checked }) })
  use.checked = d.use
  return h(
    'div',
    { class: `docrow ${d.use ? '' : 'off'}` },
    h(
      'div',
      { class: 'docline' },
      h('label', { class: 'docuse', title: t('h.docs.useTip') }, use, h('span', { class: 'small' }, t('h.docs.use'))),
      h('span', { class: 'badge' }, ext),
      h('strong', { class: 'docname', title: d.name }, d.name),
      h('span', { class: 'muted small' }, `${docSize(d.size)} · ${fmtDate(d.addedAt)} · ${where}`),
      h('span', { class: 'grow' }),
      d.kind !== 'pdf' ? button(open ? t('h.docs.hide') : t('h.docs.show'), () => { ui.docOpen = open ? '' : d.id; render() }, 'btn small ghost', { 'aria-expanded': open ? 'true' : 'false' }) : null,
      button(t('h.docs.remove'), () => {
        if (!confirm(t('h.docs.removeConfirm', { name: d.name }))) return
        update((h) => { h.docs = h.docs.filter((x) => x.id !== d.id) }, true)
        render()
      }, 'btn small ghost', { disabled: !editable() })
    ),
    input(`doc:note:${d.id}`, d.note, t('h.docs.notePh'), (v) => edit((x) => { x.note = v }, false), { class: 'docnote', 'aria-label': t('h.docs.notePh') }),
    open ? h('pre', { class: 'docpreview' }, d.text.length > 20000 ? `${d.text.slice(0, 20000)}\n…` : d.text) : null
  )
}

function docsStrip(): HTMLElement {
  const docs = hub.docs
  const picker = h('input', { type: 'file', multiple: true, accept: '.md,.markdown,.txt,.text,.rst,.tex,.org,.yaml,.yml,.json,.csv,.tsv,.docx,.hwpx,.pptx,.pdf,.hwp,.doc,.ppt', class: 'hidden', onchange: (e: Event) => void takeDocs((e.target as HTMLInputElement).files) })
  const drag = {
    ondragover: (e: DragEvent) => {
      e.preventDefault()
      if (!ui.docDrag) { ui.docDrag = true; render() }
    },
    ondragleave: (e: DragEvent) => {
      if ((e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) return
      ui.docDrag = false
      render()
    },
    ondrop: (e: DragEvent) => {
      e.preventDefault()
      ui.docDrag = false
      void takeDocs(e.dataTransfer?.files)
    }
  }
  const pick = button(t('h.docs.pick'), () => picker.click(), 'btn small', { disabled: !editable() })
  if (!docs.length) {
    return h(
      'section',
      { class: `sec docstrip empty ${ui.docDrag ? 'over' : ''}`, id: 'sec-docs', ...drag },
      h('div', { class: 'docline' }, h('strong', null, t('h.docs.title')), h('span', { class: 'muted small' }, t('h.docs.emptyDesc')), h('span', { class: 'grow' }), pick, picker)
    )
  }
  const used = docsInUse(docs).length
  return h(
    'section',
    { class: `sec docstrip ${ui.docDrag ? 'over' : ''}`, id: 'sec-docs', ...drag },
    h(
      'div',
      { class: 'sechead' },
      h('div', null, h('h2', null, t('h.docs.title')), h('p', { class: 'muted' }, used ? t('h.docs.desc', { n: used }) : t('h.docs.noneUsed'))),
      h('div', { class: 'actions' }, used && ui.started ? taskButton('docs', 'small') : null, pick, picker)
    ),
    docs.map(docRow),
    h('p', { class: 'muted small' }, t('h.docs.foot'))
  )
}

function designStage(): HTMLElement {
  if (!ui.started) return startScreen()
  return h(
    'div',
    { class: 'stage designstage' },
    h('div', { class: 'subbar' }, h('p', { class: 'muted small' }, t('h.flow.intro', { skill: skill().title })), h('span', { class: 'grow' }), skillBar('design')),
    skillPanel('design'),
    docsStrip(),
    hub.design.flow.length ? prepareCard() : null,
    ideaStrip(),
    h(
      'div',
      { class: 'designgrid' },
      ui.flowFull
        ? h('div', { class: 'dleft', dataset: { scroll: 'left' } }, h('p', { class: 'muted empty' }, t('h.flow.fullOn')), legacySection(), refsSection())
        : h('div', { class: 'dleft', dataset: { scroll: 'left' } }, flowSection(detailPanel()), legacySection(), refsSection()),
      ui.flowFull && ui.fullSide === 'chat' ? h('aside', { class: 'sec chat chatpane' }, h('p', { class: 'muted' }, t('h.flow.fullOn'))) : chatPane()
    ),
    // the graph over the whole window, with the selected node beside it
    ui.flowFull
      ? h(
          'div',
          { class: 'flowfull', role: 'dialog', 'aria-label': t('h.flow.title') },
          flowSection(),
          h(
            'div',
            { class: `fullside ${ui.fullSide}` },
            h(
              'div',
              { class: 'seg2', role: 'tablist' },
              (['node', 'chat'] as const).map((k) =>
                button(t(k === 'node' ? 'h.flow.sideNode' : 'h.sub.chat'), () => { ui.fullSide = k; render() }, ui.fullSide === k ? 'on' : '', { role: 'tab', 'aria-selected': ui.fullSide === k ? 'true' : 'false' })
              )
            ),
            ui.fullSide === 'chat' ? chatPane() : detailPanel()
          )
        )
      : null
  )
}

// ------------------------------------------------------------------ getting ready for experiments

/** What the project still lacks before its first run: the recording tools (and git with them), or
 *  only git. Records in the note mean the tools are there, whatever workspace is focused. */
function prepareNeeds(): 'tools' | 'git' | null {
  const p = ui.project
  if (hub.records) return hub.helper ? (hub.helper.noGit ? 'git' : null) : p?.kind === 'ok' && !p.git ? 'git' : null
  if (p?.kind === 'ok') return !p.initialized ? 'tools' : !p.git ? 'git' : null
  return p?.kind === 'remote' ? 'tools' : null
}

/** The end of getting ready: `reason` when something failed. */
function prepared(reason: string | null): void {
  ui.prepBusy = false
  ui.notice = reason === null
    ? { tone: 'info', text: versionList().length ? t('h.prep.done') : t('h.prep.doneFirst', { task: fillAgent(tasks().find((x) => x.id === 'train')?.title ?? '', AGENT_NAME[ui.agent]) }) }
    : { tone: 'error', text: t('h.prep.failed', { reason }) }
  void loadProject()
}

/** Installs the tools and rules and starts git, here or through the server helper, and moves on
 *  to the experiment tab. */
async function prepareProject(): Promise<void> {
  if (ui.prepBusy || !editable()) return
  ui.prepBusy = true
  ui.notice = null
  ui.stage = 'experiment'
  render()
  try {
    await session?.flush().catch(() => {})
    const lang = getLang()
    const r = await orca.plugin.request('project.prepare', { lang, note: hub.createdAt, dir: hub.dir })
    if (r.ok || !r.remote) return prepared(r.ok ? null : r.reason ?? '')
    if (!helperReady()) return prepared(t('h.run.noHelper'))
    const id = newId('q')
    update((d) => {
      d.requests.push({ id, agent: 'setup', prompt: lang, status: 'pending', createdAt: new Date().toISOString(), nonce: hub.helper?.nonce ?? '', handledAt: '', error: '', kind: 'setup' })
    })
    ui.queued.set(id, { agent: ui.agent, prompt: '', setup: true })
    ui.notice = { tone: 'info', text: t('h.prep.queued') }
    render()
    setTimeout(() => {
      if (hub.requests.find((x) => x.id === id)?.status !== 'pending' || !ui.queued.delete(id)) return
      prepared(t('h.prep.stale'))
    }, STALE_AFTER_MS)
  } catch (e) {
    prepared(message(e))
  }
}

/** One button for everything the first run needs; nothing to show once the project has it. */
function prepareCard(): HTMLElement | null {
  askProject()
  const needs = prepareNeeds()
  if (!needs) return null
  // a server project whose Orca has no helper: an agent (or a person, in a terminal) does it
  const byHand = ui.project?.kind === 'remote' && !helperReady()
  return h(
    'section',
    { class: 'sec prepcard' },
    h(
      'div',
      { class: 'grow' },
      h('strong', null, t(needs === 'git' ? 'h.prep.gitTitle' : 'h.prep.title')),
      h('p', { class: 'muted small' }, t(needs === 'git' ? 'h.prep.gitDesc' : 'h.prep.desc')),
      byHand ? h('p', { class: 'small' }, t('h.run.noHelper')) : null
    ),
    byHand
      ? aiButton(t('h.exp.setup', { agent: AGENT_NAME[ui.agent] }), { kind: 'setupRecording' })
      : button(t(ui.prepBusy ? 'h.prep.busy' : needs === 'git' ? 'h.prep.gitButton' : 'h.prep.button'), () => void prepareProject(), 'btn primary prep-go', { disabled: ui.prepBusy || !editable() })
  )
}

let projectAsked = false

/** Reads the project once when a tab needs it and nothing has (a tab shown without a click). */
function askProject(): void {
  if (ui.project || projectAsked) return
  projectAsked = true
  queueMicrotask(() => void loadProject())
}

async function loadProject(): Promise<void> {
  try {
    ui.project = await orca.plugin.request('project.state')
    ui.projectError = null
  } catch (e) {
    ui.projectError = message(e)
  }
  render()
}

/** A tab's own content on the left and the shared conversation on the right, as in the design tab. */
/** A tab other than design: its skill on top, the tab's content, and the conversation on the right. */
function withChat(...left: Child[]): HTMLElement {
  const stage = ui.stage
  const top = h('div', { class: 'subbar tabskill' }, h('span', { class: 'grow' }), skillBar(stage))
  return h('div', { class: 'stage designstage tabstage' }, h('div', { class: 'designgrid' }, h('div', { class: 'dleft', dataset: { scroll: 'left' } }, top, skillPanel(stage), left), chatPane()))
}

// ------------------------------------------------------------------ experiment: versions
//
// The experiment tab: a board of versions on top (the training base settings first, then v001,
// v002, … and "New version"), and under it what the picked one is. The base settings hold how
// runs start (command, GPU, docker); the first run there makes v001. A version is a draft until
// training starts for it (its data flow and hyperparameters change here, its code through the AI);
// then it is locked, and "New version" copies one (its code too) into the next draft.

/** The pick the board last scrolled to. */
let boardShown = ''
/** The node (or idea) whose details the last render showed. */
let shownSel = ''

type Records = { bundle: Bundle; summaries: VersionSummary[]; table: ReturnType<typeof hparamTableOf> }
let recCache: { text: string; rec: Records | null } = { text: '\0', rec: null }

/** The records the note carries (rnote.py keeps them current), parsed once per change. */
function records(): Records | null {
  if (recCache.text === hub.records) return recCache.rec
  const bundle = hub.records ? parseBundle(hub.records) : null
  const rec = bundle ? { bundle, summaries: summarize(bundle.versions, bundle.runs), table: hparamTableOf(bundle.versions, bundle.runs) } : null
  recCache = { text: hub.records, rec }
  // the panel and status bar list a remote project's versions from what the note reports
  if (rec) orca.plugin.request('bundle.report', { versions: rec.summaries, dir: hub.dir, notes: hub.notes }).catch(() => {})
  return rec
}

/** The overview the sidebar panel shows for a project on another computer: sent when it changes. */
let overviewSent = ''
let overviewTimer: ReturnType<typeof setTimeout> | null = null
function reportOverview(): void {
  if (ui.status !== 'ok' || overviewTimer) return
  overviewTimer = setTimeout(() => {
    overviewTimer = null
    if (ui.status !== 'ok') return
    const overview = hubOverview(hub, records()?.summaries ?? [])
    // the notes list rides along: the panel lists a remote project's notes from it
    const text = JSON.stringify([overview, hub.dir, hub.notes])
    if (text === overviewSent) return
    overviewSent = text
    orca.plugin.request('bundle.report', { overview, dir: hub.dir, notes: hub.notes }).catch(() => { overviewSent = '' })
  }, 1500)
}

function versionList(): VersionRecord[] {
  return records()?.bundle.versions ?? []
}

function versionRec(id: string): VersionRecord | undefined {
  return versionList().find((v) => v.id === id)
}

/** Locked once training started for it (older records: every status but draft). */
function isLocked(v: VersionRecord): boolean {
  return v.locked ?? v.status !== 'draft'
}

function openDraft(): VersionRecord | undefined {
  return [...versionList()].reverse().find((v) => !isLocked(v) && v.status !== 'abandoned')
}

/** The version may still change (a draft). */
function versionOpen(id: string): boolean {
  const v = versionRec(id)
  return !!v && !isLocked(v) && v.status !== 'abandoned'
}

/** A version's data-flow graph: its own, else its parent's, else the design's. */
function versionFlow(id: string): FlowStage[] {
  const seen = new Set<string>()
  let cur: string | null = id
  while (cur && !seen.has(cur)) {
    seen.add(cur)
    const own = hub.versionFlows[cur]
    if (own?.length) return own
    cur = versionRec(cur)?.parent ?? null
  }
  return flowStages(hub, skill().sections)
}

function versionTitle(v: VersionRecord): string {
  return hub.versionNotes[v.id]?.title?.trim() || v.title
}

/** What the board has picked: the base settings, or a version (default: the draft, else the newest). */
function picked(): string {
  const vs = versionList()
  if (ui.vsel === 'base') return 'base'
  if (ui.vsel && vs.some((v) => v.id === ui.vsel)) return ui.vsel
  return openDraft()?.id ?? vs[vs.length - 1]?.id ?? 'base'
}

/** The newest version may run again as it is (same code) while no draft is open. */
function canRerun(id: string): boolean {
  const vs = versionList()
  const draft = openDraft()
  return draft ? draft.id === id : vs[vs.length - 1]?.id === id
}

function runnerSummary(): string {
  const r = hub.runner
  if (!r.docker) return t('h.ver.baseHost')
  if (r.use === 'exec') return t('h.ver.baseExec', { name: r.container || '?' })
  if (r.use === 'file') return t('h.ver.baseFile', { path: r.scriptFile.split('/').pop() || '?' })
  return t('h.ver.baseDocker', { image: r.image || '?' })
}

function headline(s: VersionSummary | undefined): string {
  const m = Object.entries(s?.metrics ?? {}).find(([, v]) => typeof v === 'number')
  return m ? `${m[0]} ${metricText(m[1] as number)}` : ''
}

function pickVersion(id: string): void {
  ui.vsel = id
  ui.sel = null
  ui.selEdge = null
  ui.newVer = null
  vs.node = null
  render()
}

function versionBoard(recording: boolean): HTMLElement {
  const list = versionList()
  const draft = openDraft()
  const cur = picked()
  const sums = new Map((records()?.summaries ?? []).map((s) => [s.id, s]))
  const newBlocked = !list.length ? t('h.ver.newNeedFirst') : draft ? t('h.ver.newDraftOpen', { id: draft.id }) : ''
  const cards: Child[] = [
    button(
      [h('span', { class: 'vc-id' }, '⚙'), h('span', { class: 'vc-title' }, t('h.ver.base')), h('span', { class: 'vc-sub muted' }, runnerSummary())],
      () => pickVersion('base'),
      `vcard base ${cur === 'base' ? 'on' : ''}`
    ),
    ...list.map((v) => {
      const s = sums.get(v.id)
      const open = !isLocked(v) && v.status !== 'abandoned'
      const st = s?.running ? 'running' : v.status
      return button(
        [
          h('span', { class: 'vc-top' }, h('span', { class: 'vc-id mono' }, v.id), h('span', { class: `vc-st st-${open ? 'draft' : st}` }, open ? t('h.ver.editing') : statusLabel(st))),
          h('span', { class: 'vc-title', title: versionTitle(v) }, versionTitle(v)),
          h('span', { class: 'vc-sub muted' }, headline(s) || (v.parent ? t('h.ver.from', { id: v.parent }) : ''))
        ],
        () => pickVersion(v.id),
        `vcard ${open ? 'draft' : ''} ${v.status === 'abandoned' ? 'gone' : ''} ${cur === v.id ? 'on' : ''}`
      )
    }),
    button(t('h.ver.new'), () => { ui.newVer = { from: list[list.length - 1]?.id ?? '' }; render() }, 'vcard new', { disabled: !!newBlocked || !editable() || !recording, title: newBlocked || t('h.ver.newTip') })
  ]
  return h(
    'section',
    { class: 'sec vboard' },
    h('div', { class: 'sechead' }, h('div', null, h('h2', null, t('h.ver.title')), h('p', { class: 'muted small' }, t('h.ver.desc')))),
    h('div', { class: 'vcards', dataset: { scroll: 'vcards' } }, cards),
    ui.newVer ? newVersionForm() : null,
    ui.projectError ? h('p', { class: 'note error' }, ui.projectError) : null
  )
}

function newVersionForm(): HTMLElement {
  const nv = ui.newVer!
  const list = versionList().filter((v) => v.status !== 'abandoned')
  const newest = versionList()[versionList().length - 1]
  const src = versionRec(nv.from) ?? newest
  const older = !!src && !!newest && src.id !== newest.id
  const noCode = older && !src?.snapshot?.commit
  return h(
    'div',
    { class: 'newver' },
    h('label', null, h('span', null, t('h.ver.newAsk')), select('ver:from', src?.id ?? '', [...list].reverse().map((v): [string, string] => [v.id, `${v.id} · ${versionTitle(v)}${v.id === newest?.id ? t('h.ver.latest') : ''}`]), (v) => { nv.from = v; render() }, t('h.ver.newAsk'))),
    h('p', { class: `small ${noCode ? 'note error' : 'muted'}` }, noCode ? t('h.ver.noSnapshot', { id: src!.id }) : older ? t('h.ver.restoreNote', { id: src!.id }) : t('h.ver.copyNote', { id: src?.id ?? '' })),
    h(
      'div',
      { class: 'row' },
      button(ui.verBusy ? t('h.ver.creating') : t('h.ver.create'), () => void versionAction({ from: src?.id ?? '' }), 'btn small primary', { disabled: ui.verBusy || noCode || !src || !editable() }),
      button(t('h.reset.no'), () => { ui.newVer = null; render() }, 'btn small ghost')
    )
  )
}

/** "New version" or discarding the draft: here, or through the server helper. */
async function versionAction(a: { from?: string; discard?: string }): Promise<void> {
  if (ui.verBusy || !editable()) return
  ui.verBusy = true
  ui.notice = null
  render()
  try {
    await session?.flush().catch(() => {})
    const r = await orca.plugin.request('version.draft', { ...a, note: hub.createdAt, dir: hub.dir })
    if (r.ok) {
      ui.newVer = null
      ui.discardAsk = false
      ui.vsel = a.discard ? '' : r.id ?? ''
      ui.notice = { tone: 'info', text: a.discard ? t('h.ver.discarded', { id: a.discard }) : t('h.ver.created', { id: r.id ?? '' }) }
    } else if (r.remote && helperReady()) {
      const id = newId('q')
      update((d) => {
        d.requests.push({ id, agent: 'version', prompt: a.discard ? 'discard' : 'new', status: 'pending', createdAt: new Date().toISOString(), nonce: hub.helper?.nonce ?? '', handledAt: '', error: '', kind: 'version', version: a.discard ? { discard: a.discard } : a.from ? { from: a.from } : {} })
      })
      ui.queued.set(id, { agent: ui.agent, prompt: '', version: true })
      ui.newVer = null
      ui.discardAsk = false
      ui.vsel = ''
      ui.notice = { tone: 'info', text: t('h.ver.queued') }
    } else {
      ui.notice = { tone: 'error', text: t('h.ver.failed', { reason: r.remote ? t('h.run.noHelper') : r.reason ?? '' }) }
    }
  } catch (e) {
    ui.notice = { tone: 'error', text: t('h.ver.failed', { reason: message(e) }) }
  } finally {
    ui.verBusy = false
    render()
  }
}

/** Command, GPU (and a run title) for a run started from here. */
function runFields(withTitle: boolean): HTMLElement {
  const f = jobForm()
  const sync = () => {
    app.querySelectorAll<HTMLButtonElement>('.run-start').forEach((b) => { b.disabled = (!f.command.trim() && !scriptRuns()) || ui.jobStarting || !editable() })
  }
  return h(
    'div',
    { class: 'runform' },
    preparedNotice(),
    h('label', { class: 'wide' }, h('span', null, t(scriptRuns() ? 'h.run.commandOptional' : 'h.run.command')), input('run:command', f.command, 'python train.py --config configs/train.yaml', (v) => { f.command = v; ui.jobFormTouched = true; sync() }, { class: 'mono', spellcheck: 'false' })),
    withTitle ? h('label', null, h('span', null, t('h.run.name')), input('run:title', f.title, t('h.run.namePh'), (v) => { f.title = v; ui.jobFormTouched = true })) : null,
    h('label', null, h('span', null, t(hub.runner.docker ? 'h.run.gpuDocker' : 'h.run.gpu')), input('run:gpu', f.gpu, t('h.run.gpuPh'), (v) => { f.gpu = v; ui.jobFormTouched = true }))
  )
}

function startButton(label: string, version: string, notSetUp: boolean): HTMLButtonElement {
  const f = jobForm()
  return button(ui.jobStarting ? t('h.run.starting') : label, () => void startTraining(version), 'btn primary run-start', {
    id: 'run-start',
    disabled: (!f.command.trim() && !scriptRuns()) || ui.jobStarting || !editable() || notSetUp,
    title: t('h.run.startTip')
  })
}

function baseStage(notSetUp: boolean): HTMLElement[] {
  const first = !versionList().length
  return [
    h(
      'section',
      { class: 'sec train' },
      h('div', { class: 'sechead' }, h('div', null, h('h2', null, t('h.base.title')), h('p', { class: 'muted' }, t(first ? 'h.base.descFirst' : 'h.base.desc')))),
      runFields(first),
      envBlock(),
      notSetUp ? h('p', { class: 'note' }, t('h.run.notSetUp')) : null,
      first
        ? h('div', { class: 'row' }, startButton(t('h.base.firstStart'), '', notSetUp), ...(notSetUp ? [] : [h('span', { class: 'muted small' }, t('h.run.or')), taskButton('train'), ...addedButtons('experiment')]))
        : h('p', { class: 'muted small' }, t('h.base.startInVersion')),
      runManualBox()
    ),
    jobsSection()
  ]
}

const VTABS: [VTab, MessageKey][] = [
  ['overview', 'e.tab.overview'],
  ['arch', 'e.tab.arch'],
  ['flow', 'e.tab.flow'],
  ['hparams', 'e.tab.hparams'],
  ['metrics', 'e.tab.metrics'],
  ['eval', 'h.eval.tab'],
  ['code', 'h.code.tab']
]

/** What changed in a version's graph from its parent's: new and changed nodes, and those gone. */
function flowDiff(id: string): { mark: (n: string) => string; removed: FlowStage[] } | null {
  const parent = versionRec(id)?.parent
  if (!parent) return null
  const before = new Map(versionFlow(parent).map((n) => [n.id, n]))
  const now = versionFlow(id)
  const sig = (n: FlowStage) => JSON.stringify([n.title, n.kind, n.summary, n.points, n.output, [...n.inputs].sort()])
  const status = new Map(now.map((n) => [n.id, !before.has(n.id) ? 'vadd' : sig(before.get(n.id)!) !== sig(n) ? 'vchg' : '']))
  const ids = new Set(now.map((n) => n.id))
  return { mark: (n) => status.get(n) ?? '', removed: [...before.values()].filter((n) => !ids.has(n.id)) }
}

function versionFlowTab(v: VersionRecord, ctx: VCtx): Child[] {
  const graph = versionFlow(v.id)
  if (!hub.versionFlows[v.id] && !graph.some(stageHasContent) && ctx.detail.dataflow.length) return [stepsFlowTab(ctx)]
  const diff = flowDiff(v.id)
  const open = versionOpen(v.id)
  const pending = new Set(pendingOf(v.id))
  const notes: Child[] = []
  if (pending.size) {
    const before = v.parent ? versionFlow(v.parent) : []
    const names = [...pending].map((p) => graph.find((n) => n.id === p)?.title ?? (before.find((n) => n.id === p)?.title ?? p) + t('h.ver.pendingGone'))
    notes.push(h('p', { class: `note ${open ? 'pending' : ''}`, role: 'status' }, t(open ? 'h.ver.pendingDraft' : 'h.ver.pendingLocked', { nodes: names.join(', ') })))
  }
  if (diff || pending.size) notes.push(h('p', { class: 'legend small muted' }, diff ? [h('span', null, h('span', { class: 'sw vadd' }), t('e.legend.add')), h('span', null, h('span', { class: 'sw vchg' }), t('e.legend.chg'))] : null, pending.size ? h('span', null, h('span', { class: 'sw vpend' }), t('h.ver.pendingLegend')) : null, diff?.removed.length ? h('span', null, t('h.ver.flowRemoved', { parent: v.parent ?? '', nodes: diff.removed.map((n) => n.title).join(', ') })) : null))
  return [
    flowSectionWith({
      title: t('h.ver.flowTitle', { id: v.id }),
      help: open ? t('h.ver.flowHelpDraft') : t('h.ver.flowHelpLocked'),
      // the graph is a plan: the code changes when the agent applies it
      actions: open ? [taskButton('apply', 'small')] : [],
      mark: (n) => `${diff?.mark(n) ?? ''} ${pending.has(n) ? 'vpend' : ''}`,
      notes,
      full: false,
      side: detailPanel()
    })
  ]
}

/** Before a draft with pending graph edits starts: apply them first, or start anyway. */
function pendingConfirm(id: string): HTMLElement {
  const graph = versionFlow(id)
  const names = pendingOf(id).map((p) => graph.find((n) => n.id === p)?.title ?? p)
  return h(
    'div',
    { class: 'notice pendingask', role: 'alert' },
    h('p', null, t('h.ver.pendingAsk', { nodes: names.join(', ') })),
    h(
      'div',
      { class: 'row' },
      taskButton('apply', 'small'),
      button(t('h.ver.pendingStart'), () => { ui.pendingOk = id; void startTraining(id) }, 'btn small'),
      button(t('h.reset.no'), () => { ui.pendingAsk = ''; render() }, 'btn small ghost')
    )
  )
}

/** Opens a run's image or video (under .rnote/media/) in an Orca tab, through the worker. */
async function openMedia(path: string): Promise<string | null> {
  try {
    const r = await orca.plugin.request('media.open', { path, dir: hub.dir })
    return r.opened ? null : r.reason ?? ''
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
}

function versionStage(id: string, notSetUp: boolean): Child[] {
  const rec = records()!
  const v = versionRec(id)!
  const detail = detailOf(rec.bundle.versions, rec.bundle.runs, id)!
  vs.selected = id
  const ctx: VCtx = { detail, summaries: rec.summaries, table: rec.table, select: (x) => { if (x) pickVersion(x) }, rerender: render, openMedia }
  const open = versionOpen(id)
  const note = hub.versionNotes[id] ?? {}
  const sum = rec.summaries.find((s) => s.id === id)
  const runs = hub.jobs.filter((j) => j.version === id).reverse()
  const head = h(
    'section',
    { class: `sec vhead vview ${open ? 'draft' : ''}` },
    h(
      'div',
      { class: 'vtitle' },
      h('h2', null, h('span', { class: 'mono' }, v.id), ' · ', versionTitle(v)),
      open ? null : statusChip(v.status, sum?.running),
      h('span', { class: `badge ${open ? 'ai' : ''}` }, open ? t('h.ver.draftBadge') : t('h.ver.locked'))
    ),
    h('p', { class: 'muted small' }, [v.parent ? t('h.ver.from', { id: v.parent }) : t('h.ver.first'), authorName(v.author), fmtDate(v.createdAt)].filter(Boolean).join(' · ')),
    open
      ? [
          h('p', { class: 'muted small' }, t('h.ver.draftNote')),
          h(
            'div',
            { class: 'runform' },
            h('label', { class: 'wide' }, h('span', null, t('h.ver.titleLabel')), input(`ver:title:${id}`, note.title ?? (v.title || ''), '', (x) => update((d) => { d.versionNotes[id] = { ...d.versionNotes[id], title: x } }))),
            h('label', { class: 'wide' }, h('span', null, t('h.ver.ideaLabel')), textarea(`ver:idea:${id}`, note.idea ?? v.idea ?? '', t('h.ver.ideaPh'), (x) => update((d) => { d.versionNotes[id] = { ...d.versionNotes[id], idea: x } }), 2))
          ),
          v.restored?.backup ? h('p', { class: 'muted small' }, t('h.ver.restored', { from: v.parent ?? '', ref: v.restored.backup })) : null,
          logCheckBox(id),
          h('div', { class: 'runbar' }, runFields(false)),
          h(
            'div',
            { class: 'row' },
            startButton(t('h.ver.start', { id }), id, notSetUp),
            h('span', { class: 'muted small' }, t('h.run.or')),
            taskButton('apply'),
            taskButton('train'),
            h('span', { class: 'spacer' }),
            ui.discardAsk
              ? h('span', { class: 'confirm', role: 'alert' }, h('span', null, t('h.ver.discardAsk', { id })), button(t('h.ver.discardYes'), () => void versionAction({ discard: id }), 'btn small danger', { disabled: ui.verBusy }), button(t('h.reset.no'), () => { ui.discardAsk = false; render() }, 'btn small ghost'))
              : button(t('h.ver.discard'), () => { ui.discardAsk = true; render() }, 'btn small ghost reset', { disabled: !editable() || ui.verBusy })
          ),
          ui.pendingAsk === id && pendingOf(id).length ? pendingConfirm(id) : null,
          h('p', { class: 'muted small' }, t('h.ver.startNote')),
          runManualBox()
        ]
      : [
          h('p', { class: 'muted small' }, v.status === 'abandoned' ? t('h.ver.abandonedNote') : t('h.ver.lockedNote')),
          canRerun(id) && v.status !== 'abandoned'
            ? [h('div', { class: 'runbar' }, runFields(false)), h('div', { class: 'row' }, startButton(t('h.ver.rerun', { id }), id, notSetUp), h('span', { class: 'muted small' }, t('h.ver.rerunNote'))), runManualBox()]
            : null
        ]
  )
  const tabs = h('nav', { class: 'vtabs', role: 'tablist' }, VTABS.map(([k, label]) => button(t(label), () => { ui.vtab = k; render() }, ui.vtab === k ? 'on' : '', { role: 'tab', 'aria-selected': ui.vtab === k ? 'true' : 'false' })))
  let body: Child[]
  if (ui.vtab === 'arch') {
    const parent = !detail.architecture && v.parent ? detailOf(rec.bundle.versions, rec.bundle.runs, v.parent) : null
    body = parent?.architecture
      ? [h('p', { class: 'note' }, t(open ? 'h.ver.archFromParentDraft' : 'h.ver.archFromParent', { parent: v.parent ?? '' })), architectureTab({ ...ctx, detail: parent })]
      : [architectureTab(ctx)]
    if (open) body.push(h('div', { class: 'row', style: 'margin-top: 10px' }, button(t('h.ver.archAsk'), () => { ui.chatDraft = t('h.ver.archAskMsg', { id }); render(); app.querySelector<HTMLTextAreaElement>('[data-focus="chat:draft"]')?.focus() }, 'btn small')))
  } else if (ui.vtab === 'flow') body = versionFlowTab(v, ctx)
  else if (ui.vtab === 'hparams') body = open ? [hparamsBlock(id), h('h3', { class: 'subhead' }, t('h.ver.hpAcross')), hparamsAcrossTab(ctx)] : [hparamsAcrossTab(ctx)]
  else if (ui.vtab === 'metrics') body = [metricsTab(ctx)]
  else if (ui.vtab === 'eval') {
    body = evalTab({
      version: v,
      versions: rec.bundle.versions,
      evals: rec.bundle.evals ?? [],
      chosen: hub.evalMetrics,
      editable: editable(),
      setChosen: (m) => update((d) => { d.evalMetrics = m }, true),
      rerender: render,
      openMedia,
      copy: copyText,
      ask: (text) => { ui.chatDraft = text; render(); app.querySelector<HTMLTextAreaElement>('[data-focus="chat:draft"]')?.focus() },
      runLabel: (run) => run.slice(-6)
    })
  }
  else if (ui.vtab === 'code') body = codeTab(v, open)
  else body = [overviewTab(ctx, [h('h2', null, t('h.hyp.title')), hypothesesBlock(id, false), h('h2', null, t('h.ver.runs')), runs.length ? h('ul', { class: 'jobs' }, runs.map(jobRow)) : h('p', { class: 'muted small' }, t('h.ver.noRuns')), outputsBlock(v.id)])]
  return [head, h('section', { class: 'sec vbody' }, tabs, h('div', { class: 'vview' }, body))]
}
// ------------------------------------------------------------------ a version's code and big results

/** The code read in this session, so going back to a version shows it at once. */
const codeSeen = new Map<string, CodeView>()
const codeKey = (version: string, base: string) => `${version}|${base}`

/** Does a version keep a copy of its code? (An open draft's is the project's files as they are.) */
const hasCode = (v: VersionRecord | undefined): boolean => !!v && (!!v.snapshot?.commit || versionOpen(v.id))

function codeRead(ask: CodeAsk, reason: string | null): void {
  ui.codeBusy = ''
  if (reason !== null) ui.notice = { tone: 'error', text: t('h.code.failed', { reason }) }
  else ui.notice = ask.export ? { tone: 'info', text: t('h.code.exported', { id: ask.version, path: `${hub.dir ? `${hub.dir}/` : ''}.rnote/code/${ask.version}/` }) } : null
}

/** Reads a version's code, or copies it out: here, or through the server helper. */
async function requestCode(raw: CodeAsk): Promise<void> {
  const ask = cleanCodeAsk(raw)
  if (!ask || ui.codeBusy || !editable()) return
  ui.codeBusy = ask.export ? 'export' : 'read'
  ui.notice = null
  render()
  try {
    await session?.flush().catch(() => {})
    const r = await orca.plugin.request('code.read', { ask, note: hub.createdAt, dir: hub.dir })
    if (r.ok || !r.remote) codeRead(ask, r.ok ? null : r.reason ?? '')
    else if (!helperReady()) codeRead(ask, t('h.run.noHelper'))
    else {
      const id = newId('q')
      update((d) => {
        d.requests.push({ id, agent: 'code', prompt: ask.version, status: 'pending', createdAt: new Date().toISOString(), nonce: hub.helper?.nonce ?? '', handledAt: '', error: '', kind: 'code', code: ask })
      })
      ui.queued.set(id, { agent: ui.agent, prompt: '', code: ask })
      ui.notice = { tone: 'info', text: t('h.code.queued') }
      setTimeout(() => {
        if (hub.requests.find((x) => x.id === id)?.status !== 'pending' || !ui.queued.delete(id)) return
        codeRead(ask, t('h.run.stale'))
        render()
      }, STALE_AFTER_MS)
    }
  } catch (e) {
    codeRead(ask, message(e))
  }
  render()
}

function codeTab(v: VersionRecord, open: boolean): Child[] {
  if (hub.codeView) codeSeen.set(codeKey(hub.codeView.version, hub.codeView.base), hub.codeView)
  if (!hasCode(v)) return [h('p', { class: 'muted' }, t('h.code.none', { id: v.id }))]
  const others = versionList().filter((x) => x.id !== v.id && hasCode(x) && !versionOpen(x.id))
  const fallback = others.some((x) => x.id === v.parent) ? v.parent! : ''
  const chosen = ui.codeBase[v.id]
  const base = chosen === undefined || (chosen && !others.some((x) => x.id === chosen)) ? fallback : chosen
  const view = codeSeen.get(codeKey(v.id, base))
  const read = button(t(ui.codeBusy === 'read' ? 'h.code.reading' : view ? 'h.code.again' : 'h.code.read'), () => void requestCode({ version: v.id, base }), `btn small ${view ? '' : 'primary'}`, { disabled: !!ui.codeBusy || !editable() })
  return [
    h(
      'div',
      { class: 'codebar' },
      others.length
        ? h('label', null, t('h.code.against'), select(`code:base:${v.id}`, base, [['', t('h.code.noBase')], ...[...others].reverse().map((x): [string, string] => [x.id, `${x.id} · ${versionTitle(x)}`])], (x) => { ui.codeBase[v.id] = x; render() }, t('h.code.against')))
        : null,
      // a kept copy never changes; a draft's files do
      !view || view.draft ? read : null,
      h('span', { class: 'grow' }),
      button(t(ui.codeBusy === 'export' ? 'h.code.exporting' : 'h.code.export'), () => void requestCode({ version: v.id, export: true }), 'btn small', { disabled: !!ui.codeBusy || !editable(), title: t('h.code.exportTip', { id: v.id }) })
    ),
    h('p', { class: 'muted small' }, open ? (view ? t('h.code.draftAt', { at: fmtDate(view.at) }) : t('h.code.draftNote')) : t('h.code.keptNote', { id: v.id })),
    view ? codeView(view, ui.codePick, (p) => { Object.assign(ui.codePick, p); render() }) : h('p', { class: 'muted empty' }, t('h.code.ask'))
  ]
}

/** Checkpoints and other files the version's runs left in their own folders (run.out_dir). */
function outputsBlock(id: string): Child[] {
  const runs = (records()?.bundle.runs ?? []).filter((r) => r.version === id && typeof r.out === 'string' && r.out)
  return [
    h('h2', null, t('h.out.title')),
    runs.length
      ? h('ul', { class: 'outs' }, runs.map((r) => h(
          'li',
          null,
          h('span', { class: 'mono' }, `${hub.dir ? `${hub.dir}/` : ''}${r.out}/`),
          typeof r.outCount === 'number' ? h('span', { class: 'muted' }, ` · ${t('h.out.count', { count: r.outCount, size: fmtBytes(Number(r.outBytes) || 0) })}`) : null,
          Array.isArray(r.outFiles) && r.outFiles.length ? h('div', { class: 'ofiles' }, r.outFiles.slice(0, 8).map((f) => `${String(f.name)} (${fmtBytes(Number(f.size) || 0)})`).join(' · ')) : null
        )))
      : h('p', { class: 'muted small' }, t('h.out.none'))
  ]
}

function experimentStage(): HTMLElement {
  const card = prepareCard()
  const notSetUp = prepareNeeds() === 'tools'
  const cur = picked()
  return withChat(card, versionBoard(!notSetUp), ...(cur === 'base' || !records() ? baseStage(notSetUp) : versionStage(cur, notSetUp)))
}

// ------------------------------------------------------------------ starting a run

/** The command a run ran (a run script file may have run without one). */
function jobCommand(j: Job): string {
  if (j.runCommand !== undefined) return j.runCommand
  if (j.script && j.command === `bash ${j.script}`) return ''
  return j.command
}

/** Where a run ran; runs recorded before this was kept are worked out from what they show. */
function jobUse(j: Job): JobUse {
  return j.use ?? (j.script ? 'file' : j.image === '(script)' ? 'text' : j.image ? 'default' : 'host')
}

/** The form, filled from the newest run (its command and GPUs), and again from a newer run (one an
 *  agent started) as long as the person hasn't typed in it. The newest run's environment is already
 *  the note's: rnote.py keeps an environment said outright as the note's run settings. */
function jobForm(): NonNullable<typeof ui.jobForm> {
  const last = hub.jobs[hub.jobs.length - 1]
  // a run an agent prepared (rnote.py prepare) waits here for the person to check and start it;
  // a newly prepared one replaces what was typed, since the person asked for it
  const next = hub.nextRun
  if (next) {
    const from = `next:${next.at}`
    if (!ui.jobForm || from !== ui.jobFormFrom) {
      ui.jobForm = { command: next.command, title: next.title, version: '', gpu: next.gpu }
      ui.jobFormFrom = from
      ui.jobFormTouched = false
    }
    return ui.jobForm
  }
  if (!ui.jobForm || (!ui.jobFormTouched && last && last.id !== ui.jobFormFrom)) {
    ui.jobForm = { command: last ? jobCommand(last) : '', title: '', version: '', gpu: last?.gpu ?? '' }
    ui.jobFormFrom = last?.id ?? ''
  }
  return ui.jobForm
}

/** "Claude prepared this run": shown over the start form while it holds a prepared run. */
function preparedNotice(): HTMLElement | null {
  const next = hub.nextRun
  if (!next || ui.jobFormFrom !== `next:${next.at}`) return null
  return h(
    'div',
    { class: 'notice info prepared', role: 'status' },
    h('div', { class: 'fhead' },
      h('strong', null, t('h.run.prepared', { who: next.by || 'AI', version: next.version || '' })),
      button(t('h.run.preparedClear'), () => {
        update((d) => { d.nextRun = null })
        ui.jobForm = null
        ui.jobFormFrom = ''
        render()
      }, 'btn small ghost')),
    h('p', { class: 'small' }, t('h.run.preparedDesc'))
  )
}

/** Puts a run's settings into the form and the note's run settings. */
function loadJob(j: Job): void {
  ui.jobForm = { command: jobCommand(j), title: j.title ?? '', version: j.version ?? '', gpu: j.gpu ?? '' }
  ui.jobFormFrom = j.id
  ui.jobFormTouched = true
  const use = jobUse(j)
  update((d) => {
    d.runner.docker = use !== 'host'
    if (use === 'host') return
    d.runner.use = use
    if (use === 'exec') {
      d.runner.container = j.container ?? d.runner.container
      if (j.workdir) d.runner.workdir = j.workdir
      return
    }
    d.runner.image = j.image && j.image !== '(script)' ? j.image : ''
    if (use === 'file' && j.script) d.runner.scriptFile = j.script
  })
}

/** What to type in the project's terminal when the note can't start the run itself. */
function manualRun(command: string, job: JobStart): string {
  const q = (v: string) => `"${v.replace(/(["\\$`])/g, '\\$1')}"`
  return [
    'python3 .rnote/rnote.py run',
    job.title ? ` --title ${q(job.title)}` : '',
    job.version ? ` --version ${job.version}` : '',
    job.gpu ? ` --gpu ${job.gpu}` : '',
    job.docker?.container ? ` --docker-exec ${job.docker.container}${job.docker.workdir ? ` --docker-workdir ${q(job.docker.workdir)}` : ''}${job.docker.asUser === false ? ' --container-user' : ''}` : '',
    job.docker?.image ? ` --docker-image ${job.docker.image}` : '',
    job.docker?.scriptFile ? ` --docker-script ${q(job.docker.scriptFile)}` : job.docker?.script.trim() ? ' --docker-script <script.sh>' : '',
    job.docker ? '' : ' --host',
    command ? ` -- ${q(command)}` : ''
  ].join('')
}

function queueJob(command: string, job: JobStart): void {
  const id = newId('q')
  update((d) => {
    d.requests.push({ id, agent: 'job', prompt: command, status: 'pending', createdAt: new Date().toISOString(), nonce: hub.helper?.nonce ?? '', handledAt: '', error: '', kind: 'job', job })
  })
  ui.queued.set(id, { agent: ui.agent, prompt: manualRun(command, job), job: true })
  ui.notice = { tone: 'info', text: t('h.run.queued') }
  setTimeout(() => {
    const r = hub.requests.find((x) => x.id === id)
    if (!r || r.status !== 'pending' || !ui.queued.has(id)) return
    ui.queued.delete(id)
    ui.runManual = { reason: t('h.run.stale'), command: manualRun(command, job) }
    render()
  }, STALE_AFTER_MS)
}

async function startTraining(version = ''): Promise<void> {
  // graph edits the code doesn't have yet: training would run without them
  if (version && versionOpen(version) && pendingOf(version).length && ui.pendingOk !== version) {
    ui.pendingAsk = version
    render()
    return
  }
  ui.pendingAsk = ''
  ui.pendingOk = ''
  const f = jobForm()
  f.version = version
  const command = f.command.trim()
  if ((!command && !scriptRuns()) || ui.jobStarting || !editable()) return
  const r0 = hub.runner
  const problem = runnerProblem(r0)
  const job = problem ? null : cleanJobStart({ ...f, docker: runnerStart(r0) ?? undefined })
  if (!job) {
    ui.notice = { tone: 'error', text: t(problem === 'image' ? 'h.run.badImage' : problem === 'missing' ? 'h.run.needImage' : problem === 'file' ? 'h.run.needFile' : problem === 'container' ? 'h.run.needContainer' : problem === 'workdir' ? 'h.run.badWorkdir' : 'h.run.badArgs') }
    render()
    return
  }
  ui.jobStarting = true
  ui.runManual = null
  ui.notice = null
  render()
  // values typed into the hyperparameters go to the file first, so the run reads them
  if (ui.hpEdits.size && !(await saveHparams())) {
    ui.jobStarting = false
    render()
    return
  }
  try {
    await session?.flush().catch(() => {})
    const r = await orca.plugin.request('job.start', { command, ...job, note: hub.createdAt, dir: hub.dir })
    if (r.ok) {
      ui.notice = { tone: 'info', text: t('h.run.started', { id: r.id ?? '' }) }
      f.title = ''
      ui.jobFormTouched = false
      if (hub.nextRun) update((d) => { d.nextRun = null })
    } else if (r.remote && helperReady()) {
      queueJob(command, job)
      f.title = ''
      ui.jobFormTouched = false
      if (hub.nextRun) update((d) => { d.nextRun = null })
    } else if (r.failed) {
      ui.runManual = { reason: r.reason ?? '', command: '', failed: true }
    } else {
      ui.runManual = { reason: r.remote ? t('h.run.noHelper') : (r.reason ?? t('h.run.failed')), command: manualRun(command, job) }
    }
  } catch (e) {
    ui.runManual = { reason: message(e), command: manualRun(command, job) }
  } finally {
    ui.jobStarting = false
    render()
  }
}

function runManualBox(): HTMLElement | null {
  const m = ui.runManual
  if (!m) return null
  return h(
    'div',
    { class: 'notice fallback', role: 'status' },
    h('div', { class: 'fhead' }, h('strong', null, t(m.failed ? 'h.run.failedTitle' : 'h.run.manualTitle')), button(t('h.ask.dismiss'), () => { ui.runManual = null; render() }, 'btn small ghost')),
    m.reason ? h('pre', { class: 'jobtail' }, m.reason) : null,
    m.command ? h('p', { class: 'small' }, t('h.run.manualDesc')) : null,
    m.command ? h('pre', { class: 'jobtail' }, m.command) : null,
    m.command
      ? button(m.copied ? t('h.ask.copied') : t('h.ask.copy'), () => {
          void copyText(m.command).then((ok) => {
            m.copied = ok
            render()
          })
        }, 'btn primary small')
      : null
  )
}

/** A run script file on the server can start a run with no command of its own. */
const scriptRuns = () => hub.runner.docker && hub.runner.use === 'file' && !!hub.runner.scriptFile.trim()

/** Asks for the docker images where the project is (or takes the server helper's list). */
async function loadImages(): Promise<void> {
  ui.images = { list: ui.images?.list ?? [], from: ui.images?.from ?? 'here', loading: true }
  render()
  try {
    const r = await orca.plugin.request('docker.images')
    ui.images = r.remote ? { list: hub.helper?.dockerImages ?? [], from: 'helper' } : { list: r.images, from: 'here', ...(r.error ? { error: r.error } : {}) }
  } catch (e) {
    ui.images = { list: [], from: 'here', error: message(e) }
  }
  render()
}

function imagePicker(): HTMLElement {
  if (!ui.images) void loadImages()
  const im = ui.images
  // a PC shows what the server helper last stamped (it changes as the helper sees new images)
  const list = im?.from === 'helper' ? (hub.helper?.dockerImages ?? []) : (im?.list ?? [])
  const options: [string, string][] = [['', list.length ? t('h.run.imagesPick', { count: list.length }) : t(im?.loading ? 'h.run.imagesLoading' : 'h.run.imagesNone')], ...list.map((x): [string, string] => [x.ref, [x.ref, x.size, x.age].filter(Boolean).join(' · ')])]
  const pick = select('run:imagepick', list.some((x) => x.ref === hub.runner.image) ? hub.runner.image : '', options, (v) => { if (v) update((d) => { d.runner.image = v }, true) }, t('h.run.imagesPick', { count: list.length }))
  pick.disabled = !editable() || !list.length
  return h(
    'div',
    { class: 'imagepick' },
    pick,
    button(t('h.run.imagesRefresh'), () => void loadImages(), 'btn small ghost', { disabled: !!im?.loading, title: t(im?.from === 'helper' ? 'h.run.imagesHelperTip' : 'h.run.imagesRefreshTip') }),
    im?.error ? h('span', { class: 'muted small' }, t('h.run.imagesError', { error: im.error })) : im?.from === 'helper' && !list.length ? h('span', { class: 'muted small' }, t('h.run.imagesHelperNone')) : null
  )
}

/** Asks for the containers where the project is (or takes the server helper's list). */
async function loadContainers(): Promise<void> {
  ui.containers = { list: ui.containers?.list ?? [], from: ui.containers?.from ?? 'here', loading: true }
  render()
  try {
    const r = await orca.plugin.request('docker.containers', { dir: hub.dir })
    ui.containers = r.remote ? { list: [], from: 'helper' } : { list: r.containers, from: 'here', ...(r.error ? { error: r.error } : {}) }
  } catch (e) {
    ui.containers = { list: [], from: 'here', error: message(e) }
  }
  render()
}

function containerList(): DockerContainer[] {
  return ui.containers?.from === 'helper' ? (hub.helper?.dockerContainers ?? []) : (ui.containers?.list ?? [])
}

/** "Existing container": which one, where the project is in it, and as whom it runs. */
function execBlock(): HTMLElement {
  if (!ui.containers) void loadContainers()
  const c = ui.containers
  const r = hub.runner
  const list = containerList()
  // ones that can see the project first
  const sorted = [...list].sort((a, b) => Number(b.sees) - Number(a.sees) || Number(b.running) - Number(a.running))
  const label = (x: DockerContainer) => [x.name, x.image, t(x.running ? 'h.run.containerRunning' : 'h.run.containerStopped'), t(x.sees ? 'h.run.containerSees' : 'h.run.containerBlind')].join(' · ')
  const options: [string, string][] = [['', list.length ? t('h.run.containersPick', { count: list.length }) : t(c?.loading ? 'h.run.imagesLoading' : 'h.run.containersNone')], ...sorted.map((x): [string, string] => [x.name, label(x)])]
  const pick = select('run:containerpick', list.some((x) => x.name === r.container) ? r.container : '', options, (v) => { if (v) update((d) => { d.runner.container = v }, true) }, t('h.run.containersPick', { count: list.length }))
  pick.disabled = !editable() || !list.length
  const chosen = list.find((x) => x.name === r.container)
  const box = h('input', { type: 'checkbox', disabled: !editable(), onchange: (e: Event) => update((d) => { d.runner.asUser = (e.target as HTMLInputElement).checked }, true) })
  box.checked = r.asUser
  return h(
    'div',
    { class: 'runform docker' },
    h('label', { class: 'wide' }, h('span', null, t('h.run.container')), input('run:container', r.container, 'my_container', (v) => update((d) => { d.runner.container = v.trim() }), { class: 'mono', spellcheck: 'false' })),
    h(
      'div',
      { class: 'wide imagepick' },
      pick,
      button(t('h.run.imagesRefresh'), () => void loadContainers(), 'btn small ghost', { disabled: !!c?.loading, title: t(c?.from === 'helper' ? 'h.run.imagesHelperTip' : 'h.run.imagesRefreshTip') }),
      c?.error ? h('span', { class: 'muted small' }, t('h.run.imagesError', { error: c.error })) : c?.from === 'helper' && !list.length ? h('span', { class: 'muted small' }, t('h.run.containersHelperNone')) : null
    ),
    chosen && !chosen.sees && !r.workdir.trim() ? h('p', { class: 'note wide' }, t('h.run.execBlind')) : null,
    h('label', { class: 'wide' }, h('span', null, t('h.run.workdir')), input('run:workdir', r.workdir, t('h.run.workdirPh'), (v) => update((d) => { d.runner.workdir = v.trim() }), { class: 'mono', spellcheck: 'false' })),
    h('label', { class: 'check wide' }, box, h('span', null, t('h.run.asUser'))),
    h('p', { class: 'muted small wide' }, t('h.run.execHelp'))
  )
}

/** Where runs happen, kept in the note (rnote.py reads it too, so an agent's runs go there as well). */
function envBlock(): HTMLElement {
  const r = hub.runner
  const setDocker = (on: boolean) => update((d) => { d.runner.docker = on }, true)
  const setUse = (use: ScriptUse) =>
    update((d) => {
      d.runner.use = use
      if (use === 'text' && !d.runner.script.trim()) d.runner.script = dockerScriptTemplate(getLang())
    }, true)
  const problem = runnerProblem(r)
  let script: HTMLElement | null = null
  if (r.docker && r.use === 'text') {
    const ta = textarea('run:script', r.script, '', (v) => update((d) => { d.runner.script = v }), 10)
    ta.classList.add('mono', 'script')
    ta.spellcheck = false
    script = h(
      'div',
      { class: 'scriptbox' },
      ta,
      h('div', { class: 'row' }, h('span', { class: 'muted small' }, t('h.run.scriptHelp')), h('span', { class: 'spacer' }), button(t('h.run.scriptReset'), () => update((d) => { d.runner.script = dockerScriptTemplate(getLang()) }, true), 'btn small ghost', { disabled: !editable() }))
    )
  } else if (r.docker && r.use === 'exec') {
    script = execBlock()
  } else if (r.docker && r.use === 'file') {
    script = h(
      'div',
      { class: 'runform docker' },
      h('label', { class: 'wide' }, h('span', null, t('h.run.scriptFile')), input('run:scriptfile', r.scriptFile, t('h.run.scriptFilePh'), (v) => { update((d) => { d.runner.scriptFile = v }); const b = app.querySelector<HTMLButtonElement>('#run-start'); if (b && v.trim()) b.disabled = ui.jobStarting || !editable() }, { class: 'mono', spellcheck: 'false' })),
      h('p', { class: 'muted small wide' }, t('h.run.scriptFileHelp'))
    )
  } else if (r.docker) {
    script = h('details', { class: 'scriptview' }, h('summary', { class: 'muted small' }, t('h.run.scriptShow')), h('pre', { class: 'jobtail' }, DOCKER_SCRIPT))
  }
  const uses: [ScriptUse, MessageKey][] = [['default', 'h.run.useDefault'], ['text', 'h.run.useText'], ['file', 'h.run.useFile'], ['exec', 'h.run.useExec']]
  return h(
    'div',
    { class: 'runenv' },
    h(
      'div',
      { class: 'row' },
      h('span', { class: 'envlabel' }, t('h.run.env')),
      h(
        'div',
        { class: 'seg2', role: 'radiogroup', 'aria-label': t('h.run.env') },
        button(t('h.run.envHost'), () => setDocker(false), r.docker ? '' : 'on', { role: 'radio', 'aria-checked': r.docker ? 'false' : 'true', disabled: !editable() }),
        button(t('h.run.envDocker'), () => setDocker(true), r.docker ? 'on' : '', { role: 'radio', 'aria-checked': r.docker ? 'true' : 'false', disabled: !editable() })
      ),
      h('span', { class: 'muted small' }, t(r.docker ? (r.use === 'exec' ? 'h.run.envExecDesc' : 'h.run.envDockerDesc') : 'h.run.envHostDesc'))
    ),
    r.docker
      ? h(
          'div',
          { class: 'runform docker' },
          r.use === 'exec'
            ? null
            : h(
                'label',
                { class: 'wide' },
                h('span', null, t(r.use === 'file' ? 'h.run.imageOptional' : 'h.run.image')),
                input('run:image', r.image, 'pytorch/pytorch:2.4.0-cuda12.1-cudnn9-runtime', (v) => update((d) => { d.runner.image = v.trim() }), { class: 'mono', spellcheck: 'false' })
              ),
          r.use === 'exec' ? null : h('div', { class: 'wide' }, imagePicker()),
          h(
            'div',
            { class: 'row wide' },
            h('span', { class: 'envlabel' }, t('h.run.scriptUse')),
            h(
              'div',
              { class: 'seg2', role: 'radiogroup', 'aria-label': t('h.run.scriptUse') },
              uses.map(([u, key]) => button(t(key), () => setUse(u), r.use === u ? 'on' : '', { role: 'radio', 'aria-checked': r.use === u ? 'true' : 'false', disabled: !editable() }))
            )
          )
        )
      : null,
    script,
    r.docker && problem ? h('p', { class: 'note error' }, t(problem === 'image' ? 'h.run.badImage' : problem === 'file' ? 'h.run.needFile' : problem === 'container' ? 'h.run.needContainer' : problem === 'workdir' ? 'h.run.badWorkdir' : 'h.run.needImage')) : null
  )
}

// ------------------------------------------------------------------ hyperparameters

/** The config as read here, or as the server helper stamped it. */
function hpNow(): HpFile | null {
  if (ui.hpFrom === 'helper') return hub.helper?.hparams ?? null
  return ui.hp
}

let hpParsed: { key: string; entries: HpEntry[]; error?: string } = { key: '', entries: [] }
function hpEntries(f: HpFile): { entries: HpEntry[]; error?: string } {
  const key = `${f.file}\n${f.text}`
  if (hpParsed.key !== key) hpParsed = { key, ...parseHparams(f.text, hpFormat(f.file) ?? 'yaml') }
  return hpParsed
}

/** Asks for the config where the project is (or learns the server helper has it). */
async function loadHparams(): Promise<void> {
  ui.hpLoading = true
  render()
  try {
    const r = await orca.plugin.request('hparams.read', { file: hub.runner.config, note: hub.createdAt, dir: hub.dir })
    ui.hpFrom = r.remote ? 'helper' : 'here'
    ui.hp = r.ok ? r.hparams ?? null : null
    ui.hpError = r.ok || r.remote ? '' : r.reason ?? ''
  } catch (e) {
    ui.hpFrom = 'here'
    ui.hpError = message(e)
  }
  ui.hpLoading = false
  render()
}

function queueHparams(f: HpFile, edits: Record<string, string>): void {
  const id = newId('q')
  update((d) => {
    d.requests.push({ id, agent: 'hparams', prompt: f.file, status: 'pending', createdAt: new Date().toISOString(), nonce: hub.helper?.nonce ?? '', handledAt: '', error: '', kind: 'hparams', hparams: { file: f.file, mtime: f.mtime, edits } })
    if (f.auto) d.runner.config = f.file
  })
  ui.queued.set(id, { agent: ui.agent, prompt: '', hparams: true })
}

/** Writes the typed values into the config (here, or through the server helper); false if it couldn't. */
async function saveHparams(): Promise<boolean> {
  const f = hpNow()
  if (!f || !ui.hpEdits.size) return true
  const edits = Object.fromEntries(ui.hpEdits)
  if (ui.hpFrom === 'helper') {
    if (!helperReady()) {
      ui.notice = { tone: 'error', text: t('h.hp.saveFailed', { reason: t('h.run.noHelper') }) }
      render()
      return false
    }
    queueHparams(f, edits)
    ui.hpEdits.clear()
    ui.notice = { tone: 'info', text: t('h.hp.queued') }
    render()
    return true
  }
  ui.hpSaving = true
  render()
  try {
    await session?.flush().catch(() => {})
    const r = await orca.plugin.request('hparams.write', { file: f.file, edits, mtime: f.mtime, note: hub.createdAt, dir: hub.dir })
    if (r.ok && r.hparams) {
      ui.hp = r.hparams
      ui.hpEdits.clear()
      if (f.auto) update((d) => { d.runner.config = f.file })
      ui.notice = { tone: 'info', text: t('h.hp.saved') }
      return true
    }
    if (r.changed) {
      ui.hpSaving = false
      await loadHparams()
      ui.notice = { tone: 'error', text: t('h.hp.conflict') }
      return false
    }
    ui.notice = { tone: 'error', text: t('h.hp.saveFailed', { reason: r.remote ? t('h.run.noHelper') : r.reason ?? '' }) }
    return false
  } catch (e) {
    ui.notice = { tone: 'error', text: t('h.hp.saveFailed', { reason: message(e) }) }
    return false
  } finally {
    ui.hpSaving = false
    render()
  }
}

function useHpPath(): void {
  const raw = (ui.hpPath ?? '').trim()
  const clean = raw ? cleanHpPath(raw) : ''
  if (raw && !clean) {
    ui.notice = { tone: 'error', text: t('w.hp.bad-path', { file: raw }) }
    render()
    return
  }
  ui.hpPath = null
  ui.hpEdits.clear()
  update((d) => { d.runner.config = clean })
  void loadHparams()
}

/** The save bar follows typing without a re-render (which would cost the field its caret). */
function hpBarUpdate(): void {
  const save = app.querySelector<HTMLButtonElement>('#hp-save')
  if (save) save.disabled = !ui.hpEdits.size || ui.hpSaving || !editable()
  const revert = app.querySelector<HTMLButtonElement>('#hp-revert')
  if (revert) revert.disabled = !ui.hpEdits.size
  const count = app.querySelector<HTMLElement>('#hp-count')
  if (count) count.textContent = ui.hpEdits.size ? t('h.hp.changed', { count: ui.hpEdits.size }) : ''
}

/** The newest runs that started with this config, oldest first, with the values they used. */
const HP_PAST_COLUMNS = 3
const hpPastCache = new Map<string, Map<string, string>>()
function hpPast(file: string): { job: Job; values: Map<string, string> }[] {
  const fmt = hpFormat(file)
  if (!fmt) return []
  return hub.jobs
    .filter((j) => j.config === file && j.configText)
    .sort((a, b) => (a.id < b.id ? 1 : -1))
    .slice(0, HP_PAST_COLUMNS)
    .reverse()
    .map((job) => {
      const key = `${job.id}\n${job.configText}`
      let values = hpPastCache.get(key)
      if (!values) {
        values = new Map(parseHparams(job.configText ?? '', fmt).entries.map((e) => [e.key, e.value]))
        hpPastCache.set(key, values)
      }
      return { job, values }
    })
}

/** Values compare as written, give or take spaces and quotes. */
function hpSame(a: string | undefined, b: string | undefined): boolean {
  const norm = (v: string) => v.trim().replace(/^(['"])(.*)\1$/, '$2')
  return a !== undefined && b !== undefined && norm(a) === norm(b)
}

function hpRow(e: HpEntry, past: { job: Job; values: Map<string, string> }[]): HTMLElement {
  const typed = ui.hpEdits.get(e.key)
  const last = past.length ? past[past.length - 1].values.get(e.key) : undefined
  const next = h('td', { class: 'next' })
  const row = h('tr', { class: typed !== undefined ? 'changed' : '' })
  const mark = (v: string) => next.classList.toggle('diff', past.length > 0 && !hpSame(v, last))
  mark(typed ?? e.value)
  next.append(
    e.editable
      ? input(`hp:${e.key}`, typed ?? e.value, e.kind === 'null' ? 'null' : '', (v) => {
          if (v.trim() === e.value.trim()) ui.hpEdits.delete(e.key)
          else ui.hpEdits.set(e.key, v)
          row.classList.toggle('changed', ui.hpEdits.has(e.key))
          mark(v)
          hpBarUpdate()
        }, { class: `mono hpval ${e.kind}`, spellcheck: 'false', 'aria-label': e.key })
      : h('span', { class: 'mono muted hpval ro', title: t('h.hp.readonly') }, e.value || '…')
  )
  row.append(
    h('th', { scope: 'row', class: 'hpkey', title: e.comment ? `${e.key} — ${e.comment}` : e.key }, h('span', { class: 'mono' }, e.key), e.comment ? h('span', { class: 'muted hpnote' }, e.comment) : null),
    ...past.map((p, i) => {
      const v = p.values.get(e.key)
      const changed = i > 0 && !hpSame(v, past[i - 1].values.get(e.key)) && (v !== undefined || past[i - 1].values.has(e.key))
      return h('td', { class: `mono past${changed ? ' diff' : ''}${v === undefined ? ' unset' : ''}` }, v ?? '—')
    }),
    next
  )
  return row
}

function hpTable(entries: HpEntry[], file: string, version = ''): HTMLElement {
  const past = hpPast(file)
  const head = h(
    'tr',
    null,
    h('th', { class: 'hpkey' }, t('h.hp.key')),
    past.map(({ job }) =>
      h('th', { class: 'past', title: [job.title, job.id, job.command].filter(Boolean).join('\n') }, h('div', { class: 'jt' }, job.title || job.id.slice(-6)), h('div', { class: 'muted' }, `${when(job.startedAt ?? job.createdAt)} · ${t(`h.job.s.${job.status}` as MessageKey)}`))
    ),
    h('th', { class: 'next' }, h('div', { class: 'jt' }, version ? t('h.hp.thisVersion', { id: version }) : t('h.hp.next')), h('div', { class: 'muted' }, t('h.hp.nextSub')))
  )
  return h('div', { class: 'hptablewrap' }, h('table', { class: 'hptable' }, h('thead', null, head), h('tbody', null, entries.map((e) => hpRow(e, past)))))
}

function hpPathRow(f: HpFile | null, named: string): HTMLElement {
  return h(
    'div',
    { class: 'row hpfile' },
    h('label', { class: 'wide' }, h('span', null, t('h.hp.file')), input('hp:file', ui.hpPath ?? (f?.file || named), t('h.hp.filePh'), (v) => { ui.hpPath = v; render() }, { class: 'mono', spellcheck: 'false', onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') useHpPath() } })),
    ui.hpPath !== null && ui.hpPath.trim() !== (f?.file || named) ? button(t('h.hp.use'), useHpPath, 'btn small', { disabled: !editable() }) : null,
    button(t('h.hp.cancel'), () => { ui.hpPath = null; ui.hpPathOpen = false; render() }, 'btn small ghost')
  )
}

function hparamsBlock(version = ''): HTMLElement {
  if (ui.hpFrom === null && !ui.hpLoading) queueMicrotask(() => void loadHparams())
  const f = hpNow()
  const named = hub.runner.config
  const parsed = f ? hpEntries(f) : null
  const filter = ui.hpFilter.trim().toLowerCase()
  const shown = (parsed?.entries ?? []).filter((e) => !filter || e.key.toLowerCase().includes(filter) || e.comment.toLowerCase().includes(filter))
  const missing = !!named && (!f || f.file !== named)
  let state: Child = null
  if (ui.hpLoading && !f) state = h('p', { class: 'muted small' }, t('h.hp.loading'))
  else if (ui.hpError) state = h('p', { class: 'note' }, ui.hpError)
  else if (ui.hpFrom === 'helper' && !hub.helper) state = h('p', { class: 'note' }, t('h.run.noHelper'))
  else if (missing) state = h('p', { class: 'note' }, ui.hpFrom === 'helper' && !f ? t('h.hp.helperWait') : t('h.hp.missing', { file: named }))
  else if (!f) state = h('p', { class: 'muted small' }, t('h.hp.none'))
  else if (parsed?.error) state = h('p', { class: 'note' }, t('h.hp.parseError', { error: parsed.error }))
  else if (!parsed?.entries.length) state = h('p', { class: 'muted small' }, t('h.hp.empty'))
  const pathOpen = ui.hpPathOpen || (missing && ui.hpFrom !== 'helper')
  const table = !!(f && shown.length)
  return h(
    'div',
    { class: 'hparams' },
    h(
      'div',
      { class: 'sub' },
      h('div', { class: 'hphead' }, h('h3', null, t('h.hp.title')), parsed && parsed.entries.length > 12 ? input('hp:filter', ui.hpFilter, t('h.hp.filter'), (v) => { ui.hpFilter = v; render() }, { class: 'hpfilter' }) : null),
      h('p', { class: 'muted small' }, t(f && parsed?.entries.length ? (version ? 'h.hp.descVersion' : 'h.hp.desc') : 'h.hp.descEmpty'))
    ),
    state,
    table && f ? hpTable(shown, f.file, version) : null,
    table
      ? h(
          'div',
          { class: 'row' },
          button(ui.hpSaving ? t('h.hp.saving') : t('h.hp.save'), () => void saveHparams(), 'btn small primary', { id: 'hp-save', disabled: !ui.hpEdits.size || ui.hpSaving || !editable() }),
          button(t('h.hp.revert'), () => { ui.hpEdits.clear(); render() }, 'btn small ghost', { id: 'hp-revert', disabled: !ui.hpEdits.size }),
          h('span', { class: 'muted small', id: 'hp-count' }, ui.hpEdits.size ? t('h.hp.changed', { count: ui.hpEdits.size }) : '')
        )
      : null,
    !f || !parsed?.entries.length ? h('div', { class: 'row' }, taskButton('hparams')) : null,
    pathOpen
      ? hpPathRow(f, named)
      : h(
          'p',
          { class: 'muted small hpwhere' },
          f ? [t('h.hp.storedIn'), ' ', h('code', null, f.file), f.auto ? [' ', h('span', { class: 'badge', title: t('h.hp.autoTip') }, t('h.hp.auto'))] : null, ' · '] : null,
          h('button', { type: 'button', class: 'linkish', onclick: () => { ui.hpPathOpen = true; render() } }, t(f ? 'h.hp.otherFile' : 'h.hp.haveFile')),
          f && ui.hpFrom !== 'helper' ? [' · ', h('button', { type: 'button', class: 'linkish', disabled: ui.hpLoading, onclick: () => { ui.hpEdits.clear(); void loadHparams() } }, t('h.hp.reload'))] : null,
          f && ui.hpFrom === 'helper' && hub.helper?.seenAt ? [' · ', t('h.hp.helperFrom', { at: when(hub.helper.seenAt) })] : null
        )
  )
}


// ------------------------------------------------------------------ jobs

const JOB_BADGE: Record<JobStatus, string> = { starting: 'run', running: 'run', finished: 'ok', failed: 'bad', stopped: 'hold', lost: 'bad' }

function stopJob(id: string): void {
  update((d) => {
    const j = d.jobs.find((x) => x.id === id)
    if (j && !j.stop) j.stop = new Date().toISOString()
  })
  ui.jobConfirm = ''
  render()
}

function duration(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60000))
  if (m < 60) return t('h.job.min', { m })
  const hr = Math.floor(m / 60)
  return hr < 48 ? t('h.job.hr', { h: hr, m: m % 60 }) : t('h.job.day', { d: Math.floor(hr / 24), h: hr % 24 })
}

function when(iso: string | undefined): string {
  const at = Date.parse(iso ?? '')
  if (!Number.isFinite(at)) return ''
  const d = new Date(at)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function metricText(v: number | string): string {
  if (typeof v !== 'number') return v
  return Number.isInteger(v) ? String(v) : Math.abs(v) >= 1000 || Math.abs(v) < 0.001 ? v.toExponential(2) : String(Number(v.toPrecision(4)))
}

function jobRow(j: Job): HTMLElement {
  const live = j.status === 'running' || j.status === 'starting'
  const silent = jobSilent(j)
  const start = Date.parse(j.startedAt ?? j.createdAt ?? '')
  const end = live ? Date.now() : Date.parse(j.endedAt ?? '')
  const took = Number.isFinite(start) && Number.isFinite(end) ? duration(end - start) : ''
  const open = ui.openJobs.has(j.id)
  const status = h('span', { class: `badge job ${silent ? 'bad' : JOB_BADGE[j.status]}` }, silent ? t('h.job.silent') : t(`h.job.s.${j.status}` as MessageKey))
  let stop: Child = null
  if (live && j.stop) stop = h('span', { class: 'muted small' }, t('h.job.stopping'))
  else if (live && ui.jobConfirm === j.id)
    stop = h(
      'span',
      { class: 'confirm', role: 'alert' },
      h('span', null, t('h.job.stopAsk')),
      button(t('h.job.stopYes'), () => stopJob(j.id), 'btn small danger', { disabled: !editable() }),
      button(t('h.reset.no'), () => { ui.jobConfirm = ''; render() }, 'btn small ghost')
    )
  else if (live) stop = button(t('h.job.stop'), () => { ui.jobConfirm = j.id; render() }, 'btn small ghost reset', { disabled: !editable(), title: t('h.job.stopTip') })
  const metrics = Object.entries(j.metrics ?? {})
  const again: Child =
    ui.jobAgain === j.id
      ? h(
          'span',
          { class: 'confirm', role: 'alert' },
          h('span', null, t('h.job.againAsk')),
          button(t('h.job.againYes'), () => { ui.jobAgain = ''; loadJob(j); void startTraining(j.version ?? '') }, 'btn small primary', { disabled: !editable() || ui.jobStarting }),
          button(t('h.reset.no'), () => { ui.jobAgain = ''; render() }, 'btn small ghost')
        )
      : j.trial
        ? null
        : !j.version || !versionRec(j.version) || canRerun(j.version)
        ? button(t('h.job.again'), () => { ui.jobAgain = j.id; render() }, 'btn small ghost', { disabled: !editable() || ui.jobStarting, title: t('h.job.againTip') })
        : null
  const use = jobUse(j)
  return h(
    'li',
    { class: `job ${j.status}` },
    h(
      'div',
      { class: 'jobhead' },
      status,
      j.trial ? h('span', { class: 'badge neutral', title: t('h.job.trialTip') }, t('h.job.trial')) : null,
      j.version ? h('span', { class: 'mono' }, j.version) : null,
      h('strong', null, j.title || j.command),
      h('span', { class: 'spacer' }),
      stop
    ),
    j.title ? h('div', { class: 'mono jobcmd' }, j.command) : null,
    h(
      'div',
      { class: 'muted small jobmeta' },
      [
        when(j.startedAt ?? j.createdAt) ? t('h.job.started', { at: when(j.startedAt ?? j.createdAt) }) : '',
        took ? (live ? t('h.job.for', { d: took }) : t('h.job.took', { d: took })) : '',
        j.exitCode !== undefined && j.exitCode !== 0 && !live ? t('h.job.exit', { code: j.exitCode }) : '',
        j.gpu ? `GPU ${j.gpu}` : '',
        use === 'exec' && j.container ? t('h.job.exec', { name: j.container }) : j.image ? t('h.job.docker', { image: j.image === '(script)' ? t('h.job.dockerScript') : j.image }) + (use === 'default' ? t('h.job.defaultScript') : use === 'text' && j.image !== '(script)' ? t('h.job.ownScript') : '') : use === 'host' && j.use ? t('h.job.host') : '',
        j.script ? t('h.job.script', { path: j.script }) : '',
        j.config ? t('h.job.config', { path: j.config }) : '',
        j.author ?? '',
        j.id
      ]
        .filter(Boolean)
        .join(' · ')
    ),
    metrics.length ? h('div', { class: 'jobmetrics' }, metrics.map(([k, v]) => h('span', { class: 'chip static' }, `${k} ${metricText(v)}`))) : null,
    j.note ? h('p', { class: 'muted small' }, j.note) : null,
    h(
      'div',
      { class: 'row jobacts' },
      j.tail ? button(open ? t('h.job.hideOut') : t('h.job.showOut'), () => { open ? ui.openJobs.delete(j.id) : ui.openJobs.add(j.id); render() }, 'btn small ghost') : null,
      h('span', { class: 'spacer' }),
      button(t('h.job.load'), () => { loadJob(j); ui.notice = { tone: 'info', text: t('h.run.loaded', { title: j.title || jobCommand(j) || j.id }) }; render(); app.querySelector('.run-start')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }, 'btn small ghost', { disabled: !editable(), title: t('h.job.loadTip') }),
      again
    ),
    open && j.tail ? h('pre', { class: 'jobtail' }, j.tail) : null
  )
}

function jobsSection(): HTMLElement {
  const jobs = [...hub.jobs].reverse()
  return h(
    'section',
    { class: 'sec' },
    h('div', { class: 'sechead' }, h('div', null, h('h2', null, t('h.job.title')), h('p', { class: 'muted' }, t('h.job.desc')))),
    jobs.length ? h('ul', { class: 'jobs' }, jobs.map(jobRow)) : h('p', { class: 'muted empty' }, t('h.job.none'), ' ', h('code', null, 'python .rnote/rnote.py run -- python train.py'))
  )
}

// ------------------------------------------------------------------ analysis
//
// The analysis tab: every version's final result side by side. The verdict comes from the numbers
// (src/analysis.ts) until an agent (rnote.py analysis) or the person sets one; each version gets a
// reading, and the whole a written conclusion. Drafts are left out: nothing to judge yet.

const JUDGED: Judged[] = [...VERDICTS, 'running', 'none']

function agentLabel(by: string): string {
  return (AGENT_NAME as Record<string, string>)[by] ?? by
}

// ------------------------------------------------------------------ log check and hypotheses
//
// What rnote.py found the training code logs (the last trial run, or a recorded run), shown over
// the start form, and the hypotheses each version tests: proposed in the experiment tab, judged
// in the analysis tab, by the agent (rnote.py hypo) or the person here.

const CHECK_LABEL: Record<CheckKey, MessageKey> = {
  loss: 'h.lc.loss', val: 'h.lc.val', lr: 'h.lc.lr', seed: 'h.lc.seed', data: 'h.lc.data', final: 'h.lc.final', media: 'h.lc.media', out: 'h.lc.out', hyp: 'h.lc.hyp'
}

function checkLabel(i: LogCheckItem): string {
  if (i.key === 'hyp') return i.name || t('h.lc.hyp')
  return t(CHECK_LABEL[i.key]) + (i.name ? ` (${i.name})` : '')
}

/** The log check of a version, over its start form: what is logged, what is missing. */
function logCheckBox(id: string): HTMLElement {
  const c = hub.logCheck
  if (!c || (c.version && c.version !== id)) {
    return h('div', { class: 'logcheck none' }, h('span', { class: 'small' }, t('h.lc.none')))
  }
  const miss = missingItems(c)
  const src = c.source === 'run' ? t('h.lc.fromRun', { run: c.run }) : t('h.lc.fromTrial')
  return h(
    'div',
    { class: `logcheck ${c.ok ? 'ok' : 'bad'}`, role: 'status' },
    h('div', { class: 'fhead' },
      h('strong', null, t(c.ok ? 'h.lc.ok' : 'h.lc.bad')),
      h('span', { class: 'muted small' }, [src, c.at ? fmtDate(c.at) : ''].filter(Boolean).join(' · '))),
    h(
      'div',
      { class: 'lcitems' },
      c.items.map((i) =>
        h('span', { class: `lci ${i.ok ? 'ok' : i.must ? 'miss' : 'adv'}`, title: i.found ? t('h.lc.found', { found: i.found }) : t(i.must ? 'h.lc.must' : 'h.lc.advised') },
          h('b', { 'aria-hidden': 'true' }, i.ok ? '✓' : i.must ? '✗' : '·'), ' ', checkLabel(i)))
    ),
    miss.length
      ? h('div', { class: 'row' },
          button([h('span', { class: 'spark', 'aria-hidden': 'true' }, '✦'), t('h.lc.fix', { agent: AGENT_NAME[ui.agent] })],
            () => sendChat(t('h.lc.fixMsg', { id, items: miss.map(checkLabel).join(', ') })), 'btn small ai', { disabled: !editable() }),
          h('span', { class: 'muted small' }, t('h.lc.fixNote')))
      : null
  )
}

const HYP_VERDICT_KEY: Record<HypVerdict, MessageKey> = { supported: 'h.hyp.v.supported', refuted: 'h.hyp.v.refuted', inconclusive: 'h.hyp.v.inconclusive' }

/** A version's hypotheses: read-only in the experiment tab, judged (verdict and note) in the analysis tab. */
function hypothesesBlock(vid: string, judge: boolean): HTMLElement | null {
  const list = hub.hypotheses[vid] ?? []
  if (!list.length) return judge ? null : h('p', { class: 'muted small' }, t('h.hyp.none', { agent: AGENT_NAME[ui.agent] }))
  const setHyp = (hid: string, fn: (x: Hypothesis) => void, rerender = false) =>
    update((d) => {
      const hs = d.hypotheses[vid]
      const x = hs?.find((y) => y.id === hid)
      if (!x) return
      fn(x)
      // what the person changes is theirs
      x.by = ''
      x.at = new Date().toISOString()
    }, rerender)
  return h(
    'div',
    { class: `hyps ${judge ? 'judge' : ''}` },
    list.map((x) =>
      h(
        'div',
        { class: `hyp ${x.verdict || 'open'}` },
        h('div', { class: 'hhead' },
          h('span', { class: 'hid' }, x.id),
          h('span', { class: 'htext' }, x.text),
          judge
            ? select(`hyp:v:${vid}:${x.id}`, x.verdict, [['', t('h.hyp.v.open')], ...HYP_VERDICTS.map((k): [string, string] => [k, t(HYP_VERDICT_KEY[k])])], (v) => setHyp(x.id, (y) => { y.verdict = v as HypVerdict | '' }, true), t('h.hyp.verdict'))
            : h('span', { class: 'hchip' }, x.verdict ? t(HYP_VERDICT_KEY[x.verdict]) : t('h.hyp.v.open')),
          x.by ? h('span', { class: 'badge ai by' }, agentLabel(x.by)) : null),
        x.predict ? h('p', { class: 'small' }, h('span', { class: 'muted' }, t('h.hyp.predict')), ' ', x.predict) : null,
        x.measure.length ? h('p', { class: 'small' }, h('span', { class: 'muted' }, t('h.hyp.measure')), ' ', x.measure.map((m) => h('code', null, m))) : null,
        judge
          ? textarea(`hyp:n:${vid}:${x.id}`, x.note, t('h.hyp.notePh'), (v) => setHyp(x.id, (y) => { y.note = v }))
          : x.note ? h('p', { class: 'small' }, h('span', { class: 'muted' }, t('h.hyp.note')), ' ', x.note) : null
      )
    )
  )
}

// ------------------------------------------------------------------ figures and tables
//
// Made from the records by rnote.py (figure / table) into the paper folder: here (or through the
// server helper) when the person asks, or by the agent. The note shows each one's preview, says
// when a new run makes it out of date, and puts it in paper sections.

const ART_KIND_KEY: Record<ArtifactKind, MessageKey> = { curves: 'h.art.k.curves', compare: 'h.art.k.compare', samples: 'h.art.k.samples', results: 'h.art.k.results', hparams: 'h.art.k.hparams' }
/** How many metrics each kind takes (0: none). */
const ART_METRICS: Record<ArtifactKind, number> = { curves: 3, compare: 1, samples: 0, results: 4, hparams: 0 }

function artLabel(a: Artifact): string {
  return `${a.title || t(ART_KIND_KEY[a.kind])} (${a.id})`
}

async function requestArtifact(spec: ArtifactSpec): Promise<void> {
  if (ui.artBusy || !editable()) return
  ui.artBusy = true
  ui.notice = null
  render()
  try {
    const r = await orca.plugin.request('artifact.make', { spec, note: hub.createdAt, dir: hub.dir })
    if (r.ok) {
      ui.artForm = null
      ui.notice = { tone: 'info', text: t('h.art.made') }
    } else if (r.remote && helperReady()) {
      const id = newId('q')
      update((d) => {
        d.requests.push({ id, agent: 'artifact', prompt: spec.kind, status: 'pending', createdAt: new Date().toISOString(), nonce: hub.helper?.nonce ?? '', handledAt: '', error: '', kind: 'artifact', artifact: spec })
      })
      ui.queued.set(id, { agent: ui.agent, prompt: '', artifact: true })
      ui.artForm = null
      ui.notice = { tone: 'info', text: t('h.art.queued') }
    } else {
      ui.notice = { tone: 'error', text: t('h.art.failed', { reason: r.remote ? t('h.run.noHelper') : r.reason ?? '' }) }
    }
  } catch (e) {
    ui.notice = { tone: 'error', text: t('h.art.failed', { reason: message(e) }) }
  } finally {
    ui.artBusy = false
    render()
  }
}

/** The metrics the records have: logged series for curves, results for the rest. */
function artMetricOptions(kind: ArtifactKind, rec: NonNullable<ReturnType<typeof records>>, versions: string[]): string[] {
  const want = new Set(versions.length ? versions : rec.summaries.map((s) => s.id))
  const runs = rec.bundle.runs.filter((r) => want.has(r.version))
  const out = new Set<string>()
  if (kind === 'curves') {
    for (const r of runs) for (const p of r.metrics ?? []) for (const [k, v] of Object.entries(p)) if (!['t', 'step', 'epoch', 'iter', 'iteration', 'global_step'].includes(k) && typeof v === 'number') out.add(k)
  } else {
    for (const b of metricBases(rec.summaries.filter((s) => want.has(s.id)))) out.add(b)
    for (const r of runs) for (const [k, v] of Object.entries(r.final ?? {})) if (typeof v === 'number') out.add(k)
  }
  return [...out].filter((m) => /^[A-Za-z0-9_][A-Za-z0-9_./:-]{0,79}$/.test(m)).slice(0, 60)
}

function artForm(rec: NonNullable<ReturnType<typeof records>>): HTMLElement {
  const f = ui.artForm!
  const trained = rec.summaries.filter((s) => s.status !== 'draft').map((s) => s.id)
  const set = (fn: (x: NonNullable<typeof ui.artForm>) => void) => { fn(ui.artForm!); render() }
  const maxM = ART_METRICS[f.kind]
  const metrics = maxM ? artMetricOptions(f.kind, rec, f.versions) : []
  const names = f.kind === 'samples'
    ? [...new Set(rec.bundle.runs.filter((r) => !f.versions.length || f.versions.includes(r.version)).flatMap((r) => (r.media ?? []).filter((m) => m.kind === 'image').map((m) => m.name)))].filter((n) => /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,79}$/.test(n))
    : []
  const ready = f.kind !== 'samples' || !!f.name
  return h(
    'div',
    { class: 'artform' },
    h('label', null, h('span', { class: 'muted small' }, t('h.art.kind')),
      select('art:kind', f.kind, ARTIFACT_KINDS.map((k): [string, string] => [k, t(ART_KIND_KEY[k])]), (v) => set((x) => { x.kind = v as ArtifactKind; x.metrics = []; x.name = '' }), t('h.art.kind'))),
    h('div', { class: 'arow2' }, h('span', { class: 'muted small' }, t('h.art.versions')),
      h('div', { class: 'chips' }, trained.map((id) => button(id, () => set((x) => { x.versions = x.versions.includes(id) ? x.versions.filter((y) => y !== id) : [...x.versions, id].slice(0, 12) }), `chip ${f.versions.includes(id) ? 'on' : ''}`, { 'aria-pressed': f.versions.includes(id) ? 'true' : 'false' }))),
      h('span', { class: 'muted small' }, f.versions.length ? '' : t('h.art.versionsAuto'))),
    maxM
      ? h('div', { class: 'arow2' }, h('span', { class: 'muted small' }, t('h.art.metrics', { n: maxM })),
          metrics.length
            ? h('div', { class: 'chips' }, metrics.map((m) => button(m, () => set((x) => { x.metrics = x.metrics.includes(m) ? x.metrics.filter((y) => y !== m) : [...x.metrics, m].slice(-maxM) }), `chip ${f.metrics.includes(m) ? 'on' : ''}`, { 'aria-pressed': f.metrics.includes(m) ? 'true' : 'false' })))
            : h('span', { class: 'muted small' }, t('h.art.noMetrics')),
          h('span', { class: 'muted small' }, f.metrics.length ? '' : t('h.art.metricsAuto')))
      : null,
    f.kind === 'samples'
      ? h('label', null, h('span', { class: 'muted small' }, t('h.art.name')),
          names.length ? select('art:name', f.name, [['', t('h.art.namePick')], ...names.map((n): [string, string] => [n, n])], (v) => set((x) => { x.name = v }), t('h.art.name')) : h('span', { class: 'muted small' }, t('h.art.noNames')))
      : null,
    h('label', null, h('span', { class: 'muted small' }, t('h.art.title2')), input('art:title', f.title, t('h.art.titlePh'), (v) => { ui.artForm!.title = v })),
    h('div', { class: 'row' },
      button(ui.artBusy ? t('h.art.making') : t('h.art.make'), () => void requestArtifact({ kind: f.kind, versions: f.versions, metrics: f.metrics, ...(f.name ? { name: f.name } : {}), ...(f.title.trim() ? { title: f.title.trim() } : {}) }), 'btn small primary', { disabled: ui.artBusy || !ready || !editable() }),
      button(t('h.reset.no'), () => { ui.artForm = null; render() }, 'btn small ghost'),
      isFigure(f.kind) ? h('span', { class: 'muted small' }, t('h.art.needsMpl')) : null)
  )
}

function artCard(a: Artifact, runs: NonNullable<ReturnType<typeof records>>['bundle']['runs']): HTMLElement {
  const stale = artifactStale(a, runs)
  const secs = hub.paper.sections.filter((s) => (s.figs ?? []).includes(a.id))
  const free = hub.paper.sections.filter((s) => !(s.figs ?? []).includes(a.id))
  const preview = isFigure(a.kind)
    ? a.thumb ? h('img', { src: `data:image/png;base64,${a.thumb}`, alt: artLabel(a) }) : h('div', { class: 'muted small' }, t('h.art.noPreview'))
    : a.rows.length
      ? h('div', { class: 'atable' }, h('table', null, h('thead', null, h('tr', null, a.rows[0].map((c) => h('th', null, c)))), h('tbody', null, a.rows.slice(1).map((r) => h('tr', null, r.map((c) => h('td', null, c)))))))
      : h('div', { class: 'muted small' }, t('h.art.noPreview'))
  const what = [t(ART_KIND_KEY[a.kind]), a.versions.join(', '), a.metrics.join(', '), a.name].filter(Boolean).join(' · ')
  return h(
    'div',
    { class: `art ${stale ? 'stale' : ''}` },
    h('div', { class: 'aprev' }, preview),
    h(
      'div',
      { class: 'ameta' },
      h('div', { class: 'atop' }, h('strong', null, a.title || t(ART_KIND_KEY[a.kind])), h('span', { class: 'muted small mono' }, a.id), a.by ? h('span', { class: 'badge ai' }, agentLabel(a.by)) : null, stale ? h('span', { class: 'badge pending' }, t('h.art.stale')) : null),
      h('p', { class: 'muted small' }, what),
      h('p', { class: 'small mono afile' }, a.file, a.at ? h('span', { class: 'muted' }, ` · ${fmtDate(a.at)}`) : null),
      h('div', { class: 'asecs' },
        h('span', { class: 'muted small' }, t('h.art.inPaper')),
        secs.length ? secs.map((s) => h('span', { class: 'chip static' }, s.title, button('×', () => editSec(s.id, (x) => { x.figs = (x.figs ?? []).filter((y) => y !== a.id) }, true), 'icon', { title: t('h.paper.figUnlink'), 'aria-label': t('h.paper.figUnlink'), disabled: !editable() }))) : h('span', { class: 'muted small' }, t('h.art.notInPaper')),
        free.length ? select(`art:sec:${a.id}`, '', [['', t('h.art.toSection')], ...free.map((s): [string, string] => [s.id, s.title])], (v) => { if (v) editSec(v, (x) => { x.figs = [...new Set([...(x.figs ?? []), a.id])] }, true) }, t('h.art.toSection')) : null),
      h('div', { class: 'row' },
        button(stale ? t('h.art.remakeStale') : t('h.art.remake'), () => void requestArtifact({ kind: a.kind, versions: [], metrics: [], id: a.id }), `btn small ${stale ? 'primary' : ''}`, { disabled: ui.artBusy || !editable() }),
        button(t('h.art.remove'), () => update((d) => {
          d.artifacts = d.artifacts.filter((x) => x.id !== a.id)
          for (const s of d.paper.sections) if (s.figs?.includes(a.id)) s.figs = s.figs.filter((y) => y !== a.id)
        }, true), 'btn small ghost', { disabled: !editable(), title: t('h.art.removeTip') }))
    )
  )
}

/** The analysis tab's figures and tables: what was made, and a form to make another. */
function artifactsSection(rec: NonNullable<ReturnType<typeof records>>): HTMLElement {
  const arts = [...hub.artifacts].reverse()
  return h(
    'section',
    { class: 'sec ana arts vview' },
    h('div', { class: 'sechead' },
      h('div', null, h('h2', null, t('h.art.title')), h('p', { class: 'muted small' }, t('h.art.help'))),
      h('div', { class: 'actions' },
        ui.artForm ? null : button(`+ ${t('h.art.new')}`, () => { ui.artForm = { kind: 'curves', versions: [], metrics: [], name: '', title: '' }; render() }, 'btn small', { disabled: !editable() }),
        taskButton('figures', 'small'))),
    ui.artForm ? artForm(rec) : null,
    arts.length ? h('div', { class: 'arts-list' }, arts.map((a) => artCard(a, rec.bundle.runs))) : h('p', { class: 'muted empty' }, t('h.art.none'))
  )
}

function analysisStage(): HTMLElement {
  const rec = records()
  const intro = h('div', { class: 'sechead' }, h('div', null, h('h2', null, t('h.ana.title')), h('p', { class: 'muted small' }, t('h.ana.desc'))), h('div', { class: 'actions' }, taskButton('analyze', 'small'), ...addedButtons('analysis', 'small')))
  const bases = rec ? metricBases(rec.summaries.filter((x) => x.status !== 'draft')) : []
  if (!rec || !rec.summaries.some((x) => x.status !== 'draft')) return withChat(h('section', { class: 'sec ana vview' }, intro, h('p', { class: 'muted empty' }, t('h.ana.none'))))
  const metric = bases.includes(hub.analysis.metric) ? hub.analysis.metric : bases[0] ?? ''
  const marks = hub.analysis.versions
  const byId = new Map(rec.bundle.versions.map((v) => [v.id, v]))
  const sums = new Map(rec.summaries.map((x) => [x.id, x]))
  const picks = Object.fromEntries(Object.entries(marks).filter(([, m]) => m.vs).map(([k, m]) => [k, m.vs!]))
  const rows: ChartRow[] = analysisRows(rec.summaries, metric, picks).map((r) => {
    const verdict = marks[r.id]?.verdict ?? r.auto
    // a new baseline is compared with nothing
    if (verdict === 'baseline') return { ...r, ref: null, refValue: null, delta: null, verdict, tip: '' }
    const v = r.value ? `${metricText(r.value.value)}${r.value.std ? ` ± ${metricText(r.value.std)}` : ''}` : '-'
    return { ...r, verdict, tip: '' }
  })
  for (const r of rows) {
    const v = r.value ? `${metricText(r.value.value)}${r.value.std ? ` ± ${metricText(r.value.std)}` : ''}` : '-'
    r.tip = `${r.id} · ${v} · ${t(`h.ana.v.${r.verdict}` as MessageKey)}`
  }
  const withValue = rows.filter((r) => r.value).map((r) => r.id)
  const autoRef = new Map(analysisRows(rec.summaries, metric).map((r) => [r.id, r.ref]))
  const count = new Map<Judged, number>()
  for (const r of rows) count.set(r.verdict, (count.get(r.verdict) ?? 0) + 1)
  const filter = ui.anaFilter && count.get(ui.anaFilter) ? ui.anaFilter : ''
  const head = h(
    'div',
    { class: 'ahead' },
    bases.length
      ? h('label', null, h('span', { class: 'muted small' }, t('h.ana.metric')), select('ana:metric', metric, bases.map((b) => [b, b]), (v) => update((d) => { d.analysis.metric = v }, true), t('h.ana.metric')), h('span', { class: 'muted small' }, t(higherIsBetter(metric) ? 'h.ana.higher' : 'h.ana.lower')))
      : h('span', { class: 'muted small' }, t('h.ana.noMetric')),
    h('span', { class: 'grow' }),
    h(
      'div',
      { class: 'vchips', role: 'group', 'aria-label': t('h.ana.filter') },
      button(t('h.ana.all', { n: rows.length }), () => { ui.anaFilter = ''; render() }, `vchip all ${filter ? '' : 'on'}`, { 'aria-pressed': filter ? 'false' : 'true' }),
      JUDGED.filter((k) => count.get(k)).map((k) => button(`${t(`h.ana.v.${k}` as MessageKey)} ${count.get(k)}`, () => { ui.anaFilter = filter === k ? '' : k; render() }, `vchip ${k} ${filter === k ? 'on' : ''}`, { 'aria-pressed': filter === k ? 'true' : 'false' }))
    )
  )
  const pick = (id: string) => {
    if (ui.anaFilter && rows.find((r) => r.id === id)?.verdict !== ui.anaFilter) {
      ui.anaFilter = ''
      render()
    }
    const el = app.querySelector<HTMLElement>(`[data-ana="${CSS.escape(id)}"]`)
    if (!el) return
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el.classList.add('flash')
    setTimeout(() => el.classList.remove('flash'), 1200)
  }
  const chart = metric ? resultChart(rows, pick) : null
  const higher = higherIsBetter(metric)
  const list = rows.filter((r) => !filter || r.verdict === filter).map((r) => {
    const v = byId.get(r.id)
    const mark = marks[r.id] ?? {}
    const opts: [string, string][] = [['auto', t('h.ana.auto', { verdict: t(`h.ana.v.${r.auto}` as MessageKey) })], ...VERDICTS.map((k): [string, string] => [k, t(`h.ana.v.${k}` as MessageKey)])]
    const setMark = (fn: (m: { verdict?: Verdict; note?: string; vs?: string; by?: string }) => void, rerender = false) =>
      update((d) => {
        const m = { ...d.analysis.versions[r.id] }
        fn(m)
        // what the person changes is theirs
        delete m.by
        if (m.verdict || m.note || m.vs) d.analysis.versions[r.id] = m
        else delete d.analysis.versions[r.id]
      }, rerender)
    const dlt = r.delta === null || !r.ref ? null : h('span', { class: `dlt ${r.delta === 0 ? '' : (r.delta > 0) === higher ? 'up' : 'down'}` }, t('h.ana.vs', { ref: r.ref, delta: `${r.delta >= 0 ? '+' : '−'}${metricText(Math.abs(r.delta))}` }))
    return h(
      'div',
      { class: `arow ${r.verdict}`, dataset: { ana: r.id } },
      h(
        'div',
        { class: 'top' },
        button(r.id, () => { ui.stage = 'experiment'; void loadProject(); pickVersion(r.id) }, 'vid', { title: t('h.ana.open') }),
        h('span', { class: 'what' }, v ? versionTitle(v) : r.id),
        statusChip(v?.status ?? 'done', sums.get(r.id)?.running),
        h('span', { class: 'num' }, r.value ? `${metricText(r.value.value)}${r.value.std ? ` ± ${metricText(r.value.std)}` : ''}` : '–'),
        dlt ?? (r.value && !r.ref && r.verdict !== 'baseline' ? h('span', { class: 'dlt' }, t('h.ana.noRef')) : null),
        r.value && r.verdict !== 'baseline' && withValue.length > 1
          ? select(`ana:vs:${r.id}`, mark.vs && withValue.includes(mark.vs) ? mark.vs : '', [['', autoRef.get(r.id) ? t('h.ana.vsAuto', { id: autoRef.get(r.id)! }) : t('h.ana.vsNone')], ...withValue.filter((x) => x !== r.id).map((x): [string, string] => [x, t('h.ana.vsPick', { id: x })])], (x) => setMark((m) => { if (x) m.vs = x; else delete m.vs }, true), t('h.ana.vsLabel'))
          : null,
        select(`ana:v:${r.id}`, mark.verdict ?? 'auto', opts, (x) => setMark((m) => { if (x === 'auto') delete m.verdict; else m.verdict = x as Verdict }, true), t('h.ana.verdict')),
        mark.by ? h('span', { class: 'badge ai by' }, t('h.ana.by', { agent: agentLabel(mark.by) })) : null
      ),
      textarea(`ana:n:${r.id}`, mark.note ?? '', v?.result?.trim() || t('h.ana.notePh'), (x) => setMark((m) => { if (x.trim()) m.note = x; else delete m.note })),
      hypothesesBlock(r.id, true)
    )
  })
  const summary = h(
    'section',
    { class: 'sec ana asum vview' },
    h('div', { class: 'sechead' }, h('div', null, h('h2', null, t('h.ana.summary'), ' ', hub.analysis.summaryBy ? h('span', { class: 'badge ai' }, t('h.ana.by', { agent: agentLabel(hub.analysis.summaryBy) })) : null), h('p', { class: 'muted small' }, t('h.ana.summaryHelp')))),
    textarea('ana:summary', hub.analysis.summary, t('h.ana.summaryPh', { agent: AGENT_NAME[ui.agent] }), (x) => update((d) => { d.analysis.summary = x; d.analysis.summaryBy = '' }), 6)
  )
  return withChat(
    h('section', { class: 'sec ana vview' }, intro, head, chart ? [h('p', { class: 'muted small' }, t('h.ana.chartHelp')), chart] : null),
    summary,
    artifactsSection(rec),
    h('section', { class: 'sec ana vview' }, h('div', { class: 'sechead' }, h('div', null, h('h2', null, t('h.ana.list')), h('p', { class: 'muted small' }, t('h.ana.listHelp')))), h('div', { class: 'alist' }, list))
  )
}

// ------------------------------------------------------------------ paper
//
// The paper tab: the LaTeX template the paper follows (uploaded here, kept in the note until
// rnote.py unpacks it into the paper folder on the machine with the project), the venue and its
// rules, the paper's plan and each section's state. The text itself is the LaTeX the agent writes
// in that folder, following .rnote/PAPER_GUIDE.md.

const PAPER_STATUS_KEY: Record<PaperSectionStatus, MessageKey> = { todo: 'h.paper.st.todo', outline: 'h.paper.st.outline', draft: 'h.paper.st.draft', polished: 'h.paper.st.polished' }

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

const sizeText = (n: number) => (n >= MB ? `${(n / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

/** Reads a dropped or chosen template: a zip (its main .tex found) or one .tex file. */
async function readTemplate(file: File): Promise<{ template: PaperTemplate; upload: PaperUpload }> {
  const at = new Date().toISOString()
  if (file.size > PAPER_UPLOAD_MAX) throw new Error(t('h.paper.tooBig', { mb: PAPER_UPLOAD_MAX / MB }))
  const buf = await file.arrayBuffer()
  if (/\.zip$/i.test(file.name)) {
    const { files, strip } = templateFiles(listZip(buf).map((x) => x.path))
    const main = findMainTex(await readZipTexts(buf, (p) => /\.tex$/i.test(p) && safeMember(p) !== null))
    if (!main) throw new Error(t('h.paper.noMain'))
    const inFolder = safeMember(main) ?? main
    return {
      template: { name: file.name, main: strip && inFolder.startsWith(strip) ? inFolder.slice(strip.length) : inFolder, files, size: file.size, at },
      upload: { name: file.name, kind: 'zip', data: toBase64(buf), at }
    }
  }
  if (/\.tex$/i.test(file.name)) {
    if (!isMainTex(new TextDecoder().decode(buf))) throw new Error(t('h.paper.noMain'))
    const name = safeMember(file.name.split(/[\\/]/).pop() ?? '') ?? 'main.tex'
    return { template: { name: file.name, main: name, files: [name], size: file.size, at }, upload: { name: file.name, kind: 'tex', data: toBase64(buf), at } }
  }
  throw new Error(t('h.paper.badType'))
}

async function takeTemplate(files: FileList | null | undefined): Promise<void> {
  const file = files?.[0]
  if (!file || !editable()) return
  try {
    const { template, upload } = await readTemplate(file)
    update((d) => {
      d.paper.template = template
      d.paper.upload = upload
    })
    ui.notice = { tone: 'info', text: t('h.paper.uploaded', { name: file.name, main: template.main }) }
  } catch (e) {
    ui.notice = { tone: 'error', text: t('h.paper.bad', { error: message(e) }) }
  }
  render()
}

function templateCard(): HTMLElement {
  const p = hub.paper
  const tpl = p.template
  const picker = h('input', { type: 'file', accept: '.zip,.tex', class: 'hidden', onchange: (e: Event) => void takeTemplate((e.target as HTMLInputElement).files) })
  const drop = h(
    'div',
    {
      class: `dropzone ${ui.dragOver ? 'over' : ''}`,
      ondragover: (e: DragEvent) => {
        e.preventDefault()
        if (!ui.dragOver) { ui.dragOver = true; render() }
      },
      ondragleave: () => { ui.dragOver = false; render() },
      ondrop: (e: DragEvent) => {
        e.preventDefault()
        ui.dragOver = false
        void takeTemplate(e.dataTransfer?.files)
      }
    },
    h('span', null, t(tpl ? 'h.paper.dropAgain' : 'h.paper.drop')),
    button(t('h.paper.pick'), () => picker.click(), 'btn small', { disabled: !editable() }),
    picker
  )
  const state = !tpl
    ? null
    : p.upload
      ? h('span', { class: 'badge pending' }, t('h.paper.waiting'))
      : tpl.unpacked
        ? h('span', { class: 'badge ok' }, t('h.paper.unpacked', { dir: p.dir, at: fmtDate(tpl.unpacked) }))
        : null
  const info = tpl
    ? h(
        'div',
        { class: 'ptpl' },
        h(
          'div',
          { class: 'rrow' },
          h('strong', null, tpl.name),
          h('span', { class: 'muted small' }, `${sizeText(tpl.size)} · ${t('h.paper.files', { n: tpl.files.length })}`),
          state,
          h('span', { class: 'grow' }),
          button(t('h.paper.remove'), () => update((d) => { d.paper.template = null; d.paper.upload = null }, true), 'btn small ghost', { disabled: !editable(), title: t('h.paper.removeTip') })
        ),
        h('div', { class: 'muted small' }, t('h.paper.main'), ' ', h('code', null, `${p.dir}/${tpl.main}`)),
        p.upload ? h('p', { class: 'muted small' }, t('h.paper.waitingHelp', { dir: p.dir })) : null,
        h('details', { class: 'pfiles' }, h('summary', { class: 'muted small' }, t('h.paper.fileList')), h('ul', null, tpl.files.slice(0, 200).map((f) => h('li', null, h('code', null, f)))))
      )
    : h('p', { class: 'muted small' }, t('h.paper.noTemplate'))
  return h(
    'section',
    { class: 'sec paper' },
    h('div', { class: 'sechead' }, h('div', null, h('h2', null, t('h.paper.template')), h('p', { class: 'muted small' }, t('h.paper.templateHelp')))),
    info,
    drop,
    h(
      'div',
      { class: 'pgrid' },
      h('label', null, h('span', { class: 'muted small' }, t('h.paper.dir')), input('paper:dir', p.dir, 'paper', (v) => {
        const dir = v.trim().replace(/\/+$/, '')
        if (paperDirOk(dir)) update((d) => { d.paper.dir = dir })
      }, { class: paperDirOk(p.dir) ? '' : 'bad' }))
    ),
    h('label', { class: 'pguide' }, h('span', { class: 'muted small' }, t('h.paper.guide')), textarea('paper:guide', p.guide, t('h.paper.guidePh'), (v) => update((d) => { d.paper.guide = v }), 2))
  )
}

/** The section with this id in a draft of the note. */
function secOf(d: Hub, id: string): PaperSection | undefined {
  return d.paper.sections.find((x) => x.id === id)
}

/** Changes a section the person edited (an agent's mark on it goes). */
function editSec(id: string, fn: (s: PaperSection) => void, rerender = false): void {
  update((d) => {
    const s = secOf(d, id)
    if (!s) return
    fn(s)
    delete s.by
  }, rerender)
}

function focusLater(key: string): void {
  requestAnimationFrame(() => {
    const el = app.querySelector<HTMLInputElement>(`[data-focus="${CSS.escape(key)}"]`)
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  })
}

function newSectionId(d: Hub, base: string): string {
  const stem = (base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 's').slice(0, 30)
  let id = stem
  for (let n = 2; d.paper.sections.some((x) => x.id === id); n++) id = `${stem}-${n}`
  return id
}

/** One bullet of a section: Enter adds the next, Backspace on an empty one removes it, a pasted
 *  list becomes one bullet per line. */
function pointRow(sec: PaperSection, i: number): HTMLElement {
  const key = `po:${sec.id}:${i}`
  const el = input(key, sec.points[i], t('h.paper.pointPh'), (v) => editSec(sec.id, (x) => { x.points[i] = v }), {
    class: 'opoint',
    onkeydown: (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      const value = (e.target as HTMLInputElement).value
      if (e.key === 'Enter') {
        e.preventDefault()
        editSec(sec.id, (x) => { x.points.splice(i + 1, 0, '') }, true)
        focusLater(`po:${sec.id}:${i + 1}`)
      } else if (e.key === 'Backspace' && !value) {
        e.preventDefault()
        editSec(sec.id, (x) => { x.points.splice(i, 1) }, true)
        if (i > 0) focusLater(`po:${sec.id}:${i - 1}`)
      }
    },
    onpaste: (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData('text/plain') ?? ''
      if (!text.includes('\n')) return
      e.preventDefault()
      const lines = cleanPoints(text)
      if (!lines.length) return
      editSec(sec.id, (x) => {
        // after a bullet with text, else in place of the empty one
        if ((x.points[i] ?? '').trim()) x.points.splice(i + 1, 0, ...lines)
        else x.points.splice(i, 1, ...lines)
        x.points = x.points.slice(0, PAPER_POINTS_MAX)
      }, true)
    }
  })
  return h(
    'div',
    { class: 'orow' },
    h('span', { class: 'odot', 'aria-hidden': 'true' }, '•'),
    el,
    button('×', () => editSec(sec.id, (x) => { x.points.splice(i, 1) }, true), 'icon', { title: t('h.paper.pointRemove'), 'aria-label': t('h.paper.pointRemove'), disabled: !editable() })
  )
}

function refShort(r: Reference): string {
  const title = r.title.trim() || r.url.trim() || r.key || r.id
  const short = title.length > 60 ? `${title.slice(0, 59)}…` : title
  const who = shortAuthors(r.authors)
  return [short, [who, r.year].filter(Boolean).join(' ')].filter(Boolean).join(' · ')
}

/** The references a section should cite: chips, a picker of the note's references, and a box
 *  that adds a new one (a title, or a link). */
function sectionRefs(sec: PaperSection): HTMLElement {
  const all = hub.design.references
  const byId = new Map(all.map((r) => [r.id, r]))
  const mine = sec.refs.map((id) => byId.get(id)).filter((r): r is Reference => !!r)
  const rest = all.filter((r) => !sec.refs.includes(r.id))
  const draft = ui.refDraft[sec.id] ?? ''
  const addNew = () => {
    const text = (ui.refDraft[sec.id] ?? '').trim()
    if (!text) return
    const isUrl = /^https?:\/\//i.test(text)
    const id = newId('r')
    update((d) => {
      d.design.references.push({ id, title: isUrl ? '' : text, url: isUrl ? text : '', note: '', author: 'me', uses: [] })
      const s = secOf(d, sec.id)
      if (s && !s.refs.includes(id)) s.refs.push(id)
    })
    ui.refDraft[sec.id] = ''
    render()
    focusLater(`pr:${sec.id}:new`)
  }
  return h(
    'div',
    { class: 'orefs' },
    h('span', { class: 'muted small' }, t('h.paper.refsLabel')),
    mine.map((r) =>
      h(
        'span',
        { class: 'chip static oref', title: [r.title, r.authors, r.year, r.venue, r.url].filter(Boolean).join('\n') },
        r.verified ? h('span', { class: 'ok', 'aria-hidden': 'true' }, '✓ ') : null,
        refShort(r),
        button('×', () => editSec(sec.id, (x) => { x.refs = x.refs.filter((y) => y !== r.id) }, true), 'icon', { title: t('h.paper.refUnlink'), 'aria-label': t('h.paper.refUnlink'), disabled: !editable() })
      )
    ),
    rest.length
      ? select(`pr:${sec.id}:pick`, '', [['', t('h.paper.refPick', { n: rest.length })], ...rest.map((r): [string, string] => [r.id, refShort(r)])], (v) => {
          if (v) editSec(sec.id, (x) => { if (!x.refs.includes(v)) x.refs.push(v) }, true)
        }, t('h.paper.refPickLabel'))
      : null,
    input(`pr:${sec.id}:new`, draft, t('h.paper.refNewPh'), (v) => { ui.refDraft[sec.id] = v }, {
      class: 'orefnew',
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) {
          e.preventDefault()
          addNew()
        }
      }
    }),
    draft.trim() ? button(t('h.paper.refAdd'), addNew, 'btn small', { disabled: !editable() }) : null
  )
}

function outlineCard(sec: PaperSection, i: number, count: number): HTMLElement {
  const move = (by: number) =>
    update((d) => {
      const at = d.paper.sections.findIndex((x) => x.id === sec.id)
      const to = at + by
      if (at < 0 || to < 0 || to >= d.paper.sections.length) return
      const [x] = d.paper.sections.splice(at, 1)
      d.paper.sections.splice(to, 0, x)
    }, true)
  const remove = () => update((d) => { d.paper.sections = d.paper.sections.filter((x) => x.id !== sec.id) }, true)
  const addPoint = () => {
    editSec(sec.id, (x) => { x.points.push('') }, true)
    focusLater(`po:${sec.id}:${sec.points.length}`)
  }
  return h(
    'div',
    { class: 'osec' },
    h(
      'div',
      { class: 'rrow ohead' },
      h('span', { class: 'onum' }, String(i + 1)),
      input(`ps:${sec.id}:title`, sec.title, t('h.paper.secTitle'), (v) => { if (v.trim()) editSec(sec.id, (x) => { x.title = v }) }, { class: 'rtitle' }),
      sec.by ? h('span', { class: 'badge ai', title: t('h.paper.byTip') }, agentLabel(sec.by)) : null,
      sectionPages(sec),
      button('↑', () => move(-1), 'icon', { title: t('h.paper.up'), 'aria-label': t('h.paper.up'), disabled: !editable() || i === 0 }),
      button('↓', () => move(1), 'icon', { title: t('h.paper.down'), 'aria-label': t('h.paper.down'), disabled: !editable() || i === count - 1 }),
      button('×', remove, 'icon', { title: t('h.paper.secRemove'), 'aria-label': t('h.paper.secRemove'), disabled: !editable() })
    ),
    h('div', { class: 'opoints' }, sec.points.map((_, j) => pointRow(sec, j))),
    button(`+ ${t('h.paper.addPoint')}`, addPoint, 'btn small ghost', { disabled: !editable() }),
    sectionRefs(sec),
    sectionFigs(sec)
  )
}

/** The figures and tables (made in the analysis tab) a section shows. */
function sectionFigs(sec: PaperSection): HTMLElement | null {
  const all = hub.artifacts
  if (!all.length) return null
  const mine = (sec.figs ?? []).map((id) => all.find((a) => a.id === id)).filter((a): a is Artifact => !!a)
  const rest = all.filter((a) => !(sec.figs ?? []).includes(a.id))
  return h(
    'div',
    { class: 'orefs ofigs' },
    h('span', { class: 'muted small' }, t('h.paper.figsLabel')),
    mine.map((a) =>
      h('span', { class: 'chip static oref', title: a.file }, artLabel(a),
        button('×', () => editSec(sec.id, (x) => { x.figs = (x.figs ?? []).filter((y) => y !== a.id) }, true), 'icon', { title: t('h.paper.figUnlink'), 'aria-label': t('h.paper.figUnlink'), disabled: !editable() }))
    ),
    rest.length
      ? select(`pf:${sec.id}:pick`, '', [['', t('h.paper.figPick', { n: rest.length })], ...rest.map((a): [string, string] => [a.id, artLabel(a)])], (v) => {
          if (v) editSec(sec.id, (x) => { x.figs = [...new Set([...(x.figs ?? []), v])] }, true)
        }, t('h.paper.figPickLabel'))
      : null
  )
}

/** A section's loose page target, and what the last compile measured against it. */
function sectionPages(sec: PaperSection): HTMLElement {
  const got = laidById(hub.paper.pdf?.layout).get(sec.id)
  const target = sec.pages ?? 0
  const [lo, hi] = sectionRange(target)
  const fit = target && got !== undefined ? lengthFit(target, got) : ''
  return h(
    'span',
    { class: 'opages', title: target ? t('h.pages.range', { lo, hi }) : t('h.pages.targetTip') },
    input(`ps:${sec.id}:pages`, target ? String(target) : '', '–', (v) => editSec(sec.id, (x) => { const n = pageNumber(v); if (n) x.pages = n; else delete x.pages }), {
      class: 'pnum',
      inputmode: 'decimal',
      'aria-label': t('h.pages.target', { title: sec.title }),
      onchange: () => render()
    }),
    h('span', { class: 'muted small' }, t('h.pages.unit')),
    got !== undefined
      ? h('span', { class: `badge ${fit === 'ok' ? 'ok' : fit ? 'pending' : ''}`, title: fit ? t(`h.pages.fit.${fit}`, { lo, hi }) : t('h.pages.measuredTip') }, t('h.pages.measured', { n: got }))
      : null
  )
}

/** The paper's length: the page limit (kept without fail), what counts toward it, the sections'
 *  targets added up, and what the last compile measured. */
function pageLimitRow(): HTMLElement {
  const p = hub.paper
  const box = (key: 'countRefs' | 'countAppendix', label: string) => {
    const el = h('input', { type: 'checkbox', disabled: !editable(), onchange: (e: Event) => update((d) => { d.paper[key] = (e.target as HTMLInputElement).checked }, true) })
    el.checked = p[key]
    return h('label', { class: 'pcheck small' }, el, label)
  }
  const sum = p.sections.reduce((n, s) => n + (s.pages ?? 0), 0)
  const layout = p.pdf?.layout
  const counted = layout ? countedPages(layout, p) : 0
  const over = !!(layout && p.pageLimit && counted > p.pageLimit)
  return h(
    'div',
    { class: 'plimit' },
    h(
      'div',
      { class: 'rrow' },
      h('span', { class: 'muted small' }, t('h.pages.limit')),
      input('paper:pageLimit', p.pageLimit ? String(p.pageLimit) : '', '–', (v) => update((d) => { d.paper.pageLimit = pageNumber(v) }), { class: 'pnum', inputmode: 'decimal', 'aria-label': t('h.pages.limit'), onchange: () => render() }),
      h('span', { class: 'muted small' }, t('h.pages.unit')),
      box('countRefs', t('h.pages.countRefs')),
      box('countAppendix', t('h.pages.countAppendix')),
      h('span', { class: 'grow' }),
      sum ? h('span', { class: `small ${p.pageLimit && sum > p.pageLimit ? 'warnline' : 'muted'}` }, t(p.pageLimit ? 'h.pages.sumOf' : 'h.pages.sum', { n: sum, limit: p.pageLimit })) : null
    ),
    h('p', { class: 'muted small' }, t(p.pageLimit ? 'h.pages.help' : 'h.pages.helpNone')),
    layout
      ? h(
          'div',
          { class: 'rrow' },
          h('span', { class: `badge ${over ? 'warn' : p.pageLimit ? 'ok' : ''}` }, p.pageLimit ? t(over ? 'h.pages.over' : 'h.pages.within', { n: counted, limit: p.pageLimit }) : t('h.pages.counted', { n: counted })),
          h('span', { class: 'muted small' }, t('h.pages.measuredAt', { span: countedSpan(layout, p), total: layout.total, at: when(p.pdf?.compiled || p.pdf?.at || '') }) + (layout.how === 'aux' ? ` ${t('h.pages.roughly')}` : ''))
        )
      : null
  )
}

/** The outline sub-tab: which sections, what each must say, what each should cite. */
function paperOutline(): HTMLElement[] {
  const p = hub.paper
  const lang = getLang()
  const preset = (kind: 'conference' | 'journal') =>
    update((d) => {
      for (const [id, en, ko] of PAPER_SECTION_PRESETS[kind]) if (!d.paper.sections.some((s) => s.id === id)) d.paper.sections.push({ id, title: lang === 'ko' ? ko : en, status: 'todo', note: '', points: [], refs: [] })
    }, true)
  const add = () => {
    let id = ''
    update((d) => {
      id = newSectionId(d, 'section')
      d.paper.sections.push({ id, title: t('h.paper.newSection'), status: 'todo', note: '', points: [], refs: [] })
    }, true)
    focusLater(`ps:${id}:title`)
  }
  const points = p.sections.reduce((n, s) => n + s.points.filter((x) => x.trim()).length, 0)
  const head = h(
    'section',
    { class: 'sec paper' },
    h(
      'div',
      { class: 'sechead' },
      h('div', null, h('h2', null, t('h.paper.outline')), h('p', { class: 'muted small' }, t('h.paper.outlineHelp'))),
      h('div', { class: 'actions' }, taskButton('paper-plan', 'small'))
    ),
    h(
      'div',
      { class: 'pgrid' },
      h('label', null, h('span', { class: 'muted small' }, t('h.paper.venue')), input('paper:venue', p.venue, t('h.paper.venuePh'), (v) => update((d) => { d.paper.venue = v }))),
      h('label', null, h('span', { class: 'muted small' }, t('h.paper.lang')), select('paper:lang', p.lang, [['en', 'English'], ['ko', '한국어']], (v) => update((d) => { d.paper.lang = v === 'ko' ? 'ko' : 'en' }, true), t('h.paper.lang')))
    ),
    pageLimitRow(),
    h(
      'details',
      { class: 'pplan', ...(p.plan.trim() ? { open: true } : {}) },
      h('summary', { class: 'muted small' }, t('h.paper.plan'), ' ', p.planBy ? h('span', { class: 'badge ai' }, agentLabel(p.planBy)) : null),
      h('p', { class: 'muted small' }, t('h.paper.planHelp')),
      textarea('paper:plan', p.plan, t('h.paper.planPh', { agent: AGENT_NAME[ui.agent] }), (v) => update((d) => { d.paper.plan = v; d.paper.planBy = '' }), 3)
    )
  )
  const list = h(
    'section',
    { class: 'sec paper' },
    h(
      'div',
      { class: 'sechead' },
      h('div', null, h('h2', null, t('h.paper.sections'), p.sections.length ? h('span', { class: 'muted small' }, ` · ${t('h.paper.outlineCount', { n: p.sections.length, points })}`) : null), h('p', { class: 'muted small' }, t('h.paper.sectionsHelp')))
    ),
    p.sections.length
      ? h('div', { class: 'osecs' }, p.sections.map((sec, i) => outlineCard(sec, i, p.sections.length)))
      : h(
          'div',
          { class: 'ostart' },
          h('p', { class: 'muted' }, t('h.paper.noSections', { agent: AGENT_NAME[ui.agent] })),
          h('div', { class: 'row' }, button(t('h.paper.presetConf'), () => preset('conference'), 'btn small', { disabled: !editable() }), button(t('h.paper.presetJournal'), () => preset('journal'), 'btn small', { disabled: !editable() }))
        ),
    button(`+ ${t('h.paper.addSection')}`, add, 'btn ghost', { disabled: !editable() })
  )
  return [head, list]
}

/** What the writing follows, and each section's state. */
function paperProgress(): HTMLElement {
  const p = hub.paper
  const done = p.sections.filter((s) => s.status === 'draft' || s.status === 'polished').length
  return h(
    'section',
    { class: 'sec paper' },
    h(
      'div',
      { class: 'sechead' },
      h('div', null, h('h2', null, t('h.paper.progressTitle'), p.sections.length ? h('span', { class: 'muted small' }, ` · ${t('h.paper.progress', { done, n: p.sections.length })}`) : null), h('p', { class: 'muted small' }, t('h.paper.progressHelp')))
    ),
    p.sections.length
      ? h(
          'div',
          { class: 'psecs' },
          p.sections.map((s, i) =>
            h(
              'div',
              { class: `psec ${s.status}` },
              h(
                'div',
                { class: 'rrow' },
                h('span', { class: 'onum' }, String(i + 1)),
                h('strong', { class: 'grow' }, s.title),
                h('span', { class: 'muted small' }, t('h.paper.secCounts', { points: s.points.filter((x) => x.trim()).length, refs: s.refs.length })),
                select(`ps:${s.id}:status`, s.status, PAPER_SECTION_STATUSES.map((k): [string, string] => [k, t(PAPER_STATUS_KEY[k])]), (v) => editSec(s.id, (x) => { x.status = v as PaperSectionStatus }, true), t('h.paper.status')),
                s.by ? h('span', { class: 'badge ai' }, agentLabel(s.by)) : null
              ),
              input(`ps:${s.id}:note`, s.note, t('h.paper.secNotePh'), (v) => editSec(s.id, (x) => { x.note = v }), { class: 'pnote' })
            )
          )
        )
      : h('p', { class: 'muted empty' }, t('h.paper.writeNoOutline')),
    p.sections.length ? null : button(t('h.paper.toOutline'), () => { ui.paperTab = 'outline'; render() }, 'btn small')
  )
}

/** The writing sub-tab: the skill and template the paper follows, the buttons that write it. */
function paperWrite(): HTMLElement[] {
  const p = hub.paper
  const cited = libraryRefs(hub.design.references, 'paper')
  const noPurpose = cited.filter((r) => usesOf(r, 'paper').some((u) => !u.what.trim())).length
  const points = p.sections.reduce((n, s) => n + s.points.filter((x) => x.trim()).length, 0)
  const toLib = () => {
    ui.stage = 'library'
    ui.libTab = 'paper'
    render()
  }
  const ready = (ok: boolean, text: string) => h('span', { class: `badge ${ok ? 'ok' : 'pending'}` }, `${ok ? '✓' : '·'} ${text}`)
  const intro = h(
    'section',
    { class: 'sec paper' },
    h(
      'div',
      { class: 'sechead' },
      h('div', null, h('h2', null, t('h.paper.write')), h('p', { class: 'muted small' }, t('h.paper.writeHelp'))),
      h('div', { class: 'actions' }, taskButton('paper-draft', 'small'), taskButton('paper-polish', 'small'), taskButton('paper-check', 'small'), ...addedButtons('paper', 'small'))
    ),
    h(
      'div',
      { class: 'rrow' },
      ready(p.sections.length > 0, t('h.paper.readyOutline', { n: p.sections.length, points })),
      ready(!!p.template, p.template ? t('h.paper.readyTemplate', { name: p.template.name }) : t('h.paper.readyNoTemplate')),
      ready(true, stageSkillOf('paper').title),
      h('span', { class: 'grow' }),
      h('span', { class: 'muted small' }, t('h.paper.cites', { n: cited.length })),
      noPurpose ? h('span', { class: 'badge pending' }, t('h.paper.noPurpose', { n: noPurpose })) : null,
      button(t('h.paper.toLib'), toLib, 'btn small ghost')
    )
  )
  return [intro, paperFinal(), templateCard(), paperProgress()]
}

/** The PDF the paper compiles to: the one rnote.py recorded, else where the template's main file would put it. */
function paperPdfPath(): string {
  const p = hub.paper
  if (p.pdf?.path) return p.pdf.path
  const main = p.template?.unpacked ? p.template.main : ''
  return main && /\.tex$/i.test(main) ? `${p.dir}/${main.replace(/\.tex$/i, '.pdf')}` : ''
}

async function openPaperPdf(path: string): Promise<void> {
  ui.pdfMsg = ''
  try {
    const r = await orca.plugin.request('paper.pdf', { path, dir: hub.dir })
    if (!r.opened) ui.pdfMsg = r.reason || t('h.final.notOpened')
  } catch (e) {
    ui.pdfMsg = e instanceof Error ? e.message : String(e)
  }
  render()
}

/** The compiled paper against the page limit. */
function lengthBadge(): HTMLElement | null {
  const p = hub.paper
  const layout = p.pdf?.layout
  if (!layout || !p.pageLimit) return null
  const n = countedPages(layout, p)
  return h('span', { class: `badge ${n > p.pageLimit ? 'warn' : 'ok'}`, title: t('h.pages.badgeTip') }, t(n > p.pageLimit ? 'h.pages.over' : 'h.pages.within', { n, limit: p.pageLimit }))
}

/** ② Write's result: the compiled PDF (opened in an Orca tab) and what the paper still lacks —
 *  [CITATION NEEDED] markers, arXiv citations of published papers, keys missing from the .bib. */
function paperFinal(): HTMLElement {
  const p = hub.paper
  const pdf = p.pdf
  const c = p.checks
  const path = paperPdfPath()
  const fixable = c ? c.preprints.filter((x) => x.published) : []
  const arxivOnly = c ? c.preprints.filter((x) => !x.published) : []
  const meta = pdf?.path
    ? h('span', { class: 'muted small' }, [pdf.path, pdf.pages ? t('h.final.pages', { n: pdf.pages }) : '', when(pdf.at)].filter(Boolean).join(' · '))
    : h('span', { class: 'muted small' }, pdf?.ok === false ? t('h.final.noPdfMade', { at: when(pdf.compiled) }) : t(path ? 'h.final.notRecorded' : 'h.final.none'))
  const items = (list: string[]) => h('ul', { class: 'fchk' }, list.map((x) => h('li', null, x)))
  const checks: Child[] = []
  if (c) {
    if (c.needed.length) checks.push(h('div', { class: 'fgroup' }, h('span', { class: 'badge pending' }, t('h.final.needed', { n: c.needed.length })), items(c.needed.map((x) => `${x.file}:${x.line}${x.what ? ` — ${x.what}` : ''}`))))
    if (fixable.length) checks.push(h('div', { class: 'fgroup' }, h('span', { class: 'badge pending' }, t('h.final.fixable', { n: fixable.length })), items(fixable.map((x) => `${x.key} → ${x.published}`))))
    if (c.missing.length) checks.push(h('div', { class: 'fgroup' }, h('span', { class: 'badge pending' }, t('h.final.missing', { n: c.missing.length })), items([c.missing.join(', ')])))
    if (arxivOnly.length) checks.push(h('div', { class: 'fgroup' }, h('span', { class: 'badge' }, t(c.looked ? 'h.final.arxivOnly' : 'h.final.arxivUnchecked', { n: arxivOnly.length })), items(arxivOnly.map((x) => `${x.key}${x.title ? ` — ${x.title}` : ''}`))))
    if (!c.needed.length && !fixable.length && !c.missing.length) checks.unshift(h('span', { class: 'badge ok' }, t('h.final.clean')))
  }
  return h(
    'section',
    { class: 'sec paper final' },
    h(
      'div',
      { class: 'sechead' },
      h('div', null, h('h2', null, t('h.final.title')), h('p', { class: 'muted small' }, t('h.final.help'))),
      h('div', { class: 'actions' }, taskButton('paper-cite', 'small'))
    ),
    h(
      'div',
      { class: 'rrow' },
      button(t('h.final.open'), () => void openPaperPdf(path), 'btn primary', { disabled: !path, title: path ? t('h.final.openTip', { path }) : t('h.final.none') }),
      meta,
      pdf?.ok === false ? h('span', { class: 'badge warn' }, t('h.final.compileFailed')) : null,
      lengthBadge()
    ),
    ui.pdfMsg ? h('p', { class: 'small warnline' }, ui.pdfMsg) : null,
    pdf?.ok === false && pdf.error ? h('pre', { class: 'ferr' }, pdf.error) : null,
    c ? h('div', { class: 'fchecks' }, h('div', { class: 'muted small' }, t('h.final.checked', { at: when(c.at) })), ...checks) : h('p', { class: 'muted small' }, t('h.final.noChecks'))
  )
}

function paperStage(): HTMLElement {
  const tab = ui.paperTab
  const tabs = h(
    'nav',
    { class: 'vtabs ptabs', role: 'tablist' },
    (['outline', 'write'] as PaperTab[]).map((k) =>
      button(t(k === 'outline' ? 'h.paper.tabOutline' : 'h.paper.tabWrite'), () => { ui.paperTab = k; render() }, tab === k ? 'on' : '', { role: 'tab', 'aria-selected': tab === k ? 'true' : 'false' })
    )
  )
  return withChat(tabs, ...(tab === 'outline' ? paperOutline() : paperWrite()))
}

// ------------------------------------------------------------------ references
//
// The References tab lists design.references in two sub-tabs: what was consulted while designing
// and changing experiments (uses of kind "research", recorded by the agent with rnote.py ref add)
// and what the paper cites (kind "paper", gathered from the LaTeX by rnote.py paper --refs). Each
// use says where and what for.

function refLink(r: Reference): string {
  if (/^https?:\/\//i.test(r.url)) return r.url
  if (r.doi) return `https://doi.org/${r.doi}`
  if (r.arxiv) return `https://arxiv.org/abs/${r.arxiv}`
  return ''
}

/** `plan`: the outline sections planning to cite it (Paper sub-tab). */
function refCard(r: Reference, tab: LibTab, plan: string[] = []): HTMLElement {
  const edit = (fn: (x: Reference) => void, rerender = false) =>
    update((d) => {
      const x = d.design.references.find((y) => y.id === r.id)
      if (x) fn(x)
    }, rerender)
  const setOpt = (k: 'authors' | 'year' | 'venue', v: string) =>
    edit((x) => {
      if (v.trim()) x[k] = v
      else delete x[k]
    })
  // uses on this tab, by their index in the whole list
  const mine = r.uses.map((u, i) => [u, i] as const).filter(([u]) => u.kind === tab)
  const editUse = (i: number, fn: (u: RefUse) => void, rerender = false) =>
    edit((x) => {
      const u = x.uses[i]
      if (!u) return
      fn(u)
      delete u.by
    }, rerender)
  // × takes the reference off this tab: its uses here go, and with no use left anywhere, the reference
  // one only planned in the outline leaves the outline instead (and goes when nothing else holds it)
  const onlyPlanned = tab === 'paper' && plan.length > 0 && mine.length === 0
  const remove = () =>
    update((d) => {
      const x = d.design.references.find((y) => y.id === r.id)
      if (!x) return
      if (onlyPlanned) {
        for (const s of d.paper.sections) s.refs = s.refs.filter((id) => id !== r.id)
        if (!x.uses.length && !x.note.trim()) d.design.references = d.design.references.filter((y) => y.id !== r.id)
        return
      }
      const rest = x.uses.filter((u) => u.kind !== tab)
      if (rest.length) x.uses = rest
      else d.design.references = d.design.references.filter((y) => y.id !== r.id)
    }, true)
  const link = refLink(r)
  return h(
    'div',
    { class: 'ref lref' },
    h(
      'div',
      { class: 'rrow' },
      input(`l:${r.id}:title`, r.title, t('h.ref.title'), (v) => edit((x) => { x.title = v }), { class: 'rtitle' }),
      r.key ? h('code', { class: 'rkey', title: t('h.lib.keyTip') }, r.key) : null,
      r.verified ? h('span', { class: 'badge ok', title: t('h.lib.verifiedTip') }, t('h.lib.verified')) : h('span', { class: 'badge', title: t('h.lib.unverifiedTip') }, t('h.lib.unverified')),
      r.author !== 'me' ? h('span', { class: 'badge ai' }, authorName(r.author)) : null,
      button('×', remove, 'icon', { title: t(onlyPlanned ? 'h.lib.removePlanned' : tab === 'paper' ? 'h.lib.removePaper' : 'h.lib.removeResearch'), 'aria-label': t('h.idea.delete'), disabled: !editable() })
    ),
    h(
      'div',
      { class: 'rrow rmeta' },
      input(`l:${r.id}:authors`, r.authors ?? '', t('h.lib.authors'), (v) => setOpt('authors', v), { class: 'rauth' }),
      input(`l:${r.id}:year`, r.year ?? '', t('h.lib.year'), (v) => setOpt('year', v), { class: 'ryear' }),
      input(`l:${r.id}:venue`, r.venue ?? '', t('h.lib.venue'), (v) => setOpt('venue', v), { class: 'rvenue' })
    ),
    h(
      'div',
      { class: 'rrow' },
      input(`l:${r.id}:url`, r.url, t('h.ref.url'), (v) => edit((x) => { x.url = v }), { class: 'rurl' }),
      link ? button(t('h.ref.open'), () => { orca.shell?.openExternal(link).catch(() => {}) }, 'btn small') : null
    ),
    plan.length
      ? h(
          'div',
          { class: 'rrow rplan' },
          h('span', { class: 'muted small' }, t('h.lib.planned')),
          plan.map((title) => button(title, () => { ui.stage = 'paper'; ui.paperTab = 'outline'; render() }, 'chip', { title: t('h.lib.plannedTip') })),
          onlyPlanned ? h('span', { class: 'muted small' }, t('h.lib.plannedWait')) : null
        )
      : null,
    onlyPlanned
      ? null
      : h(
      'div',
      { class: 'ruses' },
      h('div', { class: 'muted small' }, t(tab === 'paper' ? 'h.lib.usesPaper' : 'h.lib.usesResearch')),
      mine.length
        ? mine.map(([u, i]) =>
            h(
              'div',
              { class: 'ruse' },
              input(`l:${r.id}:u${i}:where`, u.where, t(tab === 'paper' ? 'h.lib.wherePaper' : 'h.lib.whereResearch'), (v) => editUse(i, (x) => { x.where = v }), { class: 'rwhere' }),
              input(`l:${r.id}:u${i}:what`, u.what, t('h.lib.what'), (v) => editUse(i, (x) => { x.what = v }), { class: `rwhat ${u.what.trim() ? '' : 'needs'}` }),
              u.by ? h('span', { class: 'badge ai' }, agentLabel(u.by)) : null,
              button('×', () => edit((x) => { x.uses.splice(i, 1) }, true), 'icon', { title: t('h.lib.removeUse'), 'aria-label': t('h.lib.removeUse'), disabled: !editable() })
            )
          )
        : h('p', { class: 'muted small' }, t('h.lib.noUses')),
      button(`+ ${t('h.lib.addUse')}`, () => edit((x) => { x.uses.push({ kind: tab, where: '', what: '' }) }, true), 'btn small ghost', { disabled: !editable() })
    ),
    textarea(`l:${r.id}:note`, r.note, t('h.ref.note'), (v) => edit((x) => { x.note = v }))
  )
}

function libraryStage(): HTMLElement {
  const tab = ui.libTab
  const refs = hub.design.references
  const plan = plannedSections(hub.paper.sections)
  const lists: Record<LibTab, Reference[]> = { research: libraryRefs(refs, 'research', plan), paper: libraryRefs(refs, 'paper') }
  // planned in the paper outline, not cited in the paper yet: their own group on the Paper sub-tab
  const pending = plannedOnly(refs, plan)
  const count: Record<LibTab, number> = { research: lists.research.length, paper: lists.paper.length + pending.length }
  const shown = lists[tab].filter((r) => refMatches(r, ui.libQuery))
  const shownPending = tab === 'paper' ? pending.filter((r) => refMatches(r, ui.libQuery)) : []
  const tabs = h(
    'nav',
    { class: 'vtabs', role: 'tablist' },
    (['research', 'paper'] as LibTab[]).map((k) =>
      button(t(k === 'research' ? 'h.lib.tabResearch' : 'h.lib.tabPaper', { n: count[k] }), () => { ui.libTab = k; render() }, tab === k ? 'on' : '', { role: 'tab', 'aria-selected': tab === k ? 'true' : 'false' })
    )
  )
  const card = (r: Reference) => refCard(r, tab, tab === 'paper' ? plan.get(r.id) ?? [] : [])
  const actions = tab === 'research' ? [taskButton('references', 'small'), taskButton('ref-check', 'small')] : [taskButton('paper-refs', 'small')]
  const add = () =>
    update((d) => {
      d.design.references.push({ id: newId('r'), title: '', url: '', note: '', author: 'me', uses: [] })
    }, true)
  return withChat(
    h(
      'section',
      { class: 'sec lib' },
      h(
        'div',
        { class: 'sechead' },
        h('div', null, h('h2', null, t('h.lib.title')), h('p', { class: 'muted small' }, t('h.lib.desc'))),
        h('div', { class: 'actions' }, ...actions, ...addedButtons('library', 'small'))
      ),
      tabs,
      h('p', { class: 'muted small' }, t(tab === 'research' ? 'h.lib.helpResearch' : 'h.lib.helpPaper')),
      count[tab] > 3 ? input('lib:query', ui.libQuery, t('h.lib.search'), (v) => { ui.libQuery = v; render() }, { class: 'lsearch', disabled: false }) : null,
      tab === 'paper' && pending.length ? h('h3', { class: 'lgroup' }, t('h.lib.citedGroup', { n: lists.paper.length })) : null,
      shown.length
        ? h('div', { class: 'refs' }, shown.map(card))
        : h('p', { class: 'muted empty' }, t(lists[tab].length ? 'h.lib.noMatch' : tab === 'research' ? 'h.lib.emptyResearch' : pending.length ? 'h.lib.emptyCited' : 'h.lib.emptyPaper')),
      tab === 'paper' && pending.length
        ? [
            h('h3', { class: 'lgroup' }, t('h.lib.plannedGroup', { n: pending.length })),
            h('p', { class: 'muted small' }, t('h.lib.plannedHelp')),
            shownPending.length ? h('div', { class: 'refs' }, shownPending.map(card)) : h('p', { class: 'muted empty' }, t('h.lib.noMatch'))
          ]
        : null,
      tab === 'research' ? button(`+ ${t('h.ref.add')}`, add, 'btn ghost', { disabled: !editable() }) : null
    )
  )
}

// ------------------------------------------------------------------ frame

let langChoice: Lang | null = null

function applyLang(stored: unknown): void {
  langChoice = stored === 'ko' || stored === 'en' ? stored : null
  setLang(resolveLang(langChoice, orca.locale))
  document.title = t('h.title')
}

function toggleLang(): void {
  const next: Lang = resolveLang(langChoice, orca.locale) === 'ko' ? 'en' : 'ko'
  applyLang(next)
  render()
  orca.storage.set(LANG_KEY, next).catch(() => {})
}

/** Title ideas an agent wrote: pick one (it becomes the title) or clear them. */
function titleCandidates(): HTMLElement | null {
  const list = hub.titleCandidates
  if (!ui.started || !list.length) return null
  const by = hub.filledBy.titleCandidates
  const choose = (c: string) => update((d) => {
    d.title = c
    d.titleCandidates = []
    delete d.filledBy.titleCandidates
  }, true)
  return h(
    'div',
    { class: 'cands' },
    h('span', { class: 'badge ai' }, by ? t('h.title.candidates', { agent: authorName(by) }) : t('h.title.candidatesAny')),
    list.map((c) => button(c, () => choose(c), 'cand', { title: t('h.title.use'), disabled: !editable() })),
    button('×', () => update((d) => { d.titleCandidates = []; delete d.filledBy.titleCandidates }, true), 'icon', { title: t('h.title.clear'), 'aria-label': t('h.title.clear'), disabled: !editable() })
  )
}

function header(): HTMLElement {
  const prog = designProgress(hub, skill().sections)
  return h(
    'header',
    { class: 'top' },
    h(
      'div',
      { class: 'row1' },
      ui.started
        ? input('title', hub.title, t('h.titlePlaceholder'), (v) => update((d) => { d.title = v }), { class: 'title', 'aria-label': t('h.titlePlaceholder') })
        : h('div', { class: 'title appname' }, t('h.title')),
      ui.started ? taskButton('title') : null,
      notePick(),
      h(
        'div',
        { class: 'agentpick', role: 'group', 'aria-label': t('h.agentPick') },
        h('span', { class: 'muted small' }, t('h.agentPick')),
        AGENTS.map((a) => button(AGENT_NAME[a], () => setAgent(a), `seg ${ui.agent === a ? 'on' : ''}`, { 'aria-pressed': ui.agent === a ? 'true' : 'false' })),
        button(['⚙ ', choiceSummary(ui.agent)], () => { ui.modelOpen = !ui.modelOpen; render() }, `seg model ${ui.modelOpen ? 'open' : ''}`, {
          title: t('h.model.open'),
          'aria-expanded': ui.modelOpen ? 'true' : 'false'
        })
      ),
      button(t('lang.toggle'), toggleLang, 'btn small', { title: t('lang.toggleHint'), 'aria-label': t('lang.toggleHint') })
    ),
    modelRow(),
    noteFormRow(),
    titleCandidates(),
    h(
      'div',
      { class: 'row2' },
      h(
        'nav',
        { class: 'stages', role: 'tablist' },
        STAGES.map(([id, label]) =>
          button(t(label), () => {
            ui.stage = id
            if (id === 'experiment') void loadProject()
            render()
          }, ui.stage === id ? 'on' : '', { role: 'tab', 'aria-selected': ui.stage === id ? 'true' : 'false' })
        )
      ),
      h('span', { class: 'grow' }),
      helperReady() ? h('span', { class: 'badge ok', title: t('h.helper.connectedTip', { version: hub.helper?.version ?? '' }) }, t('h.helper.connected')) : null,
      h('span', { class: 'muted small' }, t('h.progress', prog), ' · ', t('h.saveHint'))
    )
  )
}

// ------------------------------------------------------------------ several notes (src/notes.ts)

/** The project's notes (when it has more than this one) and "New note". */
function notePick(): HTMLElement {
  const several = hub.notes.length > 1 || !!hub.dir
  return h(
    'div',
    { class: 'notepick' },
    several
      ? h(
          'select',
          {
            class: 'notesel',
            title: t('h.note.pick'),
            'aria-label': t('h.note.pick'),
            onchange: (e: Event) => {
              const sel = e.target as HTMLSelectElement
              const dir = sel.value
              sel.value = hub.dir
              if (dir !== hub.dir) void openNoteDir(dir)
            }
          },
          (hub.notes.some((n) => n.dir === hub.dir) ? hub.notes : [...hub.notes, { dir: hub.dir, title: hub.title, createdAt: hub.createdAt }]).map((n) =>
            h('option', { value: n.dir, selected: n.dir === hub.dir }, `${noteLabel(n.dir === hub.dir ? { dir: n.dir, title: hub.title } : n, t('h.note.top'))}${n.dir ? ` · ${n.dir}/` : ''}`)
          )
        )
      : null,
    button(t('h.note.new'), () => { ui.noteForm = ui.noteForm ? null : { title: '', dir: '', error: '', busy: false }; render() }, `btn small ${ui.noteForm ? 'on' : ''}`, { title: t('h.note.newTip'), 'aria-expanded': ui.noteForm ? 'true' : 'false' })
  )
}

async function openNoteDir(dir: string): Promise<void> {
  try {
    const r = await orca.plugin.request('note.open', { dir })
    if (!r.opened) ui.notice = { tone: 'error', text: r.reason ?? t('h.note.openFailed') }
  } catch (e) {
    ui.notice = { tone: 'error', text: message(e) }
  }
  render()
}

/** The "New note" form: a title and the folder (made if missing; an existing code folder is fine). */
function noteFormRow(): HTMLElement | null {
  const f = ui.noteForm
  if (!f) return null
  const taken = hub.notes.map((n) => n.dir)
  const dir = f.dir || suggestNoteDir(f.title, taken)
  const problem = noteDirProblem(dir, taken)
  const create = async () => {
    // typing doesn't re-render: the folder as it is now
    const dir = f.dir || suggestNoteDir(f.title, taken)
    const problem = noteDirProblem(dir, taken)
    if (problem) {
      f.error = t(`h.note.p.${problem}` as MessageKey, { dir })
      render()
      return
    }
    if (f.busy) return
    f.busy = true
    f.error = ''
    render()
    try {
      const r = await orca.plugin.request('note.create', { dir, title: f.title.trim() })
      if (!r.ok) f.error = r.reason ?? t('h.note.openFailed')
      else {
        ui.noteForm = null
        ui.notice = { tone: 'info', text: r.queued ? t('h.note.queued', { dir }) : t('h.note.made', { dir }) }
      }
    } catch (e) {
      f.error = message(e)
    }
    if (ui.noteForm) ui.noteForm.busy = false
    render()
  }
  return h(
    'div',
    { class: 'noteform' },
    h('div', { class: 'muted small' }, t('h.note.formHelp')),
    h(
      'div',
      { class: 'nrow' },
      input('note:title', f.title, t('h.note.titlePh'), (v) => {
        f.title = v
        if (f.dir) return
        // typing doesn't re-render: the suggested folder follows the title in place
        const next = suggestNoteDir(v, taken)
        const el = app.querySelector<HTMLInputElement>('[data-focus="note:dir"]')
        if (el) el.placeholder = next
        const where = app.querySelector<HTMLElement>('.noteform .nwhere')
        if (where) where.textContent = t('h.note.where', { path: `${next}/` })
      }, { class: 'ntitle', 'aria-label': t('h.note.titlePh') }),
      input('note:dir', f.dir, dir, (v) => { f.dir = v.trim() }, { class: 'ndir mono', 'aria-label': t('h.note.dirPh'), onchange: () => render() }),
      button(f.busy ? t('h.note.making') : t('h.note.create'), () => void create(), 'btn primary small', { disabled: (!!problem && !!f.dir) || f.busy }),
      button(t('h.note.cancel'), () => { ui.noteForm = null; render() }, 'btn small')
    ),
    problem && f.dir ? h('div', { class: 'warnline small' }, t(`h.note.p.${problem}` as MessageKey, { dir })) : h('div', { class: 'muted small mono nwhere' }, t('h.note.where', { path: `${dir}/` })),
    f.error ? h('div', { class: 'warnline small' }, f.error) : null
  )
}

/** A remote project's new note, waiting in the worker: queued here for the server helper. */
async function pickPendingNote(): Promise<void> {
  if (ui.status !== 'ok' || ui.readOnly || !sawFile) return
  let note: { dir: string; title: string } | null = null
  try {
    note = (await orca.plugin.request('note.pending')).note
  } catch {
    return
  }
  if (!note) return
  if (!helperReady()) {
    ui.notice = { tone: 'error', text: t('h.note.noHelper') }
    render()
    return
  }
  const id = newId('q')
  const made = note
  update((d) => {
    d.requests.push({ id, agent: 'note', prompt: made.dir, status: 'pending', createdAt: new Date().toISOString(), nonce: hub.helper?.nonce ?? '', handledAt: '', error: '', kind: 'note', note: made })
  }, true)
  ui.noteWait.set(id, made.dir)
  ui.notice = { tone: 'info', text: t('h.note.queued', { dir: made.dir }) }
  render()
}

/** The helper made (or couldn't make) a note this screen queued: open it, or say why. */
function noteOutcomes(): void {
  for (const [id, dir] of ui.noteWait) {
    const r = hub.requests.find((x) => x.id === id)
    if (!r || r.status === 'pending') continue
    ui.noteWait.delete(id)
    if (r.status === 'sent') void openNoteDir(dir)
    else ui.notice = { tone: 'error', text: t('h.note.failed', { dir, error: r.error || r.status }) }
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // isolated frames may refuse the clipboard API: select a hidden textarea and copy
    const ta = h('textarea', { style: 'position: fixed; opacity: 0' })
    ta.value = text
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  }
}

function fallbackBox(): HTMLElement | null {
  const f = ui.fallback
  if (!f) return null
  const area = h('textarea', { class: 'prompt', readonly: true, rows: 6 })
  area.value = f.prompt
  return h(
    'div',
    { class: 'notice fallback', role: 'status' },
    h('div', { class: 'fhead' }, h('strong', null, f.reason), button(t('h.ask.dismiss'), () => { ui.fallback = null; render() }, 'btn small ghost')),
    h('p', null, t('h.ask.copyTitle', { agent: AGENT_NAME[f.agent] })),
    f.helperHint ? h('p', { class: 'muted small' }, t('h.helper.hint')) : null,
    area,
    h(
      'div',
      { class: 'fhead' },
      button(f.copied ? t('h.ask.copied') : t('h.ask.copy'), () => {
        void copyText(f.prompt).then((ok) => {
          if (!ok) area.select()
          f.copied = ok
          render()
        })
      }, 'btn primary small'),
      f.detail ? h('details', null, h('summary', null, t('h.ask.diag')), h('pre', { class: 'mono' }, f.detail)) : null
    )
  )
}

function noticeBar(): HTMLElement | null {
  const n = ui.notice
  if (!n) return null
  return h(
    'div',
    { class: `notice ${n.tone}`, role: 'status' },
    h('span', null, n.text),
    h(
      'span',
      { class: 'noticeactions' },
      n.undo && ui.undo ? button(t('h.reset.undo'), undoReset, 'btn small', { disabled: !editable() }) : null,
      button(t('h.ask.dismiss'), () => { ui.notice = null; render() }, 'btn small ghost')
    )
  )
}

// ------------------------------------------------------------------ resets

function doReset(kind: ResetKind): void {
  ui.undo = { design: structuredClone(hub.design), filledBy: { ...hub.filledBy }, started: ui.started }
  ui.confirm = null
  update((d) => {
    if (kind === 'legacy') {
      for (const f of LEGACY_FIELDS) {
        d.design[f] = ''
        delete d.filledBy[`design.${f}`]
      }
      return
    }
    if (kind !== 'chat') d.design.ideas = []
    if (kind !== 'ideas') {
      // a new conversation id: the next message starts a fresh agent
      d.design.chat = []
      d.design.chatId = ''
    }
    if (kind === 'design') {
      for (const f of DESIGN_FIELDS) d.design[f] = ''
      d.design.references = []
      d.design.flow = []
      for (const k of Object.keys(d.filledBy)) if (k.startsWith('design.')) delete d.filledBy[k]
    }
  })
  if (kind !== 'legacy') ui.thinking = null
  // a reset design starts over from the start screen
  if (kind === 'design') ui.started = false
  ui.notice = { tone: 'info', text: t(RESET_TEXT[kind].done), undo: true }
  render()
}

function undoReset(): void {
  const u = ui.undo
  if (!u) return
  update((d) => {
    d.design = structuredClone(u.design)
    d.filledBy = { ...d.filledBy, ...u.filledBy }
  })
  ui.started = u.started
  ui.undo = null
  ui.notice = { tone: 'info', text: t('h.reset.undone') }
  render()
}

const RESET_TEXT: Record<ResetKind, { button: MessageKey; ask: MessageKey; done: MessageKey }> = {
  ideas: { button: 'h.reset.ideas', ask: 'h.reset.confirmIdeas', done: 'h.reset.doneIdeas' },
  chat: { button: 'h.reset.chat', ask: 'h.reset.confirmChat', done: 'h.reset.doneChat' },
  design: { button: 'h.reset.design', ask: 'h.reset.confirmDesign', done: 'h.reset.doneDesign' },
  legacy: { button: 'h.reset.legacy', ask: 'h.reset.confirmLegacy', done: 'h.reset.doneLegacy' }
}

/** How many things a reset would delete (0: nothing to reset). */
function resetCount(kind: ResetKind): number {
  if (kind === 'ideas') return hub.design.ideas.length
  if (kind === 'chat') return hub.design.chat.length
  if (kind === 'legacy') return legacyFields(hub).length
  return isPristine({ ...hub, title: '' }) ? 0 : 1
}

/** "Clear ideas" / "Clear conversation" / "Reset design" / "Delete earlier fields", asking once inline before it deletes anything. */
function resetControl(kind: ResetKind): HTMLElement | null {
  const n = resetCount(kind)
  if (!n && ui.confirm !== kind) return null
  const ask = t(RESET_TEXT[kind].ask, { n })
  if (ui.confirm === kind) {
    return h(
      'span',
      { class: 'confirm', role: 'alert' },
      h('span', null, ask),
      button(t('h.reset.yes'), () => doReset(kind), 'btn small danger', { disabled: !editable() }),
      button(t('h.reset.no'), () => { ui.confirm = null; render() }, 'btn small ghost')
    )
  }
  return button(t(RESET_TEXT[kind].button), () => { ui.confirm = kind; render() }, 'btn small ghost reset', { disabled: !editable() })
}

/** A note that moved to a folder: what opens from its old place is the note there. */
function movedCard(): HTMLElement {
  return h(
    'section',
    { class: 'sec' },
    h('h2', null, t('h.note.movedTitle', { dir: hub.movedTo })),
    h('p', { class: 'muted' }, t('h.note.movedText', { dir: hub.movedTo })),
    button(t('h.note.movedOpen'), () => void openNoteDir(hub.movedTo), 'btn primary')
  )
}

let followed = false
/** Opens the note where it moved to, once, when this tab is on screen (the plugin opens it in the
 *  focused project). */
function followMove(): void {
  if (!hub.movedTo || followed || !app.clientWidth) return
  followed = true
  void openNoteDir(hub.movedTo)
}

function body(): HTMLElement {
  if (ui.status === 'loading') return h('p', { class: 'muted pad' }, t('h.loading'))
  if (ui.status === 'none') return h('p', { class: 'muted pad' }, t('h.notInOrca'))
  if (ui.status === 'bad') return h('p', { class: 'note error pad' }, t('h.badFile', { error: ui.badError }))
  if (hub.movedTo) return movedCard()
  if (ui.stage === 'design') return designStage()
  if (ui.stage === 'experiment') return experimentStage()
  if (ui.stage === 'analysis') return analysisStage()
  if (ui.stage === 'paper') return paperStage()
  return libraryStage()
}

let composing = false
let waitTick: ReturnType<typeof setTimeout> | undefined
let lastChatCount = -1
let renderDeferred = false
/** A node is being dragged or connected in the graph. */
let dragging = false

// ------------------------------------------------------------------ the view, per note
// Switching to another Orca project closes this frame; coming back opens a new one. What the
// person was looking at (stage, sub-tab, scroll, open cards, an unsent message) is kept per note
// (its createdAt) in the plugin's storage and put back when the note opens again.

type View = {
  stage: Stage
  sel: Sel
  scroll: number
  chatDraft: string
  openIdeas: string[]
  flow?: [number, number]
  zoom?: number
  /** The experiment tab: the version picked on the board and its sub-tab, and the views' toggles. */
  vsel?: string
  vtab?: VTab
  hpChangedOnly?: boolean
  showDiff?: boolean
  mediaStep?: [string, number][]
  anaFilter?: string
  libTab?: LibTab
  paperTab?: PaperTab
  /** The size the person dragged the graph to. */
  flowW?: string
  flowH?: string
}
const VIEW_KEY = (note: string) => `view:${note}`
let viewReady = false
let viewTimer: ReturnType<typeof setTimeout> | null = null
let lastView = ''

function currentView(): View {
  const canvas = app.querySelector<HTMLElement>('[data-scroll="flow"]')
  // the design stage scrolls its left column; other stages scroll the page
  const left = app.querySelector<HTMLElement>('[data-scroll="left"]')
  return {
    stage: ui.stage,
    sel: ui.sel,
    scroll: (left ?? app.querySelector('main'))?.scrollTop ?? 0,
    chatDraft: ui.chatDraft,
    openIdeas: [...ui.openIdeas],
    flow: canvas ? [canvas.scrollLeft, canvas.scrollTop] : undefined,
    zoom: ui.zoom,
    vsel: ui.vsel,
    vtab: ui.vtab,
    hpChangedOnly: vs.hpChangedOnly,
    showDiff: vs.showDiff,
    mediaStep: [...vs.mediaStep],
    anaFilter: ui.anaFilter || undefined,
    libTab: ui.libTab,
    paperTab: ui.paperTab,
    flowW: ui.flowWidth || undefined,
    flowH: ui.flowHeight || undefined
  }
}

/** A graph the person resized (its bottom-right corner) keeps that size. */
function keepCanvasSize(): void {
  const canvas = app.querySelector<HTMLElement>('[data-scroll="flow"]')
  if (!canvas || ui.flowFull) return
  if (canvas.style.height) ui.flowHeight = canvas.style.height
  if (canvas.style.width && canvas.parentElement?.classList.contains('fbody')) ui.flowWidth = canvas.style.width
}

function saveView(): void {
  if (!viewReady || !hub.createdAt) return
  if (viewTimer) clearTimeout(viewTimer)
  viewTimer = setTimeout(() => {
    viewTimer = null
    const v = JSON.stringify(currentView())
    if (v === lastView) return
    lastView = v
    orca.storage.set(VIEW_KEY(hub.createdAt), JSON.parse(v)).catch(() => {})
  }, 400)
}

async function restoreView(): Promise<void> {
  try {
    if (!hub.createdAt) return
    const v = (await orca.storage.get(VIEW_KEY(hub.createdAt))) as Partial<View> | null
    if (!v || typeof v !== 'object') return
    if (STAGES.some(([id]) => id === v.stage)) ui.stage = v.stage as Stage
    if (typeof v.zoom === 'number' && Number.isFinite(v.zoom)) ui.zoom = clampZoom(v.zoom)
    const sel = v.sel as Sel | undefined
    if (sel && (sel.type === 'node' || sel.type === 'idea') && typeof sel.id === 'string') ui.sel = { type: sel.type, id: sel.id }
    if (typeof v.chatDraft === 'string' && !ui.chatDraft) ui.chatDraft = v.chatDraft
    if (Array.isArray(v.openIdeas)) ui.openIdeas = new Set(v.openIdeas.filter((x): x is string => typeof x === 'string'))
    // the version and sub-tab of the experiment tab (a version gone since falls back to the default)
    if (typeof v.vsel === 'string' && (v.vsel === 'base' || /^v\d{3,}$/.test(v.vsel))) ui.vsel = v.vsel
    if (VTABS.some(([k]) => k === v.vtab)) ui.vtab = v.vtab as VTab
    if (typeof v.hpChangedOnly === 'boolean') vs.hpChangedOnly = v.hpChangedOnly
    if (typeof v.showDiff === 'boolean') vs.showDiff = v.showDiff
    if (JUDGED.includes(v.anaFilter as Judged)) ui.anaFilter = v.anaFilter as Judged
    if (v.libTab === 'research' || v.libTab === 'paper') ui.libTab = v.libTab
    if (v.paperTab === 'outline' || v.paperTab === 'write') ui.paperTab = v.paperTab
    const px = (x: unknown) => typeof x === 'string' && /^\d{2,5}(\.\d+)?px$/.test(x)
    if (px(v.flowW)) ui.flowWidth = v.flowW!
    if (px(v.flowH)) ui.flowHeight = v.flowH!
    if (Array.isArray(v.mediaStep)) for (const e of v.mediaStep.slice(0, 200)) if (Array.isArray(e) && typeof e[0] === 'string' && typeof e[1] === 'number') vs.mediaStep.set(e[0], e[1])
    render()
    const top = typeof v.scroll === 'number' ? v.scroll : 0
    // after layout, so the page is tall enough to scroll back
    requestAnimationFrame(() => {
      const main = app.querySelector<HTMLElement>('[data-scroll="left"]') ?? app.querySelector('main')
      if (main) main.scrollTop = top
      const canvas = app.querySelector<HTMLElement>('[data-scroll="flow"]')
      if (canvas && Array.isArray(v.flow)) [canvas.scrollLeft, canvas.scrollTop] = [Number(v.flow[0]) || 0, Number(v.flow[1]) || 0]
    })
  } catch {
    // no stored view: the default one
  } finally {
    viewReady = true
  }
}

function render(): void {
  // rebuilding the DOM mid-composition (Korean, Japanese input) would break the syllable being typed
  // nor mid-drag in the graph (the node under the pointer would be replaced)
  reportOverview()
  if (composing || dragging) {
    renderDeferred = true
    return
  }
  // the flow tools edit the graph on screen: a version's in the experiment tab, else the design's
  const cur = ui.stage === 'experiment' && ui.vtab === 'flow' && records() ? picked() : 'base'
  flowTarget = cur !== 'base' && versionRec(cur) ? cur : ''
  if (flowTarget) ui.flowFull = false
  // keep focus, caret and scroll across the rebuild
  const active = document.activeElement as (HTMLInputElement | HTMLTextAreaElement | null)
  const focusKey = active?.dataset?.focus
  const sel = focusKey && 'selectionStart' in active! ? [active!.selectionStart, active!.selectionEnd] : null
  const scroll = app.querySelector('main')?.scrollTop ?? 0
  // the conversation keeps its own scroll, and follows new messages when it was at the bottom
  const log = app.querySelector<HTMLElement>('[data-scroll="chat"]')
  const logTop = log?.scrollTop ?? 0
  const logAtEnd = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 40
  // a graph the person resized keeps its height
  keepCanvasSize()
  // the details beside the graph keep their scroll while the same node stays picked
  const selKey = JSON.stringify(ui.sel)
  const sideKept = selKey === shownSel
  shownSel = selKey
  const kept = ['flow', 'ideas', 'left', 'vcards', 'cfiles', 'clines', ...(sideKept ? ['fside'] : [])].map((k) => {
    const el = app.querySelector<HTMLElement>(`[data-scroll="${k}"]`)
    return [k, el ? [el.scrollLeft, el.scrollTop] : null] as const
  })
  const waitShown = shownThinking()
  const count = hub.design.chat.length + (waitShown ? 1 : 0)
  // the wait's hints and buttons change with time
  if (waitShown && !waitTick) waitTick = setTimeout(() => { waitTick = undefined; render() }, 20000)
  const grew = count !== lastChatCount
  lastChatCount = count
  app.replaceChildren(
    hub.movedTo ? '' : header(),
    h('main', null, h('div', { class: 'wrap' }, ui.readOnly ? h('p', { class: 'note' }, t('h.readOnly')) : null, noticeBar(), fallbackBox(), body()))
  )
  const main = app.querySelector('main')
  if (main) {
    main.scrollTop = scroll
    // the conversation pane is as tall as the visible page
    main.style.setProperty('--mainh', `${main.clientHeight}px`)
  }
  for (const [k, at] of kept) {
    const el = app.querySelector<HTMLElement>(`[data-scroll="${k}"]`)
    if (el && at) [el.scrollLeft, el.scrollTop] = at
  }
  // the board shows the picked card when the pick changed
  const board = app.querySelector<HTMLElement>('[data-scroll="vcards"]')
  const on = board?.querySelector<HTMLElement>('.vcard.on')
  const pick = ui.stage === 'experiment' ? picked() : ''
  if (board && on && pick !== boardShown) {
    if (on.offsetLeft + on.offsetWidth > board.scrollLeft + board.clientWidth) board.scrollLeft = on.offsetLeft + on.offsetWidth - board.clientWidth + 8
    else if (on.offsetLeft < board.scrollLeft) board.scrollLeft = Math.max(0, on.offsetLeft - 8)
  }
  boardShown = pick
  if (ui.flowScroll) {
    const el = app.querySelector<HTMLElement>('[data-scroll="flow"]')
    if (el) [el.scrollLeft, el.scrollTop] = ui.flowScroll
    ui.flowScroll = null
  }
  saveView()
  const nextLog = app.querySelector<HTMLElement>('[data-scroll="chat"]')
  if (nextLog) nextLog.scrollTop = logAtEnd || grew ? nextLog.scrollHeight : logTop
  if (focusKey) {
    const el = app.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-focus="${CSS.escape(focusKey)}"]`)
    if (el) {
      el.focus({ preventScroll: true })
      if (sel && sel[0] !== null) el.setSelectionRange(sel[0], sel[1] ?? sel[0])
    }
  }
}

async function boot(): Promise<void> {
  document.head.appendChild(h('style', null, hubCss + vviewCss + analysisCss + paperCss + codeCss + evalCss))
  document.body.appendChild(app)
  document.addEventListener('compositionstart', () => { composing = true })
  document.addEventListener('compositionend', () => {
    composing = false
    if (renderDeferred) {
      renderDeferred = false
      render()
    }
  })
  try {
    applyLang(await orca.storage.get(LANG_KEY))
    const stored = await orca.storage.get(AGENT_KEY)
    if (AGENTS.includes(stored as AgentId)) ui.agent = stored as AgentId
    readModels(await orca.storage.get(MODEL_KEY))
  } catch {
    applyLang(null)
  }
  render()
  orca.plugin.request('agent.models').then((r) => { ui.codexLocal = r.codex; if (ui.modelOpen) render() }).catch(() => {})
  if (!AUTO_SIZE) window.addEventListener('resize', () => app.querySelectorAll('textarea').forEach(grow))
  // a file dropped beside the skill drop zone must not replace the editor with the file
  for (const ev of ['dragover', 'drop']) document.addEventListener(ev, (e) => e.preventDefault())
  // the panel's "view" on a version opens the note here, on that version
  orca.plugin.on('dashboard.select', ({ id, dir }) => {
    // another note's version (each note is its own tab)
    if ((dir ?? '') !== hub.dir) return
    ui.stage = 'experiment'
    ui.vsel = id ?? ''
    render()
  })
  orca.storage.onDidChange(({ key }) => {
    if (key === LANG_KEY) orca.storage.get(LANG_KEY).then((v) => { applyLang(v); render() }).catch(() => {})
    if (key === MODEL_KEY) orca.storage.get(MODEL_KEY).then((v) => { readModels(v); render() }).catch(() => {})
    if (key === AGENT_KEY) orca.storage.get(AGENT_KEY).then((v) => { if (AGENTS.includes(v as AgentId)) { ui.agent = v as AgentId; render() } }).catch(() => {})
  })
  if (!orca.document) {
    ui.status = 'none'
    render()
    return
  }
  const s = (await orca.document.session<Doc>({ decode, encode, merge, debounceMs: 400 })) as unknown as Session
  session = s
  ui.readOnly = s.readOnly
  applyDoc(s.value, false)
  await restoreView()
  // scrolling and typing change the view without a render
  document.addEventListener('scroll', saveView, true)
  // Esc leaves the full-window graph
  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape' && ui.flowFull) setFull(false)
  })
  // the design stage is as tall as the window
  window.addEventListener('resize', () => {
    const main = app.querySelector('main')
    if (main) main.style.setProperty('--mainh', `${main.clientHeight}px`)
  })
  document.addEventListener('input', saveView, true)
  // the end of a drag on the graph's corner
  document.addEventListener('pointerup', () => { keepCanvasSize(); saveView() }, true)
  reportSeen()
  followMove()
  s.onReplace((doc) => { applyDoc(doc, true); reportSeen(); followMove() })
  // a remote project's new note, asked for in the panel, waits for an open note to queue it
  orca.plugin.on('note.pending', () => void pickPendingNote())
  void pickPendingNote()
}

void boot()
