// The research hub: Orca opens .rnote/project.rnote in this editor. Unlike the dashboard, this
// file is the source of truth: what people type here is written back to it (Ctrl+S saves), and
// Claude Code / Codex, asked from here, edit the same file; their writes merge into the screen.
// Stages: design (working now), experiments (links to the dashboard), analysis and paper (later).
import '../src/protocol'
import {
  DESIGN_FIELDS,
  DESIGN_SECTIONS,
  HELPER_PROTOCOL,
  designProgress,
  emptyHub,
  encodeHub,
  IDEA_STATUSES,
  isPristine,
  mergeHub,
  newId,
  normalizeHub,
  type DesignField,
  type Hub,
  type Idea,
  type IdeaStatus
} from '../src/hub'
import { getLang, LANG_KEY, resolveLang, setLang, t, type Lang, type MessageKey } from '../src/i18n'
import type { ProjectState } from '../src/model'
import { CLAUDE_MODELS, CODEX_FALLBACK, cleanChoice, DEFAULT_CHOICE, effortsFor, isDefault, validModel, type ModelChoice, type ModelOption } from '../src/models'
import { AGENT_NAME, AGENTS, buildPrompt, type AgentId, type Task } from '../src/prompts'
import { h, type Child } from './dom'
import { hubCss } from './hub-style'

type Stage = 'design' | 'experiment' | 'analysis' | 'paper'
const STAGES: [Stage, MessageKey][] = [
  ['design', 'h.stage.design'],
  ['experiment', 'h.stage.experiment'],
  ['analysis', 'h.stage.analysis'],
  ['paper', 'h.stage.paper']
]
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
  /** Past the start screen. Decided once when the file first loads (empty file: start screen), then
   *  only by the person's choice, so typing a title or a helper write never swaps the screen away. */
  started: false,
  loaded: false,
  seed: '',
  ideaDraft: '',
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
  confirm: null as null | 'ideas' | 'design',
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
    if (outside && ui.waiting && !told && !ui.queued.size) {
      ui.notice = { tone: 'info', text: t('h.ask.arrived') }
      ui.waiting = false
    }
  }
  render()
}

const STALE_AFTER_MS = 45000

/** Queues a request for the server helper; it runs once the file is saved. */
function queueRequest(agent: AgentId, prompt: string, choice: ModelChoice): void {
  const id = newId('q')
  update((d) => {
    d.requests.push({
      id, agent, prompt, status: 'pending', createdAt: new Date().toISOString(), nonce: hub.helper?.nonce ?? '', handledAt: '', error: '',
      ...(choice.model ? { model: choice.model } : {}),
      ...(choice.effort ? { effort: choice.effort } : {})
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
    const r = await orca.plugin.request('agent.ask', { agent, prompt, model: choice.model, effort: choice.effort })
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

function aiButton(label: string, task: Task): HTMLButtonElement {
  return button([h('span', { class: 'spark', 'aria-hidden': 'true' }, '✦'), label], () => void ask(task), 'btn ai', { disabled: ui.status !== 'ok' })
}

function authorName(author: string): string {
  return author === 'me' ? t('h.idea.me') : AGENT_NAME[author as AgentId] ?? author
}

function field(f: DesignField): HTMLElement {
  const by = hub.filledBy[`design.${f}`]
  const filled = !!hub.design[f].trim()
  return h(
    'div',
    { class: 'field' },
    h(
      'div',
      { class: 'flabel' },
      h('label', null, t(`h.f.${f}` as MessageKey)),
      by ? h('span', { class: 'badge ai' }, t('h.filledBy', { agent: authorName(by) })) : null,
      h('span', { class: 'grow' }),
      aiButton(filled ? t('h.ai.refine') : t('h.ai.write'), { kind: 'field', field: f })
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

function ideaCard(idea: Idea): HTMLElement {
  const setStatus = (status: IdeaStatus) => update((d) => {
    const it = d.design.ideas.find((x) => x.id === idea.id)
    if (it) it.status = it.status === status && status !== 'new' ? 'new' : status
  }, true)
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
    textarea(`i:${idea.id}:text`, idea.text, '', (v) => update((d) => {
      const it = d.design.ideas.find((x) => x.id === idea.id)
      if (it) it.text = v
    }), 1),
    textarea(`i:${idea.id}:note`, idea.note, t('h.idea.note'), (v) => update((d) => {
      const it = d.design.ideas.find((x) => x.id === idea.id)
      if (it) it.note = v
    }), 1)
  )
}

function addIdea(text: string): void {
  const value = text.trim()
  if (!value) return
  update((d) => {
    d.design.ideas.push({ id: newId('i'), text: value, status: 'new', author: 'me', note: '', createdAt: new Date().toISOString() })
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
    [resetControl('ideas'), aiButton(t('h.idea.ask', { agent: AGENT_NAME[ui.agent] }), { kind: 'meeting' })],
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
    aiButton(t('h.ref.find', { agent: AGENT_NAME[ui.agent] }), { kind: 'references' }),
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

function startScreen(): HTMLElement {
  const name = AGENT_NAME[ui.agent]
  const begin = (meeting: boolean) => {
    const seed = ui.seed.trim()
    if (seed) addIdea(seed)
    ui.seed = ''
    ui.started = true
    if (meeting) void ask({ kind: 'kickoff' })
    else render()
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
    h('p', { class: 'muted small' }, t('h.start.note', { agent: name }))
  )
}

function designStage(): HTMLElement {
  if (!ui.started) return startScreen()
  const sections = DESIGN_SECTIONS.map((s) => {
    if (s.id === 'ideas') return ideasSection()
    if (s.id === 'refs') return refsSection()
    const title: MessageKey = s.id === 'question' ? 'h.sec.question' : 'h.sec.plan'
    const desc: MessageKey = s.id === 'question' ? 'h.sec.question.desc' : 'h.sec.plan.desc'
    return section(s.id, title, desc, null, h('div', { class: s.id === 'plan' ? 'fields two' : 'fields' }, s.fields.map(field)))
  })
  return h(
    'div',
    { class: 'stage' },
    h('div', { class: 'intro' }, h('p', { class: 'muted' }, t('h.optional')), h('div', { class: 'actions' }, resetControl('design'), aiButton(t('h.fillAll'), { kind: 'fill' }))),
    sections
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
  const prog = designProgress(hub)
  return h(
    'header',
    { class: 'top' },
    h(
      'div',
      { class: 'row1' },
      ui.started
        ? input('title', hub.title, t('h.titlePlaceholder'), (v) => update((d) => { d.title = v }), { class: 'title', 'aria-label': t('h.titlePlaceholder') })
        : h('div', { class: 'title appname' }, t('h.title')),
      ui.started ? aiButton(t('h.title.suggest'), { kind: 'title' }) : null,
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

function doReset(kind: 'ideas' | 'design'): void {
  ui.undo = { design: structuredClone(hub.design), filledBy: { ...hub.filledBy }, started: ui.started }
  ui.confirm = null
  update((d) => {
    d.design.ideas = []
    if (kind === 'design') {
      for (const f of DESIGN_FIELDS) d.design[f] = ''
      d.design.references = []
      for (const k of Object.keys(d.filledBy)) if (k.startsWith('design.')) delete d.filledBy[k]
    }
  })
  // a reset design starts over from the idea meeting
  if (kind === 'design') ui.started = false
  ui.notice = { tone: 'info', text: t(kind === 'design' ? 'h.reset.doneDesign' : 'h.reset.doneIdeas'), undo: true }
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

/** "Clear ideas" / "Reset design", asking once inline before it deletes anything. */
function resetControl(kind: 'ideas' | 'design'): HTMLElement | null {
  const empty = kind === 'ideas' ? !hub.design.ideas.length : isPristine({ ...hub, title: '' })
  if (empty && ui.confirm !== kind) return null
  if (ui.confirm === kind) {
    return h(
      'span',
      { class: 'confirm', role: 'alert' },
      h('span', null, kind === 'ideas' ? t('h.reset.confirmIdeas', { n: hub.design.ideas.length }) : t('h.reset.confirmDesign')),
      button(t('h.reset.yes'), () => doReset(kind), 'btn small danger', { disabled: !editable() }),
      button(t('h.reset.no'), () => { ui.confirm = null; render() }, 'btn small ghost')
    )
  }
  return button(t(kind === 'ideas' ? 'h.reset.ideas' : 'h.reset.design'), () => { ui.confirm = kind; render() }, 'btn small ghost reset', { disabled: !editable() })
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
let renderDeferred = false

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
  app.replaceChildren(
    header(),
    h('main', null, h('div', { class: 'wrap' }, ui.readOnly ? h('p', { class: 'note' }, t('h.readOnly')) : null, noticeBar(), fallbackBox(), body()))
  )
  const main = app.querySelector('main')
  if (main) main.scrollTop = scroll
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
  reportSeen()
  s.onReplace((doc) => { applyDoc(doc, true); reportSeen() })
}

void boot()
