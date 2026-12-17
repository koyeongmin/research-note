// The plugin's worker. For a project on this machine it reads and writes .rnote/ (src/store.ts),
// watches it, and keeps the records in .rnote/project.rnote (`records`, which the research note's
// experiment tab draws) current. For a project on another machine (SSH, or a paired Orca server
// viewed from this PC) it cannot touch the disk: python/rnote.py on that machine keeps the records
// current, Orca hands the file to the research note, and the note reports its versions back here
// for the panel.
// A status bar item keeps this worker running while the plugin is enabled.
import { cleanSpec } from './artifacts'
import { cleanCodeAsk } from './code'
import { watch, type FSWatcher } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, relative, sep } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { mediaPathOk } from './derive'
import { statusLabel } from './format'
import { getLang, LANG_KEY, resolveLang, setLang, t, type MessageKey } from './i18n'
import { CHAT_ID_RE, helperPass, resetHelperState } from './helper'
import { cleanHpEdit, cleanJobStart, cleanVersionAction, HUB_FILE, hubTemplate, paperPdfPathOk } from './hub'
import type { DockerImage } from './runner'
import type { ProjectState, VersionSummary } from './model'
import { cleanOverview, hubOverview, type HubOverview } from './overview'
import { cleanNoteDir, normNotes, noteDirProblem, noteHubPath, type NoteEntry } from './notes'
import { applyChoice, cleanChoice, codexModelsFromCache, isDefault, type ModelChoice, type ModelOption } from './models'
import { AGENT_NAME, AGENTS, LAUNCH_PROMPT_MAX, promptPointer, type AgentId } from './prompts'
import './protocol'
import * as store from './store'
import { PLUGIN_VERSION } from './version'

type Project =
  | { kind: 'no-workspace' }
  | { kind: 'unsupported'; name: string; reason: string; detail?: string }
  /** `contextId` is the id the focused workspace reports, kept to retry calls when it differs from the list's. */
  | { kind: 'remote'; name: string; workspaceId: string; contextId?: string; guessed?: boolean; hostId?: string | null }
  | { kind: 'ok'; name: string; root: string; workspaceId: string }

type Report = { versions: VersionSummary[] | null; at: number; overview?: HubOverview | null; notes?: NoteEntry[] }

const STATUS_ITEM = 'rnote'
const SELECTED_KEY = 'selected'
/** What a remote note last reported, per note folder ('' keeps the key it had before notes). */
const REPORT_KEY = (workspaceId: string, dir = '') => (dir ? `report:${workspaceId}:${dir}` : `report:${workspaceId}`)
/** The note the panel shows and the status bar follows, per workspace (its folder). */
const NOTE_KEY = (workspaceId: string) => `note:${workspaceId}`
/** A remote project's new note waiting for an open note to queue it for the server helper. */
const PENDING_NOTE_KEY = (workspaceId: string) => `pendingNote:${workspaceId}`
const PENDING_NOTE_MS = 10 * 60 * 1000
const HUB_PATH = `${store.DIR}/${HUB_FILE}`
/** Set once the hub file is known to exist in a remote workspace, so later opens skip the terminal. */
const HUB_KEY = (workspaceId: string) => `hub:${workspaceId}`
const HUB_READY = 'RNOTE_HUB_READY'
const HUB_TIMEOUT_MS = 15000

/**
 * The shell line that creates the hub file in a workspace whose disk this computer can't reach.
 * It runs in that workspace's own terminal (on the server). The template holds no single quote,
 * and the ready marker is printed in two halves so the echoed command line never matches it.
 */
/** The same file, for a person to create by hand in a terminal of the project folder. */
export function manualHubCommand(createdAt = new Date().toISOString()): string {
  return `mkdir -p ${store.DIR} && [ -e ${HUB_PATH} ] || printf '%s\\n' '${hubTemplate(createdAt)}' > ${HUB_PATH}`
}

export function hubCommand(createdAt = new Date().toISOString()): string {
  const json = hubTemplate(createdAt)
  if (json.includes("'")) throw new Error('hub template must not contain a single quote')
  const [a, b] = HUB_READY.split(/_(?=READY$)/)
  return `mkdir -p ${store.DIR} && { [ -e ${HUB_PATH} ] || printf '%s\\n' '${json}' > ${HUB_PATH}; } && printf '%s_%s\\n' ${a} ${b}`
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const isWslPath = (p: string) => /^(\\\\wsl\.localhost\\|\\\\wsl\$\\|\/\/wsl\.localhost\/)/i.test(p)

const basename = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? p

type ListRow = { id: string; name: string; path: string; branch: string | null; hostId: string | null }

/**
 * Finds the workspace.list row of the focused workspace. The ids `workspace.readContext` and
 * `workspace.list` give can differ (notably for a paired server viewed from another computer), so
 * fall back to a contained id, then name (+ branch), then the folder name.
 */
export function matchWorkspace(
  ctx: { workspaceId?: string; displayName: string; branch: string },
  rows: ListRow[]
): ListRow | undefined {
  const id = ctx.workspaceId
  const unique = (xs: ListRow[]) => (xs.length === 1 ? xs[0] : undefined)
  const sameName = rows.filter((w) => w.name === ctx.displayName)
  const sameFolder = rows.filter((w) => basename(w.path) === ctx.displayName)
  return (
    (id ? rows.find((w) => w.id === id) : undefined) ??
    (id ? unique(rows.filter((w) => w.id.includes(id) || id.includes(w.id))) : undefined) ??
    sameName.find((w) => (w.branch ?? '') === (ctx.branch ?? '')) ??
    unique(sameName) ??
    sameFolder.find((w) => (w.branch ?? '') === (ctx.branch ?? '')) ??
    unique(sameFolder)
  )
}

export async function resolveProject(orca: OrcaWorkerApi): Promise<Project> {
  const ctx = await orca.host.call('workspace.readContext')
  if (!ctx) return { kind: 'no-workspace' }
  const { workspaces } = await orca.host.call('workspace.list')
  const row = matchWorkspace(ctx, workspaces)
  if (!row) {
    // Not in the list: a workspace this computer's disk can't hold is remote; its context id is
    // enough to open the dashboard file there.
    if (ctx.workspaceId) return { kind: 'remote', name: ctx.displayName, workspaceId: ctx.workspaceId, contextId: ctx.workspaceId, guessed: true }
    return {
      kind: 'unsupported',
      name: ctx.displayName,
      reason: t('w.noFolder'),
      detail: JSON.stringify({
        context: ctx,
        list: workspaces.slice(0, 20).map((w) => ({ id: w.id, name: w.name, branch: w.branch, hostId: w.hostId }))
      }, null, 1)
    }
  }
  if ((row.hostId && row.hostId !== 'local') || isWslPath(row.path)) {
    return { kind: 'remote', name: row.name, workspaceId: row.id, contextId: ctx.workspaceId, hostId: row.hostId }
  }
  return { kind: 'ok', name: row.name, root: row.path, workspaceId: row.id }
}

export async function projectState(project: Project, report?: Report | null, dir = '', notes?: NoteEntry[]): Promise<ProjectState> {
  if (project.kind === 'remote') {
    return { kind: 'remote', name: project.name, workspaceId: project.workspaceId, versions: report?.versions ?? null, reportedAt: report?.at ?? null, overview: cleanOverview(report?.overview), dir, notes: notes ?? [] }
  }
  if (project.kind === 'unsupported') {
    return project.detail ? { kind: 'unsupported', name: project.name, reason: project.reason, detail: project.detail } : { kind: 'unsupported', name: project.name, reason: project.reason }
  }
  if (project.kind !== 'ok') return project
  const root = store.noteRoot(project.root, dir) ?? project.root
  const initialized = await store.isInitialized(root)
  let versions: VersionSummary[] = []
  let error: string | null = null
  if (initialized) {
    try {
      const [v, r] = await Promise.all([store.readVersions(root), store.readRuns(root)])
      versions = store.summarize(v, r)
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    }
  }
  const hub = await store.readHub(root)
  return {
    kind: 'ok',
    name: project.name,
    root,
    workspaceId: project.workspaceId,
    initialized,
    git: await store.hasGit(root),
    helperOutdated: initialized && (await store.helperOutdated(root)),
    // the agent rules live at the top of the project, for every note
    agentFiles: {
      claude: await store.hasRules(join(project.root, 'CLAUDE.md')),
      agents: await store.hasRules(join(project.root, 'AGENTS.md'))
    },
    versions,
    error,
    overview: hub ? hubOverview(hub, versions) : null,
    dir,
    notes: notes ?? (await store.listNotes(project.root))
  }
}

type StatusShown = { text: string; tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger'; tooltip: string }

function statusText(state: ProjectState): StatusShown | null {
  if (state.kind !== 'ok' && state.kind !== 'remote') return null
  const versions = state.kind === 'ok' && state.initialized ? state.versions : state.kind === 'remote' ? state.versions : null
  // no records yet: still offer the hub
  if (!versions) return { text: t('app.name'), tone: 'neutral', tooltip: t('p.openHub.desc') }
  const latest = versions[versions.length - 1]
  if (!latest) return { text: t('w.status.empty'), tone: 'neutral', tooltip: t('w.status.emptyTip') }
  const status = latest.running ? 'running' : latest.status
  const tone = status === 'running' ? 'accent' : status === 'success' ? 'success' : status === 'failed' ? 'danger' : 'neutral'
  return {
    text: `${latest.id} · ${statusLabel(status)}`,
    tone,
    tooltip: t('w.status.tip', { id: latest.id, title: latest.title, count: versions.length })
  }
}

/** Files whose change means the records changed (not the bundle we write, not temp files). */
function isRecordFile(file: string): boolean {
  const name = file.replace(/\\/g, '/')
  // images and videos (media/) change no record by themselves: the run file that lists them does
  return !name.endsWith(store.DASHBOARD_FILE) && !name.endsWith(HUB_FILE) && !name.endsWith('.tmp') && !name.includes('.tmp.') && !name.includes(`/${store.AGENT_DIR}/`) && name !== 'media' && !name.startsWith('media/') && name !== 'code' && !name.startsWith('code/')
}

// module scope so deactivate() can stop them (a worker save or disable must not leak watches)
let watched: { root: string; watcher: FSWatcher; recursive: boolean } | null = null
let debounce: ReturnType<typeof setTimeout> | null = null
/** The note itself changed: only the panel's overview needs it (no bundle to write). */
let hubDebounce: ReturnType<typeof setTimeout> | null = null
/** Server helper: a watch on each local workspace's .rnote/, and the rescan timer. */
const helperWatches = new Map<string, FSWatcher>()
const helperDebounce = new Map<string, ReturnType<typeof setTimeout>>()
let helperTimer: ReturnType<typeof setInterval> | null = null
let seedTimer: ReturnType<typeof setInterval> | null = null
const HELPER_RESCAN_MS = 15000
const NEW_PROJECT_MS = 5000
/** The folder projects on this computer already looked at once (workspace ids). */
const KNOWN_KEY = 'knownProjects'
/** Launches this plugin started with a model/effort, waiting for their agent.launch.before hook. */
const pendingLaunches: { agent: AgentId; workspaceId: string; choice: ModelChoice; at: number }[] = []
const PENDING_LAUNCH_MS = 30000
let codexCache: { at: number; models: ModelOption[] } | null = null
/** Bumped by deactivate(): work still in flight from an older activation must not start watches. */
let generation = 0

/** Codex's own model cache on this machine; empty when Codex isn't set up here. */
async function codexModels(): Promise<ModelOption[]> {
  if (codexCache && Date.now() - codexCache.at < 60000) return codexCache.models
  let models: ModelOption[] = []
  try {
    models = codexModelsFromCache(JSON.parse(await readFile(join(homedir(), '.codex', 'models_cache.json'), 'utf8')))
  } catch {
    models = []
  }
  codexCache = { at: Date.now(), models }
  return models
}

export default function activate(orca: OrcaWorkerApi): void {
  const gen = generation
  /**
   * agent.launch with a model and effort: agent.launch takes neither, so they wait here for the
   * agent.launch.before hook, which adds them to this launch only (a person's own launches are
   * never touched).
   */
  async function launchAgent(workspaceId: string, agent: AgentId, prompt: string, choice: ModelChoice, root?: string, base?: string): Promise<string> {
    // .rnote/agent/ holds what the agent may need (chat_wait.py for the design conversation)
    if (root) await store.prepareAgentDir(root)
    if (prompt.length > LAUNCH_PROMPT_MAX) {
      // Orca takes at most 4096 characters here: the whole prompt goes to a file in the project and
      // the agent is told to read it. Without the project's disk (a remote one) this fails, and the
      // hub hands the request to the server's helper, which has it.
      if (!root) throw new Error(t('w.promptTooLong', { length: prompt.length }))
      // the agent starts at the top of the project: the path is from there (a note in a folder)
      const file = await store.writePromptFile(root, prompt)
      const from = base && base !== root ? relative(base, root).split(sep).join('/') : ''
      prompt = promptPointer(from ? `${from}/${file}` : file, prompt)
    }
    const c = cleanChoice(agent, choice)
    const entry = { agent, workspaceId, choice: c, at: Date.now() }
    if (!isDefault(c)) pendingLaunches.push(entry)
    try {
      return (await orca.host.call('agent.launch', { workspaceId, agent, prompt })).terminalId
    } finally {
      const i = pendingLaunches.indexOf(entry)
      if (i >= 0) pendingLaunches.splice(i, 1)
    }
  }

  orca.hooks.on('agent.launch.before', (event, next) => {
    const now = Date.now()
    for (let i = pendingLaunches.length - 1; i >= 0; i--) if (now - pendingLaunches[i].at > PENDING_LAUNCH_MS) pendingLaunches.splice(i, 1)
    // the same agent may be starting in two projects at once: each gets its own model
    const i = pendingLaunches.findIndex((p) => p.agent === event.agent && (!event.workspaceId || p.workspaceId === event.workspaceId))
    if (i < 0) return
    const [p] = pendingLaunches.splice(i, 1)
    const changed = applyChoice(p.agent, p.choice, event)
    log(`launch ${p.agent}: ${[p.choice.model && `model ${p.choice.model}`, p.choice.effort && `effort ${p.choice.effort}`].filter(Boolean).join(', ')}`)
    return next({ ...event, ...changed })
  })

  let selected: string | null = null
  let lastProject: Project = { kind: 'no-workspace' }
  const reports = new Map<string, Report>()

  const log = (msg: string) => orca.log(msg)
  const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

  /** The worker has no UI locale of its own: the stored choice, else this machine's locale. */
  async function applyLang(): Promise<void> {
    setLang(resolveLang(await orca.storage.get(LANG_KEY), Intl.DateTimeFormat().resolvedOptions().locale))
  }

  async function reportFor(project: Project, dir = ''): Promise<Report | null> {
    if (project.kind !== 'remote') return null
    const key = REPORT_KEY(project.workspaceId, dir)
    const hit = reports.get(key)
    if (hit) return hit
    const stored = (await orca.storage.get(key)) as Report | null
    const ok = !!stored && typeof stored === 'object' && (Array.isArray(stored.versions) || !!stored.overview)
    if (!ok) return null
    const report: Report = { versions: Array.isArray(stored.versions) ? stored.versions : null, at: Number(stored.at) || 0, overview: cleanOverview(stored.overview), notes: normNotes(stored.notes) }
    reports.set(key, report)
    return report
  }

  /** The project's notes: on this computer from its disk; a remote one's as its notes last said. */
  async function notesOf(project: Project): Promise<NoteEntry[]> {
    if (project.kind === 'ok') return store.listNotes(project.root)
    if (project.kind !== 'remote') return []
    return normNotes(await orca.storage.get(`notes:${project.workspaceId}`))
  }

  /** The note the person picked in this workspace (its folder), if it is still one of its notes. */
  async function selectedDir(project: Project, notes?: NoteEntry[]): Promise<string> {
    if (project.kind !== 'ok' && project.kind !== 'remote') return ''
    const dir = cleanNoteDir(await orca.storage.get(NOTE_KEY(project.workspaceId))) ?? ''
    const list = dir ? notes ?? (await notesOf(project)) : []
    // a remote project whose notes aren't known yet keeps the pick
    if (dir && (list.some((n) => n.dir === dir) || (project.kind === 'remote' && !list.length))) return dir
    // the top note moved to a folder: that is the project's note now (a remote one's file opens it)
    return project.kind === 'ok' ? (await store.readHub(project.root))?.movedTo ?? '' : ''
  }

  async function stateOf(project: Project): Promise<ProjectState> {
    const notes = await notesOf(project)
    const dir = await selectedDir(project, notes)
    return projectState(project, await reportFor(project, dir), dir, notes)
  }

  /** The folder of the focused project's picked note on this disk. */
  async function noteDirOf(project: Extract<Project, { kind: 'ok' }>): Promise<string> {
    return store.noteRoot(project.root, await selectedDir(project)) ?? project.root
  }

  async function refreshStatusBar(project: Project): Promise<void> {
    try {
      await applyLang()
      const shown = statusText(await stateOf(project))
      await orca.host.call('statusBar.update', shown ? { id: STATUS_ITEM, visible: true, ...shown } : { id: STATUS_ITEM, visible: false })
    } catch (e) {
      log(`statusBar.update failed: ${message(e)}`)
    }
  }

  function onFsChange(root: string): void {
    if (debounce) clearTimeout(debounce)
    debounce = setTimeout(() => {
      debounce = null
      void (async () => {
        // .rnote/ appearing switches the shallow root watch to a deep one
        if (watched && watched.root === root && !watched.recursive && (await store.hasDir(root))) startWatch(root, true)
        if (await store.isInitialized(root)) {
          try {
            await store.writeBundle(root)
          } catch (e) {
            log(`bundle: ${message(e)}`)
          }
        }
        orca.panels.post('history.changed', { root })
        if (lastProject.kind === 'ok' && root.startsWith(lastProject.root)) await refreshStatusBar(lastProject)
      })()
    }, 250)
  }

  function onHubChange(root: string): void {
    if (hubDebounce) clearTimeout(hubDebounce)
    hubDebounce = setTimeout(() => {
      hubDebounce = null
      orca.panels.post('history.changed', { root })
    }, 1000)
  }

  function startWatch(root: string, initialized: boolean): void {
    if (gen !== generation) return
    if (watched?.root === root && watched.recursive === initialized) return
    watched?.watcher.close()
    watched = null
    try {
      const target = initialized ? join(root, store.DIR) : root
      const watcher = watch(target, { recursive: initialized }, (_event, file) => {
        const name = String(file ?? '')
        if (initialized ? isRecordFile(name) : name === store.DIR) onFsChange(root)
        else if (initialized && name === HUB_FILE) onHubChange(root)
      })
      watcher.on('error', (e) => log(`watch error: ${e.message}`))
      watched = { root, watcher, recursive: initialized }
    } catch (e) {
      log(`cannot watch ${root}: ${message(e)}`)
    }
  }

  /** Resolves the focused project and keeps the watch on it. */
  async function current(): Promise<Project> {
    await applyLang()
    const project = await resolveProject(orca)
    lastProject = project
    if (project.kind === 'ok') {
      const root = await noteDirOf(project)
      startWatch(root, await store.hasDir(root))
    }
    return project
  }

  const notLocal = (project: Exclude<Project, { kind: 'ok' }>) =>
    project.kind === 'no-workspace'
      ? t('w.noWorkspace')
      : project.kind === 'remote'
        ? t('w.remoteReadonly')
        : project.reason

  async function requireLocal(): Promise<Extract<Project, { kind: 'ok' }>> {
    const project = await current()
    if (project.kind !== 'ok') throw Object.assign(new Error(notLocal(project)), { code: 'action_failed' })
    return project
  }

  /** Opens the research note on its experiment tab, at version `id` (the old dashboard's place). */
  async function openDashboard(id?: string | null): Promise<{ opened: boolean; reason?: string }> {
    if (id !== undefined) {
      selected = id
      await orca.storage.set(SELECTED_KEY, id)
    }
    const project = await current()
    let r: { opened: boolean; reason?: string }
    const dir = await selectedDir(project)
    if (project.kind === 'remote') {
      // the versions came from the note there, so it exists: just open it
      try {
        await withWorkspace(project, 'editor.open', (workspaceId) => orca.host.call('editor.open', { workspaceId, path: noteHubPath(dir) }))
        r = { opened: true }
      } catch (e) {
        r = { opened: false, reason: message(e) }
      }
    } else {
      r = await openHub()
    }
    if (r.opened) orca.panels.post('dashboard.select', { id: selected, dir })
    return r.reason ? { opened: r.opened, reason: r.reason } : { opened: r.opened }
  }

  type Attempt = { method: string; workspaceId: string; error: string }

  /**
   * Calls `fn` with each id the focused workspace may go by (the list's, then the context's) until
   * one works; every failure is kept in `attempts` for the diagnostics shown to the person.
   */
  async function withWorkspace<T>(
    project: Extract<Project, { kind: 'ok' | 'remote' }>,
    method: string,
    fn: (workspaceId: string) => Promise<T>,
    attempts: Attempt[] = []
  ): Promise<T> {
    const ids = [...new Set([project.workspaceId, project.kind === 'remote' ? project.contextId : undefined].filter((x): x is string => !!x))]
    let last: unknown
    for (const workspaceId of ids) {
      try {
        return await fn(workspaceId)
      } catch (e) {
        last = e
        attempts.push({ method, workspaceId, error: message(e) })
        log(`${method} with ${workspaceId}: ${message(e)}`)
      }
    }
    throw last
  }

  function diagnostics(project: Extract<Project, { kind: 'ok' | 'remote' }>, attempts: Attempt[]): string {
    return JSON.stringify(
      {
        project: project.kind === 'remote'
          ? { kind: 'remote', name: project.name, listId: project.workspaceId, contextId: project.contextId ?? null, hostId: project.hostId ?? null, guessed: !!project.guessed }
          : { kind: 'local', name: project.name, listId: project.workspaceId },
        attempts,
        host: Object.fromEntries(['terminal.create', 'terminal.read', 'terminal.close', 'agent.launch', 'editor.open'].map((m) => [m, orca.host.has(m)])),
        granted: orca.grantedCapabilities
      },
      null,
      1
    )
  }

  /** Remote: create .rnote/project.rnote through a short-lived terminal in that workspace. */
  async function ensureRemoteHub(project: Extract<Project, { kind: 'remote' }>, attempts: Attempt[]): Promise<void> {
    if (await orca.storage.get(HUB_KEY(project.workspaceId))) return
    const { terminalId } = await withWorkspace(
      project,
      'terminal.create',
      (workspaceId) => orca.host.call('terminal.create', { workspaceId, title: t('app.name'), command: hubCommand() }),
      attempts
    )
    let lines: string[] = []
    try {
      const deadline = Date.now() + HUB_TIMEOUT_MS
      for (;;) {
        await sleep(300)
        lines = (await orca.host.call('terminal.read', { terminalId, maxLines: 40 })).lines
        if (lines.some((l) => l.includes(HUB_READY))) break
        if (Date.now() > deadline) throw new Error(`timeout: ${lines.slice(-5).join(' | ')}`)
      }
    } finally {
      // older Orca has no terminal.close; the terminal then just stays open with its shell
      if (orca.host.has('terminal.close')) {
        await orca.host.call('terminal.close', { terminalId }).catch((e: unknown) => log(`terminal.close: ${message(e)}`))
      }
    }
    await orca.storage.set(HUB_KEY(project.workspaceId), Date.now())
  }

  type HubOpen = { opened: boolean; reason?: string; manual?: string; detail?: string }

  /**
   * Opens the project's research hub, creating its file first when the project has none.
   * `created`: the person made the file by hand (the manual fallback), so skip creating it.
   */
  async function openHub(created = false): Promise<HubOpen> {
    const project = await current()
    if (project.kind === 'no-workspace' || project.kind === 'unsupported') return { opened: false, reason: notLocal(project) }
    const dir = await selectedDir(project)
    if (dir) return openNote(project, dir)
    const attempts: Attempt[] = []
    try {
      if (project.kind === 'ok') {
        await store.ensureHub(project.root)
        if (await store.isInitialized(project.root)) await store.writeBundle(project.root).catch(() => false)
        startWatch(project.root, true)
      } else if (created) {
        await orca.storage.set(HUB_KEY(project.workspaceId), Date.now())
      } else if (project.guessed && !(await orca.storage.get(HUB_KEY(project.workspaceId)))) {
        // not in this computer's workspace list (a paired server viewed from a PC): Orca can't open
        // terminals there for a plugin, so this PC can't tell whether the file exists. It usually
        // does (made from another computer, or the server itself), so open it anyway and keep the
        // one-time command beside it in case the project has none yet. The hub reports back once
        // it shows a real file (`hub.seen`), and the hint goes away.
        try {
          await withWorkspace(project, 'editor.open', (workspaceId) => orca.host.call('editor.open', { workspaceId, path: HUB_PATH }), attempts)
        } catch (e) {
          log(`editor.open: ${message(e)}`)
          return { opened: false, reason: t('w.hubRemoteManual'), manual: manualHubCommand(), detail: diagnostics(project, attempts) }
        }
        return { opened: true, reason: t('w.hubRemoteMaybe'), manual: manualHubCommand() }
      } else {
        await ensureRemoteHub(project, attempts)
      }
    } catch (e) {
      log(`hub create: ${message(e)}`)
      return {
        opened: false,
        reason: t('w.hubCreateFailed', { error: message(e) }),
        ...(project.kind === 'remote' ? { manual: manualHubCommand() } : {}),
        detail: diagnostics(project, attempts)
      }
    }
    try {
      await withWorkspace(project, 'editor.open', (workspaceId) => orca.host.call('editor.open', { workspaceId, path: HUB_PATH }), attempts)
    } catch (e) {
      return { opened: false, reason: message(e), detail: diagnostics(project, attempts) }
    }
    return { opened: true }
  }

  /** Opens a note in a folder of the project (its file is there: the folder's note was started
   *  with "New note"). */
  async function openNote(project: Extract<Project, { kind: 'ok' | 'remote' }>, dir: string): Promise<HubOpen> {
    const attempts: Attempt[] = []
    if (project.kind === 'ok') {
      const root = store.noteRoot(project.root, dir)
      if (!root || !(await store.readHub(root))) return { opened: false, reason: t('w.noteMissing', { dir }) }
      if (await store.isInitialized(root)) await store.writeBundle(root).catch(() => false)
      startWatch(root, true)
    }
    try {
      await withWorkspace(project, 'editor.open', (workspaceId) => orca.host.call('editor.open', { workspaceId, path: noteHubPath(dir) }), attempts)
    } catch (e) {
      return { opened: false, reason: message(e), detail: diagnostics(project, attempts) }
    }
    return { opened: true }
  }

  /**
   * The note the request came from (its folder `dir`) is one of the focused project's (same
   * `createdAt`). The editor doesn't know its workspace, and an agent starts in the focused one:
   * should they differ, the request must not run there. Only checkable on this computer's disk;
   * remote prompts carry the same check for the agent to make. Resolves to that note's folder on
   * this disk, or why not.
   */
  async function noteFor(project: Extract<Project, { kind: 'ok' }>, note: string | undefined, dir: unknown): Promise<{ root: string } | { reason: string }> {
    const root = store.noteRoot(project.root, dir ?? '')
    if (!root) return { reason: t('w.otherProject', { name: project.name }) }
    if (!note) return { root }
    const hub = await store.readHub(root)
    return !hub || (hub.createdAt && hub.createdAt !== note) ? { reason: t('w.otherProject', { name: project.name }) } : { root }
  }

  async function askAgent(agent: AgentId, prompt: string, choice: ModelChoice, note?: string, dir?: string): Promise<{ ok: boolean; reason?: string; detail?: string }> {
    if (!AGENTS.includes(agent)) return { ok: false, reason: `unknown agent: ${String(agent)}` }
    const project = await current()
    if (project.kind === 'no-workspace' || project.kind === 'unsupported') return { ok: false, reason: notLocal(project) }
    const at = project.kind === 'ok' ? await noteFor(project, note, dir) : null
    if (at && 'reason' in at) return { ok: false, reason: at.reason }
    const attempts: Attempt[] = []
    try {
      await withWorkspace(project, 'agent.launch', (workspaceId) => launchAgent(workspaceId, agent, prompt, choice, at?.root, project.kind === 'ok' ? project.root : undefined), attempts)
      return { ok: true }
    } catch (e) {
      const reason = project.kind === 'remote' && project.guessed
        ? t('h.ask.remoteManual', { agent: AGENT_NAME[agent] })
        : t('h.ask.failed', { agent: AGENT_NAME[agent], error: message(e) })
      return { ok: false, reason, detail: diagnostics(project, attempts) }
    }
  }

  type ChatSend = { agent: AgentId; chat: string; prompt: string; model?: string; effort?: string; note?: string; dir?: string }

  /**
   * The first turn of a design conversation: an agent starts with the whole context. Later turns
   * never come here: the agent waits for them itself (chat_wait.py) in the same terminal. A PC
   * that can't start agents in the server's workspace fails here; the hub then queues it.
   */
  async function chatSend(input: ChatSend): Promise<{ ok: boolean; terminalId?: string; reason?: string; detail?: string }> {
    const { agent, chat } = input
    if (!AGENTS.includes(agent)) return { ok: false, reason: `unknown agent: ${String(agent)}` }
    if (!CHAT_ID_RE.test(chat)) return { ok: false, reason: 'bad conversation id' }
    const project = await current()
    if (project.kind === 'no-workspace' || project.kind === 'unsupported') return { ok: false, reason: notLocal(project) }
    const at = project.kind === 'ok' ? await noteFor(project, input.note, input.dir) : null
    if (at && 'reason' in at) return { ok: false, reason: at.reason }
    const attempts: Attempt[] = []
    try {
      const terminalId = await withWorkspace(project, 'agent.launch', (workspaceId) => launchAgent(workspaceId, agent, input.prompt, { model: input.model ?? '', effort: input.effort ?? '' }, at?.root, project.kind === 'ok' ? project.root : undefined), attempts)
      return { ok: true, terminalId }
    } catch (e) {
      const reason = project.kind === 'remote' && project.guessed
        ? t('h.ask.remoteManual', { agent: AGENT_NAME[agent] })
        : t('h.ask.failed', { agent: AGENT_NAME[agent], error: message(e) })
      return { ok: false, reason, detail: diagnostics(project, attempts) }
    }
  }

  /** Everything this computer's Orca tells the plugin about workspaces and projects, for support. */
  async function dumpDiagnostics(): Promise<string> {
    const safe = async <T>(f: () => Promise<T>): Promise<T | { error: string }> => {
      try {
        return await f()
      } catch (e) {
        return { error: message(e) }
      }
    }
    const context = await safe(() => orca.host.call('workspace.readContext'))
    const list = await safe(() => orca.host.call('workspace.list'))
    const projects = orca.host.has('project.list') ? await safe(() => orca.host.call('project.list')) : { error: 'project.list unavailable' }
    const rows = 'workspaces' in list ? list.workspaces : []
    const byHost: Record<string, number> = {}
    for (const w of rows) byHost[w.hostId ?? 'null'] = (byHost[w.hostId ?? 'null'] ?? 0) + 1
    const ctx = context && !('error' in context) ? context : null
    return JSON.stringify(
      {
        api: orca.api,
        context: ctx ? { workspaceId: ctx.workspaceId ?? null, displayName: ctx.displayName, branch: ctx.branch, terminals: ctx.terminals.length } : context,
        matched: ctx ? matchWorkspace(ctx, rows)?.id ?? null : null,
        workspaces: 'workspaces' in list
          ? { count: rows.length, truncated: list.truncated, byHost, rows: rows.slice(0, 80).map((w) => ({ id: w.id, name: w.name, branch: w.branch, hostId: w.hostId, path: w.path, projectId: w.projectId ?? null })) }
          : list,
        projects: 'projects' in projects
          ? { count: projects.projects.length, truncated: projects.truncated, rows: projects.projects.slice(0, 80).map((p) => ({ id: p.id, name: p.name, kind: p.kind, hostId: p.hostId, path: p.path })) }
          : projects
      },
      null,
      1
    )
  }

  orca.panels.handle('project.state', async () => stateOf(await current()))

  orca.panels.handle('diag.dump', async () => ({ text: await dumpDiagnostics() }))

  orca.panels.handle('hub.open', async (input) => openHub(!!input.created))
  // the hub editor loaded a real file: remember it exists so a server project skips the hint
  orca.panels.handle('hub.seen', async () => {
    const project = await current()
    if (project.kind === 'remote') await orca.storage.set(HUB_KEY(project.workspaceId), Date.now())
    return { ok: true }
  })

  orca.panels.handle('agent.ask', async ({ agent, prompt, model, effort, note, dir }) => askAgent(agent, prompt, { model: model ?? '', effort: effort ?? '' }, note, dir))
  orca.panels.handle('job.start', async ({ command, title, version, gpu, docker, note, dir }) => {
    const project = await current()
    if (project.kind === 'remote') return { ok: false, remote: true }
    if (project.kind !== 'ok') return { ok: false, reason: notLocal(project) }
    const at = await noteFor(project, note, dir)
    if ('reason' in at) return { ok: false, reason: at.reason }
    const job = cleanJobStart({ title, version, gpu, docker })
    // a run script file on the server may start a run with no command of its own
    if (!job || (!String(command ?? '').trim() && !job.docker?.scriptFile)) return { ok: false, reason: t('w.job.bad') }
    try {
      const id = await store.startJob(at.root, String(command ?? ''), job)
      log(`job ${id} started in ${at.root}`)
      return { ok: true, id }
    } catch (e) {
      const failed = e instanceof store.JobStartError && e.code === 'failed'
      return { ok: false, reason: failed ? (e as Error).message : jobError(e), ...(failed ? { failed } : {}) }
    }
  })
  orca.panels.handle('version.draft', async ({ from, discard, note, dir }) => {
    const project = await current()
    if (project.kind === 'remote') return { ok: false, remote: true }
    if (project.kind !== 'ok') return { ok: false, reason: notLocal(project) }
    const at = await noteFor(project, note, dir)
    if ('reason' in at) return { ok: false, reason: at.reason }
    const action = cleanVersionAction(discard ? 'discard' : 'new', { from, discard })
    if (!action) return { ok: false, reason: 'bad version id' }
    try {
      const id = await store.draftVersion(at.root, { ...action, author: 'user' })
      await store.writeBundle(at.root)
      return { ok: true, id }
    } catch (e) {
      return { ok: false, reason: message(e) }
    }
  })

  orca.panels.handle('project.prepare', async ({ lang, note, dir }) => {
    const project = await current()
    if (project.kind === 'remote') return { ok: false, remote: true }
    if (project.kind !== 'ok') return { ok: false, reason: notLocal(project) }
    const at = await noteFor(project, note, dir)
    if ('reason' in at) return { ok: false, reason: at.reason }
    try {
      await store.prepareProject(project.root, at.root, lang === 'en' ? 'en' : 'ko')
      startWatch(at.root, true)
      await refreshStatusBar(project)
      return { ok: true }
    } catch (e) {
      return { ok: false, reason: setupError(e) }
    }
  })

  orca.panels.handle('code.read', async ({ ask, note, dir }) => {
    const project = await current()
    if (project.kind === 'remote') return { ok: false, remote: true }
    if (project.kind !== 'ok') return { ok: false, reason: notLocal(project) }
    const at = await noteFor(project, note, dir)
    if ('reason' in at) return { ok: false, reason: at.reason }
    const clean = cleanCodeAsk(ask)
    if (!clean) return { ok: false, reason: 'bad version id' }
    try {
      return { ok: true, out: await store.readCode(at.root, clean) }
    } catch (e) {
      return { ok: false, reason: message(e) }
    }
  })

  orca.panels.handle('artifact.make', async ({ spec, note, dir }) => {
    const project = await current()
    if (project.kind === 'remote') return { ok: false, remote: true }
    if (project.kind !== 'ok') return { ok: false, reason: notLocal(project) }
    const at = await noteFor(project, note, dir)
    if ('reason' in at) return { ok: false, reason: at.reason }
    const clean = cleanSpec(spec)
    if (!clean) return { ok: false, reason: 'bad artifact spec' }
    try {
      return { ok: true, out: await store.makeArtifact(at.root, clean) }
    } catch (e) {
      return { ok: false, reason: message(e) }
    }
  })

  orca.panels.handle('hparams.read', async ({ file, note, dir }) => {
    const project = await current()
    if (project.kind === 'remote') return { ok: false, remote: true }
    if (project.kind !== 'ok') return { ok: false, reason: notLocal(project) }
    const at = await noteFor(project, note, dir)
    if ('reason' in at) return { ok: false, reason: at.reason }
    try {
      const hp = await store.readHparams(at.root, file ?? '')
      return hp ? { ok: true, hparams: hp } : { ok: true }
    } catch (e) {
      return { ok: false, reason: hparamsError(e) }
    }
  })
  orca.panels.handle('hparams.write', async ({ file, edits, mtime, note, dir }) => {
    const project = await current()
    if (project.kind === 'remote') return { ok: false, remote: true }
    if (project.kind !== 'ok') return { ok: false, reason: notLocal(project) }
    const at = await noteFor(project, note, dir)
    if ('reason' in at) return { ok: false, reason: at.reason }
    const hp = cleanHpEdit({ file, edits, mtime })
    if (!hp) return { ok: false, reason: t('w.hp.bad') }
    try {
      return { ok: true, hparams: await store.writeHparams(at.root, hp.file, hp.edits, hp.mtime) }
    } catch (e) {
      return { ok: false, reason: hparamsError(e), ...(e instanceof store.HparamsError && e.code === 'changed' ? { changed: true } : {}) }
    }
  })
  orca.panels.handle('docker.containers', async (input) => {
    const project = await current()
    if (project.kind === 'remote') return { ok: false, remote: true, containers: [] }
    if (project.kind !== 'ok') return { ok: false, containers: [], error: notLocal(project) }
    const r = await store.dockerContainers(store.noteRoot(project.root, input.dir ?? '') ?? project.root)
    return { ok: !r.error, containers: r.containers, ...(r.error ? { error: r.error } : {}) }
  })
  orca.panels.handle('docker.images', async () => {
    const project = await current()
    if (project.kind === 'remote') return { ok: false, remote: true, images: [] }
    const r = await store.dockerImages()
    return { ok: !r.error, images: r.images, ...(r.error ? { error: r.error } : {}) }
  })
  orca.panels.handle('agent.models', async () => ({ codex: await codexModels() }))
  orca.panels.handle('chat.send', async (input) => chatSend(input))

  orca.panels.handle('project.setup', async ({ agentFiles }) => {
    const project = await requireLocal()
    const root = await noteDirOf(project)
    // the agent rules go at the top of the project, whichever note is set up
    await store.setup(root, { agentFiles: agentFiles && root === project.root, lang: getLang() })
    if (agentFiles && root !== project.root) await store.writeRules(project.root, getLang())
    await store.ensureGit(project.root).catch((e: unknown) => log(`git init: ${setupError(e)}`)) // the note says so
    startWatch(root, true)
    await refreshStatusBar(project)
    return stateOf(project)
  })

  orca.panels.handle('version.detail', async ({ id }) => {
    const project = await requireLocal()
    return store.versionDetail(await noteDirOf(project), id ?? null)
  })

  orca.panels.handle('version.update', async ({ id, status, result }) => {
    const project = await requireLocal()
    await store.updateVersion(await noteDirOf(project), id, { status, result })
    return stateOf(project)
  })

  orca.panels.handle('dashboard.open', async ({ id }) => openDashboard(id))

  // an image or video a run kept: only a path under .rnote/media/, and locally only a file there
  orca.panels.handle('media.open', async ({ path, dir }) => {
    if (!mediaPathOk(path)) return { opened: false, reason: t('w.mediaBad') }
    const folder = cleanNoteDir(dir ?? '')
    if (folder === null) return { opened: false, reason: t('w.mediaBad') }
    const project = await current()
    if (project.kind !== 'ok' && project.kind !== 'remote') return { opened: false, reason: notLocal(project) }
    if (project.kind === 'ok') {
      const root = store.noteRoot(project.root, folder)!
      try {
        const base = (await realpath(join(root, store.DIR, 'media'))) + sep
        const file = join(root, ...path.split('/'))
        if (!(await realpath(file)).startsWith(base) || !(await stat(file)).isFile()) return { opened: false, reason: t('w.mediaBad') }
      } catch {
        return { opened: false, reason: t('w.mediaMissing') }
      }
    }
    try {
      await withWorkspace(project, 'editor.open', (workspaceId) => orca.host.call('editor.open', { workspaceId, path: folder ? `${folder}/${path}` : path }))
      return { opened: true }
    } catch (e) {
      return { opened: false, reason: message(e) }
    }
  })

  // the paper's PDF: a .pdf inside the project (not under .rnote/), and locally only a file there
  orca.panels.handle('paper.pdf', async ({ path, dir }) => {
    if (!paperPdfPathOk(path)) return { opened: false, reason: t('w.pdfBad') }
    const folder = cleanNoteDir(dir ?? '')
    if (folder === null) return { opened: false, reason: t('w.pdfBad') }
    const project = await current()
    if (project.kind !== 'ok' && project.kind !== 'remote') return { opened: false, reason: notLocal(project) }
    if (project.kind === 'ok') {
      const root = store.noteRoot(project.root, folder)!
      try {
        const base = (await realpath(root)) + sep
        const file = await realpath(join(root, ...path.split('/')))
        if (!file.startsWith(base) || file.startsWith(join(base, store.DIR) + sep) || !(await stat(file)).isFile()) return { opened: false, reason: t('w.pdfBad') }
      } catch {
        return { opened: false, reason: t('w.pdfMissing') }
      }
    }
    try {
      await withWorkspace(project, 'editor.open', (workspaceId) => orca.host.call('editor.open', { workspaceId, path: folder ? `${folder}/${path}` : path }))
      return { opened: true }
    } catch (e) {
      return { opened: false, reason: message(e) }
    }
  })

  orca.panels.handle('dashboard.selected', async () => {
    if (selected === null) {
      const stored = await orca.storage.get(SELECTED_KEY)
      selected = typeof stored === 'string' ? stored : null
    }
    return { id: selected }
  })

  orca.panels.handle('bundle.report', async ({ versions, overview, dir, notes }) => {
    const project = await current()
    if (project.kind !== 'remote') return { ok: true } // local projects are read from disk
    const folder = cleanNoteDir(dir ?? '')
    if (folder === null) return { ok: false }
    // the note reports its versions when its records change, and its overview when the note does
    const before = await reportFor(project, folder)
    const report: Report = {
      versions: Array.isArray(versions) ? versions : before?.versions ?? null,
      at: Date.now(),
      overview: overview !== undefined ? cleanOverview(overview) : before?.overview ?? null
    }
    reports.set(REPORT_KEY(project.workspaceId, folder), report)
    await orca.storage.set(REPORT_KEY(project.workspaceId, folder), report)
    // the notes the server helper wrote into it: the panel lists them
    if (Array.isArray(notes)) await orca.storage.set(`notes:${project.workspaceId}`, normNotes(notes))
    orca.panels.post('history.changed', { root: project.workspaceId })
    await refreshStatusBar(project)
    return { ok: true }
  })

  // ---------------------------------------------------------------- several notes
  // A project may hold several notes, one per folder (src/notes.ts). The panel lists them; the
  // one picked is what it shows, what the status bar follows and what "Open" opens.

  orca.panels.handle('note.open', async ({ dir }) => {
    const folder = cleanNoteDir(dir)
    if (folder === null) return { opened: false, reason: t('w.noteBad') }
    const project = await current()
    if (project.kind !== 'ok' && project.kind !== 'remote') return { opened: false, reason: notLocal(project) }
    await orca.storage.set(NOTE_KEY(project.workspaceId), folder)
    const r = folder ? await openNote(project, folder) : await openHub()
    await current() // watch the note now picked
    orca.panels.post('history.changed', { root: project.workspaceId })
    await refreshStatusBar(project)
    return r.reason ? { opened: r.opened, reason: r.reason } : { opened: r.opened }
  })

  /**
   * "New note": here, the folder and its note are made and opened at once. A project on another
   * computer can't be written from here: the note open there queues it for the server helper
   * (it asks with `note.pending`), which makes it and the note then opens the new one.
   */
  orca.panels.handle('note.create', async ({ dir, title }) => {
    const project = await current()
    if (project.kind !== 'ok' && project.kind !== 'remote') return { ok: false, reason: notLocal(project) }
    const folder = cleanNoteDir(dir)
    const notes = await notesOf(project)
    const problem = folder === null ? 'bad' : noteDirProblem(folder, notes.map((n) => n.dir))
    if (problem) return { ok: false, reason: t(`w.note.${problem}` as MessageKey, { dir: String(dir ?? '') }) }
    const name = String(title ?? '').trim().slice(0, 200)
    if (project.kind === 'ok') {
      try {
        await store.createNote(project.root, { dir: folder!, title: name }, getLang())
      } catch (e) {
        return { ok: false, reason: e instanceof store.NoteError ? t(`w.note.${e.code}` as MessageKey, { dir: folder! }) : message(e) }
      }
      await orca.storage.set(NOTE_KEY(project.workspaceId), folder!)
      const r = await openNote(project, folder!)
      await current()
      orca.panels.post('history.changed', { root: project.workspaceId })
      await refreshStatusBar(project)
      return r.opened ? { ok: true, dir: folder! } : { ok: false, reason: r.reason }
    }
    await orca.storage.set(PENDING_NOTE_KEY(project.workspaceId), { dir: folder!, title: name, at: Date.now() })
    // the note open (or the project's, opened now) picks it up
    const r = await openHub()
    orca.panels.post('note.pending', {})
    return r.opened ? { ok: true, queued: true, dir: folder! } : { ok: false, reason: r.reason ?? t('w.cannotOpen') }
  })

  /** A remote project's new note, waiting: handed once to the note that asks (it queues it). */
  orca.panels.handle('note.pending', async () => {
    const project = await current()
    if (project.kind !== 'remote') return { note: null }
    const key = PENDING_NOTE_KEY(project.workspaceId)
    const p = (await orca.storage.get(key)) as { dir?: unknown; title?: unknown; at?: unknown } | null
    if (!p) return { note: null }
    await orca.storage.set(key, null)
    const folder = cleanNoteDir(p.dir)
    if (!folder || Date.now() - Number(p.at) > PENDING_NOTE_MS) return { note: null }
    return { note: { dir: folder, title: typeof p.title === 'string' ? p.title : '' } }
  })

  orca.commands.register('rnote.open', async () => {
    const r = await openHub()
    return r.opened ? t('w.hubOpened') : r.reason ?? t('w.cannotOpen')
  })

  orca.commands.register('rnote.setup', async () => {
    const project = await requireLocal()
    const root = await noteDirOf(project)
    try {
      await store.prepareProject(project.root, root, getLang())
    } catch (e) {
      throw new Error(setupError(e))
    }
    startWatch(root, true)
    await refreshStatusBar(project)
    return t('w.setupDone', { name: project.name })
  })

  orca.storage.onDidChange(({ key }) => {
    if (key === LANG_KEY) void refreshStatusBar(lastProject)
  })

  // ---------------------------------------------------------------- server helper
  // Runs wherever this worker runs; it only matters on an Orca server used from another computer,
  // where it launches the agents the hub queued in each workspace's .rnote/project.rnote.

  /** This machine's docker images for the helper's stamp, asked at most once a minute. */
  let imagesCache: { at: number; images: DockerImage[] | null; ps: string | null } = { at: 0, images: null, ps: null }
  async function helperImages(): Promise<{ images: DockerImage[] | null; ps: string | null }> {
    if (Date.now() - imagesCache.at > 60000) {
      const [r, ps] = await Promise.all([store.dockerImages(), store.dockerPs()])
      // no docker here: nothing to stamp (an earlier stamp is kept)
      imagesCache = { at: Date.now(), images: r.error ? null : r.images, ps: ps.error ? null : ps.text }
    }
    return imagesCache
  }

  /** Each note's folder → its project's folder and its own folder name there. */
  const helperNotes = new Map<string, { base: string; dir: string }>()

  function helperSchedule(root: string, workspaceId: string): void {
    const prev = helperDebounce.get(root)
    if (prev) clearTimeout(prev)
    helperDebounce.set(
      root,
      setTimeout(() => {
        helperDebounce.delete(root)
        const at = helperNotes.get(root) ?? { base: root, dir: '' }
        Promise.all([codexModels(), helperImages(), store.listNotes(at.base)])
          .then(([models, docker, notes]) =>
            helperPass(root, (agent, prompt, choice) => launchAgent(workspaceId, agent, prompt, choice, root, at.base), PLUGIN_VERSION, () => Date.now(), models, async (command, job) => {
              try {
                const id = await store.startJob(root, command, job)
                log(`helper: job ${id} started in ${root}`)
                return id
              } catch (e) {
                throw new Error(jobError(e))
              }
            }, docker.images, docker.ps, {
              dir: at.dir,
              // a lone note in .rnote/ has no list to show
              notes: notes.some((n) => n.dir) ? notes : [],
              prepare: async (lang) => {
                try {
                  await store.prepareProject(at.base, root, lang)
                  log(`helper: set up ${root}`)
                } catch (e) {
                  throw new Error(setupError(e))
                }
              },
              create: async (note) => {
                await store.createNote(at.base, note, (await store.toolsLang(at.base)) ?? getLang())
                log(`helper: started note ${note.dir} in ${at.base}`)
              }
            })
          )
          .then((r) => {
            if (r.launched) log(`helper: launched ${r.launched} agent request(s) in ${root}`)
            // a new note: watch it, and every note's list gains it
            if (r.notes) setTimeout(() => void helperScan(), 200)
          })
          .catch((e: unknown) => log(`helper ${root}: ${message(e)}`))
      }, 300)
    )
  }

  function hparamsError(e: unknown): string {
    if (e instanceof store.HparamsError) return t(`w.hp.${e.code}` as MessageKey, { file: e.message })
    return message(e)
  }

  function setupError(e: unknown): string {
    if (e instanceof store.GitInitError) return t(`w.git.${e.code}` as MessageKey, { error: e.message })
    return message(e)
  }

  function jobError(e: unknown): string {
    if (e instanceof store.JobStartError) {
      if (e.code === 'not-set-up') return t('w.job.notSetUp')
      if (e.code === 'no-python') return t('w.job.noPython')
      return t('w.job.failed', { detail: e.message })
    }
    return t('w.job.failed', { detail: message(e) })
  }

  async function helperScan(): Promise<void> {
    let rows: ListRow[]
    try {
      rows = (await orca.host.call('workspace.list')).workspaces
    } catch {
      return
    }
    const seen = new Set<string>()
    for (const w of rows) {
      if ((w.hostId && w.hostId !== 'local') || !w.path || isWslPath(w.path)) continue
      // the project's own note, and each note in a folder of it
      const roots = [{ root: w.path, dir: '' }, ...(await store.readNotes(w.path)).map((n) => ({ root: store.noteRoot(w.path, n.dir)!, dir: n.dir }))]
      for (const { root, dir } of roots) {
        seen.add(root)
        helperNotes.set(root, { base: w.path, dir })
        // a pass now and then also re-reads the config an agent may have changed
        if (helperWatches.has(root)) {
          helperSchedule(root, w.id)
          continue
        }
        if (!(await store.hasDir(root))) continue
        if (gen !== generation) return
        if (helperWatches.has(root)) continue
        try {
          const watcher = watch(join(root, store.DIR), (_event, file) => {
            if (String(file ?? '') === HUB_FILE) helperSchedule(root, w.id)
          })
          watcher.on('error', (e) => log(`helper watch ${root}: ${e.message}`))
          helperWatches.set(root, watcher)
        } catch (e) {
          log(`helper cannot watch ${root}: ${message(e)}`)
          continue
        }
        helperSchedule(root, w.id)
        store.refreshChatWait(root).then((done) => (done ? log(`helper: updated chat_wait.py in ${root}`) : undefined)).catch((e: unknown) => log(`chat_wait.py ${root}: ${message(e)}`))
        store.refreshTools(root).then((files) => (files.length ? log(`helper: updated ${files.length} rnote file(s) in ${root}`) : undefined)).catch((e: unknown) => log(`rnote tools ${root}: ${message(e)}`))
      }
    }
    for (const [root, watcher] of helperWatches) {
      if (seen.has(root)) continue
      watcher.close()
      helperWatches.delete(root)
      helperNotes.delete(root)
    }
  }

  /**
   * A PC can't create files in a server's project, so a project new to this computer gets its empty
   * note here: only a folder with nothing in it, and only the first time it is listed (a note the
   * person removes stays removed). The first pass ever only remembers what is already there.
   */
  let seeding = false
  async function seedNewProjects(): Promise<void> {
    if (seeding) return
    seeding = true
    try {
      const { workspaces, truncated } = await orca.host.call('workspace.list')
      const here = workspaces.filter((w) => w.kind === 'folder' && w.path && (!w.hostId || w.hostId === 'local') && !isWslPath(w.path))
      const stored = await orca.storage.get(KNOWN_KEY)
      const known = Array.isArray(stored) ? new Set(stored.map(String)) : null
      const fresh = here.filter((w) => !known?.has(w.id))
      const gone = !truncated && here.length > 0 && !!known && [...known].some((id) => !here.some((w) => w.id === id))
      if (gen !== generation || (known && !fresh.length && !gone)) return
      await orca.storage.set(KNOWN_KEY, [...new Set([...(known && !gone ? known : []), ...here.map((w) => w.id)])])
      let made = false
      for (const w of known ? fresh : []) {
        if (!(await store.isEmptyDir(w.path))) continue
        await store.ensureHub(w.path)
        made = true
        log(`helper: started a note in the new project ${w.path}`)
      }
      if (made) await helperScan() // watched and stamped before a PC opens it
    } catch (e) {
      log(`new projects: ${message(e)}`)
    } finally {
      seeding = false
    }
  }

  void helperScan()
  helperTimer = setInterval(() => void helperScan(), HELPER_RESCAN_MS)
  void seedNewProjects()
  seedTimer = setInterval(() => void seedNewProjects(), NEW_PROJECT_MS)

  orca.events.on('workspace.changed', async () => {
    try {
      await refreshStatusBar(await current())
    } catch (e) {
      log(`workspace.changed: ${message(e)}`)
    }
  })
}

export function deactivate(): void {
  generation++
  if (helperTimer) clearInterval(helperTimer)
  helperTimer = null
  if (seedTimer) clearInterval(seedTimer)
  seedTimer = null
  for (const w of helperWatches.values()) w.close()
  helperWatches.clear()
  for (const tm of helperDebounce.values()) clearTimeout(tm)
  helperDebounce.clear()
  resetHelperState()
  pendingLaunches.length = 0
  codexCache = null
  if (debounce) clearTimeout(debounce)
  debounce = null
  if (hubDebounce) clearTimeout(hubDebounce)
  hubDebounce = null
  watched?.watcher.close()
  watched = null
}
