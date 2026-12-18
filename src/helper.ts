// The server helper. When Orca runs on a server and you use it from a PC, the PC's plugin can't
// start agents in the server's workspaces. The same plugin installed on the server's Orca can: it
// watches each workspace's .rnote/project.rnote, and when the hub (on the PC) has queued a request
// and the file is saved, it launches Claude Code / Codex there and marks the request.
//
// A request in a file can come from anyone who can write that file (a git pull, a collaborator),
// so the helper only runs requests that are fresh (made in the last few minutes) and carry its
// current nonce, which changes after every use. The agent runs in an ordinary Orca terminal, with
// the person's own permission settings, where its work is visible.
import { HELPER_PROTOCOL, KEEP_REQUESTS, newNonce, requestRunnable, type AgentRequest, type Hub, type JobStart } from './hub'
import { cleanSpec } from './artifacts'
import { cleanChoice, encodeModelList, type ModelChoice, type ModelOption } from './models'
import { AGENTS, type AgentId } from './prompts'
import type { HpFile } from './hparams'
import type { Lang } from './i18n'
import { parseDockerContainers, type DockerImage } from './runner'
import type { NoteEntry } from './notes'
import { promises as fs } from 'node:fs'
import { hostname } from 'node:os'
import * as store from './store'

/** Starts the agent; resolves to its terminal when known. */
export type Launch = (agent: AgentId, prompt: string, choice: ModelChoice) => Promise<string | void>
/** Starts a training run (rnote.py run) in the project; resolves to its job id. */
export type StartJob = (command: string, job: JobStart) => Promise<string>
/** Where this note is in the project and what notes the project has (stamped into the file), and
 *  how to start a new one or set this one up there (`note` and `setup` requests). */
export type NotePlace = {
  dir: string
  notes: NoteEntry[]
  create?: (note: { dir: string; title: string }) => Promise<void>
  /** Gets the project ready for experiments (a `setup` request). */
  prepare?: (lang: Lang) => Promise<void>
}

const isJob = (r: AgentRequest) => r.kind === 'job'
const isHparams = (r: AgentRequest) => r.kind === 'hparams'
const isVersion = (r: AgentRequest) => r.kind === 'version'
const isNote = (r: AgentRequest) => r.kind === 'note'
const isArtifact = (r: AgentRequest) => r.kind === 'artifact'
const isCode = (r: AgentRequest) => r.kind === 'code'
const isSetup = (r: AgentRequest) => r.kind === 'setup'

/** The config the note names (or one found), as the helper stamps it; null when there is none. */
async function hparamsStamp(root: string, file: string): Promise<HpFile | null> {
  try {
    return await store.readHparams(root, file)
  } catch {
    return null
  }
}


export const CHAT_ID_RE = /^c-[a-z0-9]{4,40}$/

/** Requests launched (or being launched) by this worker; never run twice. */
const handled = new Set<string>()

export function resetHelperState(): void {
  handled.clear()
}

function trimHandled(hub: Hub): void {
  const pending = hub.requests.filter((r) => r.status === 'pending')
  const done = hub.requests.filter((r) => r.status !== 'pending').slice(-KEEP_REQUESTS)
  hub.requests = [...done, ...pending]
}

/**
 * One pass over one project's hub: launch what may run, expire what may not, and keep the helper
 * stamp (protocol, version, nonce) current. Writes the file only when something changed.
 */
/** A process on this machine is still running. */
function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as { code?: string }).code === 'EPERM'
  }
}

/**
 * The conversation's agent ran on this machine and its process is gone (its terminal was closed
 * while it answered): its listener is stale, so the next message must start a new agent.
 */
export function listenerGone(l: Hub['listener'], host = hostname(), alive = processAlive): boolean {
  return !!l && !!l.pid && !!l.host && l.host === host && !alive(l.pid)
}

export async function helperPass(
  root: string,
  launch: Launch,
  version: string,
  now = () => Date.now(),
  /** Codex's models on this machine, stamped so the PC can offer them. */
  codexModels: ModelOption[] = [],
  startJob?: StartJob,
  /** The server's docker images, stamped so the PC can offer them (null: unknown, keep the stamp). */
  dockerImages: DockerImage[] | null = null,
  /** `docker ps -a` output (store.dockerPs), stamped as this project's container list (null: keep). */
  dockerPs: string | null = null,
  /** The note's folder and the project's notes (none: leave what the file says). */
  place?: NotePlace
): Promise<{ launched: number; wrote: boolean; notes?: boolean }> {
  let hub = await store.readHub(root)
  if (!hub) return { launched: 0, wrote: false }
  // the note shows the records it carries: put them there when it has none yet
  if (!hub.records && (await store.isInitialized(root)) && (await store.writeBundle(root))) hub = (await store.readHub(root)) ?? hub
  const nonce = hub.helper?.nonce ?? ''
  const pending = hub.requests.filter((r) => r.status === 'pending' && !handled.has(r.id))
  // compared as stored (ids and efforts), since labels aren't kept in the file
  const modelsKey = (m: ModelOption[] | undefined) => JSON.stringify(encodeModelList(m ?? []))
  let hparams = await hparamsStamp(root, hub.runner.config)
  let realRoot = root
  try {
    realRoot = await fs.realpath(root)
  } catch {
    // keep the path as given
  }
  const containers = dockerPs === null ? null : parseDockerContainers(dockerPs, realRoot)
  let noGit = !(await store.hasGit(root))
  const stale =
    (hub.helper?.noGit ?? false) !== noGit ||
    !hub.helper ||
    hub.helper.protocol !== HELPER_PROTOCOL ||
    hub.helper.version !== version ||
    !hub.helper.nonce ||
    modelsKey(hub.helper.codexModels) !== modelsKey(codexModels) ||
    (dockerImages !== null && JSON.stringify(hub.helper.dockerImages ?? []) !== JSON.stringify(dockerImages)) ||
    JSON.stringify(hub.helper.hparams ?? null) !== JSON.stringify(hparams) ||
    (containers !== null && JSON.stringify(hub.helper.dockerContainers ?? []) !== JSON.stringify(containers))
  const placeStale = !!place && (hub.dir !== place.dir || JSON.stringify(hub.notes) !== JSON.stringify(place.notes))
  // an uploaded PDF goes into the project, and out of the note file
  const docsWritten = await store.writeDocs(root, hub.docs).catch(() => new Map<string, string>())
  const gone = listenerGone(hub.listener) ? hub.listener!.token : ''
  if (!pending.length && !stale && !placeStale && !docsWritten.size && !gone) return { launched: 0, wrote: false }

  const outcomes = new Map<string, { status: 'sent' | 'failed' | 'expired'; error: string; terminalId?: string }>()
  let createdNote = false
  for (const r of pending) {
    handled.add(r.id)
    const valid = isJob(r) ? !!r.job && !!startJob : isHparams(r) ? !!r.hparams : isVersion(r) ? !!r.version : isNote(r) ? !!r.note && !!place?.create : isArtifact(r) ? !!cleanSpec(r.artifact) : isCode(r) ? !!r.code : isSetup(r) ? (r.prompt === 'ko' || r.prompt === 'en') && !!place?.prepare : AGENTS.includes(r.agent as AgentId)
    if (!valid || !requestRunnable(r, nonce, now())) {
      outcomes.set(r.id, { status: 'expired', error: '' })
      continue
    }
    if (isHparams(r)) {
      try {
        const hp = r.hparams!
        await store.writeHparams(root, hp.file, hp.edits, hp.mtime)
        hparams = await hparamsStamp(root, hub.runner.config)
        outcomes.set(r.id, { status: 'sent', error: '' })
      } catch (e) {
        outcomes.set(r.id, { status: 'failed', error: (e instanceof store.HparamsError ? `${e.code}: ${e.message}` : e instanceof Error ? e.message : String(e)).slice(0, 500) })
      }
      continue
    }
    if (isVersion(r)) {
      try {
        await store.draftVersion(root, { ...r.version!, author: 'user' })
        outcomes.set(r.id, { status: 'sent', error: '' })
      } catch (e) {
        outcomes.set(r.id, { status: 'failed', error: (e instanceof Error ? e.message : String(e)).slice(0, 1500) })
      }
      continue
    }
    if (isNote(r)) {
      try {
        await place!.create!(r.note!)
        createdNote = true
        outcomes.set(r.id, { status: 'sent', error: '' })
      } catch (e) {
        outcomes.set(r.id, { status: 'failed', error: (e instanceof Error ? e.message : String(e)).slice(0, 500) })
      }
      continue
    }
    if (isArtifact(r)) {
      try {
        await store.makeArtifact(root, cleanSpec(r.artifact)!)
        outcomes.set(r.id, { status: 'sent', error: '' })
      } catch (e) {
        outcomes.set(r.id, { status: 'failed', error: (e instanceof Error ? e.message : String(e)).slice(0, 1500) })
      }
      continue
    }
    if (isCode(r)) {
      try {
        await store.readCode(root, r.code!)
        outcomes.set(r.id, { status: 'sent', error: '' })
      } catch (e) {
        outcomes.set(r.id, { status: 'failed', error: (e instanceof Error ? e.message : String(e)).slice(0, 500) })
      }
      continue
    }
    if (isSetup(r)) {
      try {
        await place!.prepare!(r.prompt as Lang)
        outcomes.set(r.id, { status: 'sent', error: '' })
      } catch (e) {
        outcomes.set(r.id, { status: 'failed', error: (e instanceof Error ? e.message : String(e)).slice(0, 500) })
      }
      continue
    }
    if (isJob(r)) {
      try {
        await startJob!(r.prompt, r.job!)
        outcomes.set(r.id, { status: 'sent', error: '' })
      } catch (e) {
        outcomes.set(r.id, { status: 'failed', error: (e instanceof Error ? e.message : String(e)).slice(0, 2000) })
      }
      continue
    }
    try {
      const terminalId = await launch(r.agent as AgentId, r.prompt, cleanChoice(r.agent as AgentId, r))
      outcomes.set(r.id, { status: 'sent', error: '', ...(typeof terminalId === 'string' && terminalId ? { terminalId } : {}) })
    } catch (e) {
      outcomes.set(r.id, { status: 'failed', error: e instanceof Error ? e.message : String(e) })
    }
  }
  if (outcomes.size) noGit = !(await store.hasGit(root))
  const used = [...outcomes.values()].some((o) => o.status === 'sent' || o.status === 'failed')
  const at = new Date(now()).toISOString()
  const wrote = await store.updateHub(root, (h) => {
    for (const r of h.requests) {
      const o = outcomes.get(r.id)
      if (!o || r.status !== 'pending') continue
      r.status = o.status
      r.error = o.error
      r.handledAt = at
      r.prompt = ''
      if (o.terminalId) r.terminalId = o.terminalId
    }
    trimHandled(h)
    if (gone && h.listener?.token === gone) h.listener = null
    const images = dockerImages ?? h.helper?.dockerImages ?? []
    const prevContainers = h.helper?.dockerContainers ?? []
    h.helper = {
      protocol: HELPER_PROTOCOL,
      version,
      // a nonce is single-use: once a request ran with it, a copy of the file can't replay it
      nonce: used || !h.helper?.nonce ? newNonce() : h.helper.nonce,
      seenAt: at,
      ...(codexModels.length ? { codexModels } : {})
    }
    if (images.length) h.helper.dockerImages = images
    if (hparams) h.helper.hparams = hparams
    if (noGit) h.helper.noGit = true
    const ctrs = containers ?? prevContainers
    if (ctrs.length) h.helper.dockerContainers = ctrs
    if (place) {
      h.dir = place.dir
      h.notes = place.notes
    }
    for (const d of h.docs) {
      const file = docsWritten.get(d.id)
      if (!file) continue
      d.file = file
      d.data = ''
    }
  })
  const launched = pending.filter((r) => !isNote(r) && !isArtifact(r) && !isSetup(r) && !isCode(r) && outcomes.get(r.id)?.status === 'sent').length
  return { launched, wrote, ...(createdNote ? { notes: true } : {}) }
}
