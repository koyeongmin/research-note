// The research hub: Orca opens .rnote/project.rnote in this editor. Unlike the dashboard, this
// file is the source of truth: what people type here is written back to it (Ctrl+S saves), and
// Claude Code / Codex, asked from here, edit the same file; their writes merge into the screen.
// Stages: design (working now), experiments (links to the dashboard), analysis and paper (later).
import '../src/protocol'
import {
  DESIGN_FIELDS,
  HELPER_PROTOCOL,
  designProgress,
  designSkill,
  emptyHub,
  encodeHub,
  FLOW_STATUSES,
  flowStages,
  IDEA_STATUSES,
  isPristine,
  LEGACY_FIELDS,
  legacyFields,
  ideaPending,
  liveListener,
  mergeHub,
  newId,
  normalizeHub,
  type ChatMessage,
  type DesignField,
  type FlowStage,
  type FlowStatus,
  type Hub,
  type Idea,
  type IdeaStatus
} from '../src/hub'
import { DATA_FLOW_EN, DATA_FLOW_KO } from '../src/skill-data-flow'
import { parseSkill, SKILL_TEXT_EXT, skillFromFiles, type Skill } from '../src/skills'
import { readZipTexts, writeZip, ZIP_MAX_BYTES } from './zip'
import { BUILTIN_TASKS, defaultTaskFile, fillAgent, skillTasks, type SkillTask, type TaskPlace } from '../src/skill-tasks'
import { getLang, LANG_KEY, resolveLang, setLang, t, type Lang, type MessageKey } from '../src/i18n'
import type { ProjectState } from '../src/model'
import { CLAUDE_MODELS, CODEX_FALLBACK, cleanChoice, DEFAULT_CHOICE, effortsFor, isDefault, validModel, type ModelChoice, type ModelOption } from '../src/models'
import { AGENT_NAME, AGENTS, buildPrompt, lastMineId, type AgentId, type Task } from '../src/prompts'
import { h, truncate, type Child } from './dom'
import { hubCss } from './hub-style'

type Stage = 'design' | 'experiment' | 'analysis' | 'paper'
const STAGES: [Stage, MessageKey][] = [
  ['design', 'h.stage.design'],
  ['experiment', 'h.stage.experiment'],
  ['analysis', 'h.stage.analysis'],
  ['paper', 'h.stage.paper']
]
type Sub = 'chat' | 'summary'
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
  badError: '',
  readOnly: false,
  stage: 'design' as Stage,
  /** The design stage's view: the conversation, or the summary it builds (the dashboard). */
  sub: 'chat' as Sub,
  chatDraft: '',
  /** Agents this screen started for a conversation, until they wait in the file (listener). */
  launched: new Map<string, { agent: AgentId; at: number }>(),
  /** A conversation turn was sent and its answer hasn't arrived; `relay`: the waiting agent takes
   *  it from the file (rather than a new agent starting). */
  thinking: null as null | { agent: AgentId; at: number; relay?: boolean; msgId?: string },
  skillOpen: false,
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
  /** A reset waiting for "really?" (inline, since isolated frames may not show confirm()). */
  confirm: null as null | ResetKind,
  /** What a reset removed, for its Undo (Orca keeps no undo history for custom editors). */
  undo: null as null | { design: Hub['design']; filledBy: Hub['filledBy']; started: boolean },
  /** agent.launch failed: the prompt to paste by hand, with why and diagnostics. */
  fallback: null as null | { agent: AgentId; prompt: string; reason: string; detail?: string; copied?: boolean; helperHint?: boolean },
  /** Prompts this screen queued for the server helper, by request id (the helper drops them from the file). */
  queued: new Map<string, { agent: AgentId; prompt: string }>(),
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
    // a new answer in the conversation ends the wait (the chat itself shows it)
    const answers = (x: Hub) => x.design.chat.filter((m) => m.role !== 'me').length
    const answered = outside && answers(hub) > answers(before)
    if (answered) ui.thinking = null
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
    const r = await orca.plugin.request('agent.ask', { agent, prompt, model: choice.model, effort: choice.effort, note: hub.createdAt })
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
    const r = await orca.plugin.request('chat.send', { agent, chat, prompt, model: choice.model, effort: choice.effort, note: hub.createdAt })
    if (r.ok) {
      ui.launched.set(chat, { agent, at: Date.now() })
    } else if (helperReady()) {
      queueRequest(agent, prompt, choice, chat)
    } else {
      ui.thinking = null
      ui.fallback = { agent, prompt, reason: r.reason ?? t('h.ask.failed', { agent: name, error: '' }), helperHint: true, ...(r.detail ? { detail: r.detail } : {}) }
    }
  } catch (e) {
    ui.thinking = null
    ui.fallback = { agent, prompt, reason: t('h.ask.failed', { agent: name, error: message(e) }) }
  }
  render()
}

/** The skill's AI buttons in the screen's language (built-in ones as the skill changed them). */
function tasks(): SkillTask[] {
  return skillTasks(skill(), getLang())
}

/**
 * A "chat" button's request (re-summarise, polish, a skill's own) goes to the conversation's agent
 * like a message: it already knows the conversation, so nothing is sent again; with no agent
 * waiting, the request starts the conversation's agent.
 */
function sendTask(task: SkillTask): void {
  if (!editable()) return
  const text = `[${fillAgent(task.title, AGENT_NAME[ui.agent])}] ${fillAgent(task.body, AGENT_NAME[ui.agent])}`
  update((d) => {
    d.design.chat.push({ id: newId('m'), role: 'me', text, createdAt: new Date().toISOString(), task: task.id })
  })
  void chatTurn().then(() => {
    if (ui.sub !== 'chat' && !ui.fallback) {
      ui.notice = { tone: 'info', text: t('h.task.sent', { agent: AGENT_NAME[ui.agent] }) }
      render()
    }
  })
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

function sendChat(text: string): void {
  const value = text.trim()
  if (!value || !editable()) return
  update((d) => {
    d.design.chat.push({ id: newId('m'), role: 'me', text: value, createdAt: new Date().toISOString() })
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

function ideaCard(idea: Idea): HTMLElement {
  const setStatus = (status: IdeaStatus) => update((d) => {
    const it = d.design.ideas.find((x) => x.id === idea.id)
    if (it) it.status = it.status === status && status !== 'new' ? 'new' : status
  }, true)
  const edit = (fn: (it: Idea) => void, rerender = false) => update((d) => {
    const it = d.design.ideas.find((x) => x.id === idea.id)
    if (it) fn(it)
  }, rerender)
  const open = ui.openIdeas.has(idea.id)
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
      button('×', () => update((d) => { d.design.ideas = d.design.ideas.filter((x) => x.id !== idea.id) }, true), 'icon', { title: t('h.idea.delete'), 'aria-label': t('h.idea.delete'), disabled: !editable() })
    ),
    textarea(`i:${idea.id}:text`, idea.text, t('h.idea.title'), (v) => edit((it) => { it.text = v }), 1),
    h(
      'div',
      { class: 'imeta' },
      idea.stage ? h('span', { class: 'chip stage' }, stageTitle) : null,
      ideaAppliedBadge(idea),
      h('span', { class: 'grow' }),
      button(open ? t('h.idea.less') : t('h.idea.more'), toggle, 'btn small ghost', { 'aria-expanded': open ? 'true' : 'false' })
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
  ui.sub = 'chat'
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

function ideasSection(): HTMLElement {
  const ideas = hub.design.ideas
  const add = () => {
    addIdea(ui.ideaDraft)
    ui.ideaDraft = ''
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
  return section(
    'ideas',
    'h.sec.ideas',
    'h.sec.ideas.desc',
    [resetControl('ideas'), taskButton('organize', 'small'), taskButton('meeting'), ...addedButtons('ideas')],
    h('div', { class: 'addrow' }, box, button(t('h.idea.add'), add, 'btn', { disabled: !editable() })),
    sorted.length ? h('div', { class: 'ideas' }, sorted.map(ideaCard)) : h('p', { class: 'muted empty' }, t('h.idea.empty'))
  )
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
    button(`+ ${t('h.ref.add')}`, () => update((d) => { d.design.references.push({ id: newId('r'), title: '', url: '', note: '', author: 'me' }) }, true), 'btn ghost', { disabled: !editable() })
  )
}

// ------------------------------------------------------------------ stages

function skill(): Skill {
  return designSkill(hub, getLang())
}

function startScreen(): HTMLElement {
  const name = AGENT_NAME[ui.agent]
  const begin = (talk: boolean) => {
    const seed = ui.seed.trim()
    ui.seed = ''
    ui.started = true
    ui.sub = talk ? 'chat' : 'summary'
    if (talk) {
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
    h(
      'div',
      { class: 'startactions' },
      button([h('span', { class: 'spark', 'aria-hidden': 'true' }, '✦'), t('h.start.meeting', { agent: name })], () => begin(true), 'btn primary', { disabled: !editable() }),
      button(t('h.start.manual'), () => begin(false), 'btn', { disabled: !editable() })
    ),
    h('p', { class: 'muted small' }, t('h.start.note', { agent: name, skill: skill().title })),
    skillLine()
  )
}

// ------------------------------------------------------------------ skill

/** "Skill: Data-flow design (built-in) · Change skill". */
function skillLine(): HTMLElement {
  const sk = skill()
  return h(
    'div',
    { class: 'skillline' },
    h('span', { class: 'muted small' }, t('h.skill.label')),
    h('strong', { class: 'small' }, sk.title),
    h('span', { class: `badge ${sk.source === 'custom' ? 'ai' : ''}` }, t(sk.source === 'custom' ? 'h.skill.custom' : 'h.skill.builtin')),
    button(t('h.skill.change'), () => { ui.skillOpen = !ui.skillOpen; render() }, 'btn small ghost', { 'aria-expanded': ui.skillOpen ? 'true' : 'false' })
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

function applySkill(next: Skill | null): void {
  update((d) => {
    if (next) d.skills = { ...d.skills, design: next }
    else {
      const { design: _gone, ...rest } = d.skills
      d.skills = rest
    }
    // the agent learns a skill when it starts: a new conversation id makes the next turn start one
    if (d.design.chatId) d.design.chatId = newId('c')
  })
  ui.notice = { tone: 'info', text: next ? t('h.skill.applied', { name: next.title }) : t('h.skill.restored') }
  render()
}

async function takeSkillFiles(files: FileList | null | undefined): Promise<void> {
  const file = files?.[0]
  if (!file || !editable()) return
  try {
    applySkill(await readSkillFile(file))
    ui.skillOpen = false
  } catch (e) {
    ui.notice = { tone: 'error', text: t('h.skill.bad', { error: message(e) }) }
  }
  render()
}

function skillPanel(): HTMLElement | null {
  if (!ui.skillOpen) return null
  const sk = skill()
  const picker = h('input', { type: 'file', accept: '.md,.markdown,.txt,.zip', class: 'hidden', onchange: (e: Event) => void takeSkillFiles((e.target as HTMLInputElement).files) })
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
        void takeSkillFiles(e.dataTransfer?.files)
      }
    },
    h('span', null, t('h.skill.drop')),
    button(t('h.skill.pick'), () => picker.click(), 'btn small', { disabled: !editable() }),
    picker
  )
  // the built-in skill as a bundle to start from: SKILL.md and one file per AI button
  const download = () => {
    const lang = getLang()
    const files = [{ path: 'data-flow/SKILL.md', text: lang === 'ko' ? DATA_FLOW_KO : DATA_FLOW_EN }, ...BUILTIN_TASKS.map((id) => ({ path: `data-flow/tasks/${id}.md`, text: defaultTaskFile(id, lang) }))]
    orca.files?.saveAs({ suggestedName: 'data-flow-skill.zip', mimeType: 'application/zip', data: writeZip(files) }).catch(() => {})
  }
  const agent = AGENT_NAME[ui.agent]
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
      h('div', null, h('h2', null, sk.title), h('p', { class: 'muted' }, sk.description || t('h.skill.desc'))),
      h(
        'div',
        { class: 'actions' },
        sk.source === 'custom' ? button(t('h.skill.reset'), () => applySkill(null), 'btn small', { disabled: !editable() }) : null,
        button(t('h.skill.close'), () => { ui.skillOpen = false; render() }, 'btn small ghost')
      )
    ),
    h('p', { class: 'muted small' }, t('h.skill.desc')),
    h(
      'div',
      { class: 'skillsteps' },
      h('span', { class: 'muted small' }, t('h.skill.sections')),
      sk.sections.length ? sk.sections.map((x, i) => h('span', { class: 'chip static', title: x.hint }, `${i + 1}. ${x.title}`)) : h('span', { class: 'muted small' }, t('h.skill.sectionsAuto')),
      sk.files.length ? h('span', { class: 'muted small' }, t('h.skill.files', { n: sk.files.length })) : null
    ),
    h('div', { class: 'skillsteps' }, h('span', { class: 'muted small' }, t('h.skill.tasks')), tasks().map(taskChip)),
    drop,
    h('div', { class: 'skillfoot' }, button(t('h.skill.download'), download, 'btn small ghost', { disabled: !orca.files }), h('span', { class: 'muted small' }, t('h.skill.downloadHint'))),
    h('p', { class: 'muted small' }, t('h.skill.soon'))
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
  if (mine && m.task) {
    const task = tasks().find((x) => x.id === m.task)
    return h('div', { class: 'msg me task' }, h('span', { class: 'taskpill', title: m.text }, '✦ ', task ? fillAgent(task.title, AGENT_NAME[ui.agent]) : m.task))
  }
  return h(
    'div',
    { class: `msg ${mine ? 'me' : 'ai'}` },
    mine ? null : h('span', { class: 'badge ai' }, authorName(m.role)),
    h('div', { class: 'bubble' }, richText(m.text))
  )
}

const THINKING_HINT_MS = 120000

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

function chatLog(): HTMLElement {
  // file order: an answer is merged in after the message it answers
  const list = hub.design.chat
  const name = AGENT_NAME[ui.agent]
  // the dataset starter belongs to the built-in data-flow skill
  const keys: MessageKey[] = skill().source === 'builtin' ? ['h.chat.starter1', 'h.chat.starter2', 'h.chat.starter3'] : ['h.chat.starter1', 'h.chat.starter3']
  const starters = keys.map((k) => button(t(k), () => sendChat(t(k)), 'chip starter', { disabled: !editable() }))
  const th = ui.thinking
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
              th.relay && !relayed(th.msgId) && Date.now() - th.at > THINKING_HINT_MS ? button(t('h.chat.fresh', { agent: AGENT_NAME[th.agent] }), () => void chatTurn(true), 'btn small', { disabled: !editable() }) : null,
              button(t('h.chat.stop'), () => { ui.thinking = null; render() }, 'btn small ghost')
            )
          )
        )
      : null
  )
}

function composer(): HTMLElement {
  const send = () => sendChat(ui.chatDraft)
  const box = textarea('chat:draft', ui.chatDraft, t('h.chat.placeholder'), (v) => { ui.chatDraft = v }, 2)
  box.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      send()
    }
  })
  const live = liveListener(hub, ui.agent)
  return h(
    'div',
    { class: 'composer' },
    live ? h('div', { class: 'liveline muted small' }, h('span', { class: 'livedot', 'aria-hidden': 'true' }), t('h.chat.live', { agent: AGENT_NAME[ui.agent] })) : null,
    box,
    button(t('h.chat.send'), send, 'btn primary', { disabled: !editable() })
  )
}

/** The flow's steps as small status dots beside the conversation. */
function flowMini(): HTMLElement {
  const stages = flowStages(hub, skill().sections)
  return h(
    'section',
    { class: 'sec mini' },
    h('div', { class: 'sechead' }, h('h2', null, t('h.chat.progress')), button(t('h.chat.openSummary'), () => { ui.sub = 'summary'; render() }, 'btn small ghost')),
    stages.length
      ? h('ol', { class: 'ministeps' }, stages.map((st) => h('li', { class: st.status, title: t(`h.flow.status.${st.status}` as MessageKey) }, h('span', { class: 'dot' }), st.title)))
      : h('p', { class: 'muted small' }, t('h.skill.sectionsAuto')),
    h('div', { class: 'row' }, taskButton('fill', 'small'))
  )
}

function chatView(): HTMLElement {
  return h(
    'div',
    { class: 'chatgrid' },
    h(
      'section',
      { class: 'sec chat' },
      h('div', { class: 'sechead' }, h('div', null, h('h2', null, t('h.sub.chat'))), h('div', { class: 'actions' }, resetControl('chat'))),
      chatLog(),
      composer()
    ),
    h('div', { class: 'side' }, flowMini(), ideasSection())
  )
}

// ------------------------------------------------------------------ summary (dashboard)

/** Edits one step of the flow, adding it to the file the first time it is touched. */
function editStage(id: string, fn: (st: FlowStage) => void, rerender = false): void {
  update((d) => {
    let st = d.design.flow.find((x) => x.id === id)
    if (!st) {
      const shown = flowStages(hub, skill().sections).find((x) => x.id === id)
      if (!shown) return
      st = structuredClone(shown)
      d.design.flow.push(st)
    }
    fn(st)
  }, rerender)
}

const splitLines = (v: string) => v.split('\n').map((x) => x.trim()).filter(Boolean)

function discuss(st: FlowStage): void {
  const q = st.open[0]
  ui.chatDraft = q ? t('h.flow.discussMsgQ', { title: st.title, q }) : t('h.flow.discussMsg', { title: st.title })
  ui.sub = 'chat'
  render()
  requestAnimationFrame(() => app.querySelector<HTMLTextAreaElement>('[data-focus="chat:draft"]')?.focus())
}

/** The data flow as a row of steps; the arrow between two steps names what passes along it. */
function flowDiagram(stages: FlowStage[]): HTMLElement {
  const parts: Child[] = []
  stages.forEach((st, i) => {
    if (i > 0) {
      const out = stages[i - 1].output.trim()
      parts.push(h('div', { class: `farrow ${out ? '' : 'none'}`, title: out || t('h.flow.noOutput') }, h('span', { class: 'flabel2' }, out ? truncate(out, 40) : ''), h('span', { class: 'line' })))
    }
    parts.push(
      button(
        [h('span', { class: 'num' }, String(i + 1)), h('span', { class: 'ftitle' }, st.title), h('span', { class: 'fstat' }, t(`h.flow.status.${st.status}` as MessageKey))],
        () => app.querySelector(`#stage-${CSS.escape(st.id)}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
        `fnode ${st.status}`
      )
    )
  })
  return h('div', { class: 'flow', role: 'list' }, parts)
}

function stageCard(st: FlowStage, i: number): HTMLElement {
  const hint = skill().sections.find((x) => x.id === st.id)?.hint ?? ''
  const setStatus = (status: FlowStatus) => editStage(st.id, (x) => { x.status = status }, true)
  return h(
    'section',
    { class: `sec stagecard ${st.status}`, id: `stage-${st.id}` },
    h(
      'div',
      { class: 'sechead' },
      h('div', null, h('h2', null, `${i + 1}. ${st.title}`), hint ? h('p', { class: 'muted small' }, hint) : null),
      h(
        'div',
        { class: 'actions' },
        h(
          'div',
          { class: 'chips', role: 'group' },
          FLOW_STATUSES.map((s) => button(t(`h.flow.status.${s}` as MessageKey), () => setStatus(s), `chip fs-${s} ${st.status === s ? 'on' : ''}`, { disabled: !editable(), 'aria-pressed': st.status === s ? 'true' : 'false' }))
        ),
        button(t('h.flow.discuss'), () => discuss(st), 'btn small')
      )
    ),
    h(
      'div',
      { class: 'fields' },
      h('label', { class: 'fl' }, h('span', null, t('h.flow.summary')), textarea(`st:${st.id}:summary`, st.summary, hint, (v) => editStage(st.id, (x) => { x.summary = v }))),
      h(
        'div',
        { class: 'fields two' },
        h('label', { class: 'fl' }, h('span', null, t('h.flow.points')), textarea(`st:${st.id}:points`, st.points.join('\n'), t('h.flow.pointsPh'), (v) => editStage(st.id, (x) => { x.points = splitLines(v) }), 2)),
        h('label', { class: 'fl' }, h('span', null, t('h.flow.open')), textarea(`st:${st.id}:open`, st.open.join('\n'), '', (v) => editStage(st.id, (x) => { x.open = splitLines(v) }), 2))
      ),
      h('label', { class: 'fl' }, h('span', null, t('h.flow.output')), input(`st:${st.id}:output`, st.output, t('h.flow.outputPh'), (v) => editStage(st.id, (x) => { x.output = v }))),
      stageIdeas(st)
    )
  )
}

/** The adopted ideas that belong to this step, so the summary shows where each one went. */
function stageIdeas(st: FlowStage): HTMLElement | null {
  const ideas = hub.design.ideas.filter((i) => i.stage === st.id && i.status === 'adopted')
  if (!ideas.length) return null
  return h(
    'div',
    { class: 'fl stageideas' },
    h('span', null, t('h.flow.ideas')),
    h('div', { class: 'chips' }, ideas.map((i) => h('span', { class: `chip adopted ${ideaPending(i) ? 'pendingidea' : ''}`, title: [i.detail, i.how].filter(Boolean).join('\n\n') || i.text }, i.text, ideaPending(i) ? ` · ${t('h.idea.pending')}` : '')))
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

function summaryView(): HTMLElement {
  const stages = flowStages(hub, skill().sections)
  return h(
    'div',
    { class: 'stage' },
    h(
      'div',
      { class: 'intro' },
      h('p', { class: 'muted' }, t('h.flow.intro', { skill: skill().title })),
      h('div', { class: 'actions' }, resetControl('design'), taskButton('fill'), taskButton('organize'), taskButton('tidy'), ...addedButtons('summary'))
    ),
    stages.length ? flowDiagram(stages) : h('p', { class: 'muted empty' }, t('h.skill.sectionsAuto')),
    stages.map(stageCard),
    legacySection(),
    refsSection()
  )
}

function designStage(): HTMLElement {
  if (!ui.started) return startScreen()
  return h(
    'div',
    { class: 'stage' },
    h(
      'div',
      { class: 'subbar' },
      h(
        'nav',
        { class: 'subtabs', role: 'tablist' },
        (['chat', 'summary'] as Sub[]).map((id) =>
          button(t(id === 'chat' ? 'h.sub.chat' : 'h.sub.summary'), () => { ui.sub = id; render() }, ui.sub === id ? 'on' : '', { role: 'tab', 'aria-selected': ui.sub === id ? 'true' : 'false' })
        )
      ),
      h('span', { class: 'grow' }),
      skillLine()
    ),
    skillPanel(),
    ui.sub === 'chat' ? chatView() : summaryView()
  )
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

async function openDashboard(): Promise<void> {
  try {
    const r = await orca.plugin.request('dashboard.open', { id: null })
    if (!r.opened) ui.notice = { tone: 'error', text: t('h.exp.openFailed', { reason: r.reason ?? '' }) }
  } catch (e) {
    ui.notice = { tone: 'error', text: t('h.exp.openFailed', { reason: message(e) }) }
  }
  render()
}

function experimentStage(): HTMLElement {
  const p = ui.project
  const versions = p?.kind === 'ok' ? (p.initialized ? p.versions : null) : p?.kind === 'remote' ? p.versions : null
  const recording = p?.kind === 'ok' ? p.initialized : p?.kind === 'remote' ? versions !== null : false
  const adopted = hub.design.ideas.filter((i) => i.status === 'adopted')
  return h(
    'div',
    { class: 'stage' },
    h(
      'section',
      { class: 'sec' },
      h('div', { class: 'sechead' }, h('div', null, h('h2', null, t('h.exp.title')), h('p', { class: 'muted' }, t('h.exp.desc'))), h('div', { class: 'actions' }, button(t('h.exp.open'), () => void openDashboard(), 'btn primary'))),
      ui.projectError ? h('p', { class: 'note error' }, ui.projectError) : null,
      versions && versions.length
        ? h(
            'div',
            null,
            h('p', { class: 'muted' }, t('h.exp.versions', { count: versions.length })),
            h('ul', { class: 'vlist' }, [...versions].reverse().slice(0, 8).map((v) => h('li', null, h('span', { class: 'mono' }, v.id), ` ${v.title}`)))
          )
        : h('p', { class: 'muted empty' }, t('h.exp.none')),
      !recording
        ? h('div', { class: 'setup' }, h('p', null, t('h.exp.setupDesc')), aiButton(t('h.exp.setup', { agent: AGENT_NAME[ui.agent] }), { kind: 'setupRecording' }))
        : null
    ),
    h(
      'section',
      { class: 'sec' },
      h('div', { class: 'sechead' }, h('div', null, h('h2', null, t('h.exp.adopted')))),
      adopted.length ? h('ul', { class: 'adoptedlist' }, adopted.map((i) => h('li', null, i.text))) : h('p', { class: 'muted empty' }, t('h.exp.adoptedNone'))
    )
  )
}

function soonStage(desc: MessageKey): HTMLElement {
  return h('div', { class: 'stage' }, h('section', { class: 'sec soon' }, h('h2', null, t('h.soon.title')), h('p', { class: 'muted' }, t(desc))))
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

function body(): HTMLElement {
  if (ui.status === 'loading') return h('p', { class: 'muted pad' }, t('h.loading'))
  if (ui.status === 'none') return h('p', { class: 'muted pad' }, t('h.notInOrca'))
  if (ui.status === 'bad') return h('p', { class: 'note error pad' }, t('h.badFile', { error: ui.badError }))
  if (ui.stage === 'design') return designStage()
  if (ui.stage === 'experiment') return experimentStage()
  return soonStage(ui.stage === 'analysis' ? 'h.soon.analysis' : 'h.soon.paper')
}

let composing = false
let lastChatCount = -1
let renderDeferred = false

// ------------------------------------------------------------------ the view, per note
// Switching to another Orca project closes this frame; coming back opens a new one. What the
// person was looking at (stage, sub-tab, scroll, open cards, an unsent message) is kept per note
// (its createdAt) in the plugin's storage and put back when the note opens again.

type View = { stage: Stage; sub: Sub; scroll: number; chatDraft: string; openIdeas: string[] }
const VIEW_KEY = (note: string) => `view:${note}`
let viewReady = false
let viewTimer: ReturnType<typeof setTimeout> | null = null
let lastView = ''

function currentView(): View {
  return { stage: ui.stage, sub: ui.sub, scroll: app.querySelector('main')?.scrollTop ?? 0, chatDraft: ui.chatDraft, openIdeas: [...ui.openIdeas] }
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
    if (v.sub === 'chat' || v.sub === 'summary') ui.sub = v.sub
    if (typeof v.chatDraft === 'string' && !ui.chatDraft) ui.chatDraft = v.chatDraft
    if (Array.isArray(v.openIdeas)) ui.openIdeas = new Set(v.openIdeas.filter((x): x is string => typeof x === 'string'))
    render()
    const top = typeof v.scroll === 'number' ? v.scroll : 0
    // after layout, so the page is tall enough to scroll back
    requestAnimationFrame(() => {
      const main = app.querySelector('main')
      if (main) main.scrollTop = top
    })
  } catch {
    // no stored view: the default one
  } finally {
    viewReady = true
  }
}

function render(): void {
  // rebuilding the DOM mid-composition (Korean, Japanese input) would break the syllable being typed
  if (composing) {
    renderDeferred = true
    return
  }
  // keep focus, caret and scroll across the rebuild
  const active = document.activeElement as (HTMLInputElement | HTMLTextAreaElement | null)
  const focusKey = active?.dataset?.focus
  const sel = focusKey && 'selectionStart' in active! ? [active!.selectionStart, active!.selectionEnd] : null
  const scroll = app.querySelector('main')?.scrollTop ?? 0
  // the conversation keeps its own scroll, and follows new messages when it was at the bottom
  const log = app.querySelector<HTMLElement>('[data-scroll="chat"]')
  const logTop = log?.scrollTop ?? 0
  const logAtEnd = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 40
  const count = hub.design.chat.length + (ui.thinking ? 1 : 0)
  const grew = count !== lastChatCount
  lastChatCount = count
  app.replaceChildren(
    header(),
    h('main', null, h('div', { class: 'wrap' }, ui.readOnly ? h('p', { class: 'note' }, t('h.readOnly')) : null, noticeBar(), fallbackBox(), body()))
  )
  const main = app.querySelector('main')
  if (main) main.scrollTop = scroll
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
  document.head.appendChild(h('style', null, hubCss))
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
  document.addEventListener('input', saveView, true)
  reportSeen()
  s.onReplace((doc) => { applyDoc(doc, true); reportSeen() })
}

void boot()
