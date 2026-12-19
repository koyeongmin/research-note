// Reads and writes <project>/.rnote/ on disk. Pure Node: no Orca calls, so tests run it on a
// temporary folder. The worker (src/worker.ts) decides which project root to use.
import { artifactArgs, type ArtifactSpec } from './artifacts'
import { codeArgs, type CodeAsk } from './code'
import { CHAT_WAIT_FILE, CHAT_WAIT_PY } from './chat-wait'
import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { agentGuideEn, agentGuideKo, agentRulesEn, agentRulesKo, paperGuideEn, paperGuideKo, projectGitignore, rnotePy } from './generated/assets'
import { docFileName, type DesignDoc } from './docs'
import { encodeHub, HUB_FILE, hubTemplate, JOB_ID_RE, normalizeHub, type Hub, type JobStart } from './hub'
import type { Lang } from './i18n'
import { cleanNoteDir, encodeNotes, normNotes, noteDirProblem, NOTES_FILE, type NoteEntry } from './notes'
import { builtinSkillText, type SkillStage } from './skills'
import { applyHparams, cleanHpPath, hpFormat, HP_CANDIDATES, HP_DIRS, HP_MAX_BYTES, type HpFile } from './hparams'
import { DOCKER_IMAGES_FORMAT, DOCKER_PS_FORMAT, parseDockerContainers, parseDockerImages, type DockerContainer, type DockerImage } from './runner'
import {
  detailOf,
  effectiveArchitecture,
  effectiveDataflow,
  effectiveHparams,
  hparamChanges,
  hparamTableOf,
  makeBundle,
  sortVersions,
  STATUSES,
  summarize,
  summarizeRun,
  thin,
  THUMB_BUDGET,
  THUMB_FILE_MAX,
  thumbMime,
  thumbPicks
} from './derive'
import type { EvalRecord, RunRecord, VersionDetail, VersionRecord, VersionStatus } from './model'

// re-exported for callers that used them from here
export { effectiveArchitecture, effectiveDataflow, effectiveHparams, hparamChanges, summarize, summarizeRun, thin }

export const DIR = '.rnote'
export const DASHBOARD_FILE = 'dashboard.rnote'
const VERSION_FILE = /^v(\d+)\.json$/
const RULES_START = '<!-- rnote:start'
const RULES_END = '<!-- rnote:end -->'
/** The plugin was called DL Version Tracker; its folder and rules block are migrated on setup. */
const LEGACY_NAME = 'dlvt'
const LEGACY_RULES: [string, string] = [`<!-- ${LEGACY_NAME}:start`, `<!-- ${LEGACY_NAME}:end -->`]

export const paths = (root: string) => ({
  base: join(root, DIR),
  versions: join(root, DIR, 'versions'),
  runs: join(root, DIR, 'runs'),
  helper: join(root, DIR, 'rnote.py'),
  guide: join(root, DIR, 'AGENT_GUIDE.md'),
  paperGuide: join(root, DIR, 'PAPER_GUIDE.md'),
  skills: join(root, DIR, 'skills'),
  dashboard: join(root, DIR, DASHBOARD_FILE),
  hub: join(root, DIR, HUB_FILE)
})

// ------------------------------------------------------------------ reading, with an mtime cache

type Cached<T> = { mtimeMs: number; size: number; value: T }
const cache = new Map<string, Cached<unknown>>()

async function readJsonCached<T>(file: string): Promise<T | null> {
  let stat
  try {
    stat = await fs.stat(file)
  } catch {
    cache.delete(file)
    return null
  }
  const hit = cache.get(file)
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.value as T
  try {
    const value = JSON.parse(await fs.readFile(file, 'utf8')) as T
    cache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, value })
    return value
  } catch {
    return null // half-written (the helper writes atomically, but a hand edit may not) or broken
  }
}

async function listDir(dir: string): Promise<string[]> {
  try {
    return await fs.readdir(dir)
  } catch {
    return []
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await fs.access(file)
    return true
  } catch {
    return false
  }
}

/** Experiment recording is set up (the research hub alone creates .rnote/ but records nothing). */
export async function isInitialized(root: string): Promise<boolean> {
  const p = paths(root)
  return (await exists(p.versions)) || (await exists(p.runs)) || (await exists(p.helper))
}

/** .rnote/ exists, for any reason: watch inside it. */
export async function hasDir(root: string): Promise<boolean> {
  return exists(paths(root).base)
}

/** A folder that is there and holds nothing at all, hidden files included. */
export async function isEmptyDir(root: string): Promise<boolean> {
  try {
    return (await fs.readdir(root)).length === 0
  } catch {
    return false
  }
}

/** Creates .rnote/project.rnote if missing; returns true when it made it. */
export async function ensureHub(root: string): Promise<boolean> {
  const p = paths(root)
  if (await exists(p.hub)) return false
  await fs.mkdir(p.base, { recursive: true })
  try {
    await fs.writeFile(p.hub, hubTemplate(), { flag: 'wx' })
    return true
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw e
  }
}

export async function readVersions(root: string): Promise<VersionRecord[]> {
  const dir = paths(root).versions
  const names = (await listDir(dir)).filter((n) => VERSION_FILE.test(n))
  const records = await Promise.all(names.map((n) => readJsonCached<VersionRecord>(join(dir, n))))
  return sortVersions(records.filter((r): r is VersionRecord => !!r))
}

export async function readRuns(root: string): Promise<RunRecord[]> {
  const dir = paths(root).runs
  const names = (await listDir(dir)).filter((n) => n.endsWith('.json')).sort()
  const records = await Promise.all(names.map((n) => readJsonCached<RunRecord>(join(dir, n))))
  return records.filter((r): r is RunRecord => !!r && typeof r.id === 'string')
}

/** Evaluations of trained models (.rnote/evals/, written by rnote.evaluate / rnote.py eval). */
export async function readEvals(root: string): Promise<EvalRecord[]> {
  const dir = join(paths(root).base, 'evals')
  const names = (await listDir(dir)).filter((n) => n.endsWith('.json')).sort()
  const records = await Promise.all(names.map((n) => readJsonCached<EvalRecord>(join(dir, n))))
  return records.filter((e): e is EvalRecord => !!e && typeof e.id === 'string' && typeof e.version === 'string')
}

export async function versionDetail(root: string, id?: string | null): Promise<VersionDetail | null> {
  const [versions, runs] = await Promise.all([readVersions(root), readRuns(root)])
  return detailOf(versions, runs, id)
}

export async function hparamTable(root: string) {
  const [versions, runs] = await Promise.all([readVersions(root), readRuns(root)])
  return hparamTableOf(versions, runs)
}

// ------------------------------------------------------------------ writing

async function writeAtomic(file: string, text: string): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`
  await fs.writeFile(tmp, text, 'utf8')
  await fs.rename(tmp, file)
}

/** The tabs whose built-in skill is a file in .rnote/skills/ (the paper's is .rnote/PAPER_GUIDE.md). */
export const SKILL_FILE_STAGES: SkillStage[] = ['design', 'experiment', 'analysis', 'library']

/** Writes the built-in skills into .rnote/skills/<tab>.md for `rnote.py skill <tab>`; returns the files changed. */
async function writeSkillFiles(root: string, lang: Lang): Promise<string[]> {
  const dir = paths(root).skills
  await fs.mkdir(dir, { recursive: true })
  const done: string[] = []
  for (const stage of SKILL_FILE_STAGES) {
    const file = join(dir, `${stage}.md`)
    const next = builtinSkillText(stage, lang)
    let current: string | null = null
    try {
      current = await fs.readFile(file, 'utf8')
    } catch {
      current = null
    }
    if (current === next) continue
    await writeAtomic(file, next)
    done.push(file)
  }
  return done
}

/**
 * .rnote/agent/: what launched agents read, written before each launch. Long prompts (agent.launch
 * takes at most 4096 characters) and chat_wait.py, with which the design conversation's agent waits
 * for the next message. The folder ignores itself in git; prompts older than a day are removed.
 */
export const AGENT_DIR = 'agent'
const PROMPT_KEEP_MS = 24 * 60 * 60 * 1000

export async function prepareAgentDir(root: string): Promise<string> {
  const dir = join(paths(root).base, AGENT_DIR)
  await fs.mkdir(dir, { recursive: true })
  if (!(await exists(join(dir, '.gitignore')))) await writeAtomic(join(dir, '.gitignore'), '*\n')
  const script = join(dir, CHAT_WAIT_FILE)
  let current: string | null = null
  try {
    current = await fs.readFile(script, 'utf8')
  } catch {
    current = null
  }
  if (current !== CHAT_WAIT_PY) await writeAtomic(script, CHAT_WAIT_PY)
  return dir
}

/**
 * After a plugin update, a conversation's agent may still wait with the old chat_wait.py: replaces
 * it (only where one exists); the running copy sees the change and hands over to the new one.
 */
export async function refreshChatWait(root: string): Promise<boolean> {
  const script = join(paths(root).base, AGENT_DIR, CHAT_WAIT_FILE)
  let current: string
  try {
    current = await fs.readFile(script, 'utf8')
  } catch {
    return false
  }
  if (current === CHAT_WAIT_PY) return false
  await writeAtomic(script, CHAT_WAIT_PY)
  return true
}

/** Writes a prompt too long for agent.launch; returns its path relative to the project. */
export async function writePromptFile(root: string, prompt: string, now = Date.now()): Promise<string> {
  const dir = await prepareAgentDir(root)
  for (const name of await fs.readdir(dir)) {
    if (!/^p-\d+-[a-z0-9]+\.md$/.test(name)) continue
    const stamp = Number(name.split('-')[1])
    if (now - stamp > PROMPT_KEEP_MS) await fs.rm(join(dir, name), { force: true })
  }
  const name = `p-${now}-${Math.random().toString(36).slice(2, 8)}.md`
  await writeAtomic(join(dir, name), prompt)
  return `${DIR}/${AGENT_DIR}/${name}`
}

/** Replaces (or appends) the marked rules block in CLAUDE.md / AGENTS.md. */
const TEMPLATES: Record<Lang, { guide: string; rules: string; paper: string }> = {
  ko: { guide: agentGuideKo, rules: agentRulesKo, paper: paperGuideKo },
  en: { guide: agentGuideEn, rules: agentRulesEn, paper: paperGuideEn }
}

export function withRules(existing: string | null, lang: Lang = 'ko'): string {
  const block = TEMPLATES[lang].rules.trimEnd()
  if (existing === null || existing.trim() === '') return `${block}\n`
  for (const [startMark, endMark] of [[RULES_START, RULES_END], LEGACY_RULES]) {
    const start = existing.indexOf(startMark)
    const end = existing.indexOf(endMark)
    if (start !== -1 && end > start) return existing.slice(0, start) + block + existing.slice(end + endMark.length)
  }
  return `${existing.trimEnd()}\n\n${block}\n`
}

export async function hasRules(file: string): Promise<boolean> {
  try {
    return (await fs.readFile(file, 'utf8')).includes(RULES_START)
  } catch {
    return false
  }
}

export async function helperOutdated(root: string): Promise<boolean> {
  try {
    return (await fs.readFile(paths(root).helper, 'utf8')) !== rnotePy
  } catch {
    return false
  }
}

/** Every version and run as the JSON text the research note keeps (`records`); rnote.py's
 *  bundle_text writes the same. */
export function recordsText(versions: VersionRecord[], runs: RunRecord[], thumbs?: Map<string, string>, evals: EvalRecord[] = []): string {
  const { generatedAt: _, ...bundle } = makeBundle(versions, runs, '', thumbs, evals)
  return JSON.stringify(bundle)
}

/** The picked thumbnails (thumbPicks) as data URLs, within THUMB_BUDGET; only files inside
 *  .rnote/media/. rnote.py's _thumb_data reads the same. */
export async function thumbData(root: string, runs: RunRecord[], evals: EvalRecord[] = []): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const picks = thumbPicks(runs, evals)
  if (!picks.length) return out
  let media: string
  try {
    media = (await fs.realpath(join(paths(root).base, 'media'))) + sep
  } catch {
    return out
  }
  let used = 0
  for (const p of picks) {
    if (out.has(p)) continue
    const file = join(root, ...p.split('/'))
    let data: Buffer
    try {
      if (!(await fs.realpath(file)).startsWith(media)) continue
      const st = await fs.stat(file)
      if (!st.isFile() || st.size > THUMB_FILE_MAX) continue
      data = await fs.readFile(file)
    } catch {
      continue
    }
    const url = `data:${thumbMime(p)};base64,${data.toString('base64')}`
    if (used + url.length > THUMB_BUDGET) continue
    used += url.length
    out.set(p, url)
  }
  return out
}

/** Puts every record into the research note file (`records`), where its experiment tab draws them;
 *  unchanged records aren't written again. The older separate dashboard file is removed. */
export async function writeBundle(root: string): Promise<boolean> {
  const [versions, runs, evals] = await Promise.all([readVersions(root), readRuns(root), readEvals(root)])
  const text = recordsText(versions, runs, await thumbData(root, runs, evals), evals)
  await fs.rm(paths(root).dashboard, { force: true })
  const hub = await readHub(root)
  if (!hub) return false
  try {
    if (hub.records && JSON.stringify(JSON.parse(hub.records)) === text) return false
  } catch {
    // unreadable: write it again
  }
  return updateHub(root, (h) => { h.records = text })
}

const GITIGNORE = '*.tmp\n'

/** Moves a DL Version Tracker folder (.dlvt/) to .rnote/, keeping its records. */
export async function migrateLegacy(root: string): Promise<boolean> {
  const legacy = join(root, `.${LEGACY_NAME}`)
  if (!(await exists(legacy)) || (await exists(paths(root).base))) return false
  await fs.rename(legacy, paths(root).base)
  for (const stale of [`${LEGACY_NAME}.py`, `dashboard.${LEGACY_NAME}`]) await fs.rm(join(paths(root).base, stale), { force: true })
  return true
}

/** Creates .rnote/ and refreshes the helper and guide; never changes version or run records. */
export async function setup(root: string, opts: { agentFiles: boolean; lang?: Lang }): Promise<void> {
  const lang = opts.lang ?? 'ko'
  await migrateLegacy(root)
  const p = paths(root)
  await fs.mkdir(p.versions, { recursive: true })
  await fs.mkdir(p.runs, { recursive: true })
  await writeAtomic(p.helper, rnotePy)
  await writeAtomic(p.guide, TEMPLATES[lang].guide)
  await writeAtomic(p.paperGuide, TEMPLATES[lang].paper)
  await writeSkillFiles(root, lang)
  if (!(await exists(join(p.base, '.gitignore')))) await writeAtomic(join(p.base, '.gitignore'), GITIGNORE)
  await writeBundle(root)
  if (opts.agentFiles) await writeRules(root, lang)
}

/** A git repository holds `root` (its own, or one above it). Looks for .git itself: git also fails
 *  in a repository it doesn't trust, and that one must not get another inside. */
export async function hasGit(root: string): Promise<boolean> {
  let dir: string
  try {
    dir = await fs.realpath(root)
  } catch {
    dir = root
  }
  for (;;) {
    if (await exists(join(dir, '.git'))) return true
    const up = dirname(dir)
    if (up === dir) return false
    dir = up
  }
}

/** Every version keeps its code in git: starts a repository in a project without one, with a
 *  .gitignore for data and outputs when it has none. Commits nothing. True when it made one. */
export async function ensureGit(root: string): Promise<boolean> {
  if (await hasGit(root)) return false
  const real = await fs.realpath(root)
  if (real === dirname(real) || real === (await fs.realpath(homedir()).catch(() => homedir()))) throw new GitInitError('home')
  await new Promise<void>((resolve, reject) => {
    execFile('git', ['init', '-q'], { cwd: real, timeout: 30000, windowsHide: true }, (err, _out, stderr) => {
      if (!err) return resolve()
      reject(new GitInitError((err as NodeJS.ErrnoException).code === 'ENOENT' ? 'no-git' : 'failed', String(stderr || err.message).trim().slice(-500)))
    })
  })
  try {
    await fs.writeFile(join(real, '.gitignore'), projectGitignore, { flag: 'wx' })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
  return true
}

/** The tools are installed, but the project has no git repository and none could be made. */
export class GitInitError extends Error {
  constructor(
    readonly code: 'home' | 'no-git' | 'failed',
    detail = ''
  ) {
    super(detail || code)
  }
}

/**
 * Everything an experiment needs before its first run, in one go: the note's tools in `root`, the
 * agent rules at the top of the project, and git. Keeps what is there, so it can run again.
 */
export async function prepareProject(projectRoot: string, root: string, lang: Lang): Promise<void> {
  await setup(root, { agentFiles: root === projectRoot, lang })
  if (root !== projectRoot) await writeRules(projectRoot, lang)
  await ensureGit(projectRoot)
}

/** Puts the rules block into the project's CLAUDE.md and AGENTS.md (made when missing). */
export async function writeRules(root: string, lang: Lang): Promise<void> {
  for (const name of ['CLAUDE.md', 'AGENTS.md']) {
    const file = join(root, name)
    let current: string | null = null
    try {
      current = await fs.readFile(file, 'utf8')
    } catch {
      current = null
    }
    const next = withRules(current, lang)
    if (next !== current) await writeAtomic(file, next)
  }
}

/** The language the project's tools were set up in (its agent guide's), or null without one. */
export async function toolsLang(root: string): Promise<Lang | null> {
  try {
    return isKo(await fs.readFile(paths(root).guide, 'utf8')) ? 'ko' : 'en'
  } catch {
    return null
  }
}

const isKo = (text: string) => /[\uac00-\ud7a3]/.test(text)

/**
 * In a project already set up: brings .rnote/rnote.py, the agent guide and the marked rules block
 * in CLAUDE.md / AGENTS.md up to this plugin's (each in the language it was written in). The
 * server helper runs it, since a PC using the server can't press the panel's update button.
 * Returns the files rewritten.
 */
export async function refreshTools(root: string): Promise<string[]> {
  const p = paths(root)
  const done: string[] = []
  const rewrite = async (file: string, next: (current: string) => string): Promise<void> => {
    let current: string
    try {
      current = await fs.readFile(file, 'utf8')
    } catch {
      return
    }
    const text = next(current)
    if (text === current) return
    await writeAtomic(file, text)
    done.push(file)
  }
  await rewrite(p.helper, () => rnotePy)
  await rewrite(p.guide, (cur) => TEMPLATES[isKo(cur) ? 'ko' : 'en'].guide)
  // The paper guide came later: a project set up before it gets one, in its agent guide's language.
  let guideLang: Lang | null = null
  try {
    guideLang = isKo(await fs.readFile(p.guide, 'utf8')) ? 'ko' : 'en'
  } catch {
    guideLang = null
  }
  if (guideLang) {
    let current: string | null = null
    try {
      current = await fs.readFile(p.paperGuide, 'utf8')
    } catch {
      current = null
    }
    // its heading tells the language (the English guide quotes Korean examples)
    const next = TEMPLATES[current === null ? guideLang : isKo(current.split('\n')[0]) ? 'ko' : 'en'].paper
    if (next !== current) {
      await writeAtomic(p.paperGuide, next)
      done.push(p.paperGuide)
    }
    // the built-in skills came later still: in the agent guide's language
    done.push(...(await writeSkillFiles(root, guideLang)))
  }
  for (const name of ['CLAUDE.md', 'AGENTS.md']) {
    await rewrite(join(root, name), (cur) => {
      const start = cur.indexOf(RULES_START)
      const end = cur.indexOf(RULES_END)
      return start !== -1 && end > start ? withRules(cur, isKo(cur.slice(start, end)) ? 'ko' : 'en') : cur
    })
  }
  return done
}

/** The docker images on this machine; [] when docker isn't there (or can't be asked). */
export async function dockerImages(): Promise<{ images: DockerImage[]; error: string }> {
  return new Promise((resolve) => {
    execFile('docker', ['images', '--format', DOCKER_IMAGES_FORMAT], { timeout: 15000, windowsHide: true, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
      if (err) resolve({ images: [], error: (`${stderr}`.trim() || err.message).slice(0, 300) })
      else resolve({ images: parseDockerImages(`${stdout}`), error: '' })
    })
  })
}

// ------------------------------------------------------------------ hyperparameter config

export class HparamsError extends Error {
  constructor(
    readonly code: 'bad-path' | 'missing' | 'too-big' | 'changed' | 'bad-values',
    detail = ''
  ) {
    super(detail || code)
  }
}

/** The config's real path, only if it is a YAML/JSON file inside the project (links followed). */
async function hpPath(root: string, file: string): Promise<string> {
  const clean = cleanHpPath(file)
  if (!clean) throw new HparamsError('bad-path', file)
  let real: string
  let base: string
  try {
    real = await fs.realpath(join(root, clean))
    base = await fs.realpath(root)
  } catch {
    throw new HparamsError('missing', clean)
  }
  const rel = relative(base, real)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new HparamsError('bad-path', clean)
  return real
}

/** A config the note names none: the first of the usual names, else the first YAML/JSON in configs/. */
export async function findHparams(root: string): Promise<string> {
  for (const f of HP_CANDIDATES) if (await exists(join(root, f))) return f
  for (const dir of HP_DIRS) {
    let names: string[]
    try {
      names = (await fs.readdir(join(root, dir))).sort()
    } catch {
      continue
    }
    const hit = names.find((n) => hpFormat(n) && !n.startsWith('.'))
    if (hit) return `${dir}/${hit}`
  }
  return ''
}

/** The project's hyperparameter config (`file`, or one found when that is ''), or null when none. */
export async function readHparams(root: string, file = ''): Promise<HpFile | null> {
  const name = file ? cleanHpPath(file) : await findHparams(root)
  if (!name) {
    if (file) throw new HparamsError('bad-path', file)
    return null
  }
  const real = await hpPath(root, name)
  const st = await fs.stat(real)
  if (!st.isFile()) throw new HparamsError('missing', name)
  if (st.size > HP_MAX_BYTES) throw new HparamsError('too-big', name)
  return { file: name, text: await fs.readFile(real, 'utf8'), mtime: Math.round(st.mtimeMs), auto: !file }
}

/**
 * Writes these values into the config, only if it is still as it was read (`mtime`); the file is
 * changed in place (a link stays a link). Returns the file as written.
 */
export async function writeHparams(root: string, file: string, edits: Record<string, string>, mtime: number): Promise<HpFile> {
  const cur = await readHparams(root, file)
  if (!cur) throw new HparamsError('missing', file)
  if (cur.mtime !== mtime) throw new HparamsError('changed', file)
  const r = applyHparams(cur.text, hpFormat(cur.file)!, edits)
  if (r.bad.length) throw new HparamsError('bad-values', r.bad.join(', '))
  if (r.text !== cur.text) await fs.writeFile(await hpPath(root, cur.file), r.text, 'utf8')
  return (await readHparams(root, cur.file))!
}

/** `docker ps -a` as text (parseDockerContainers reads it for a project); error when docker can't run. */
export async function dockerPs(): Promise<{ text: string; error: string }> {
  return new Promise((resolve) => {
    execFile('docker', ['ps', '-a', '--no-trunc', '--format', DOCKER_PS_FORMAT], { timeout: 15000, windowsHide: true, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
      if (err) resolve({ text: '', error: (`${stderr}`.trim() || err.message).slice(0, 300) })
      else resolve({ text: `${stdout}`, error: '' })
    })
  })
}

/** The containers on this computer, each marked whether it mounts the project at `root`. */
export async function dockerContainers(root: string): Promise<{ containers: DockerContainer[]; error: string }> {
  const r = await dockerPs()
  let real = root
  try {
    real = await fs.realpath(root)
  } catch {
    // keep the path as given
  }
  return { containers: r.error ? [] : parseDockerContainers(r.text, real), error: r.error }
}

/** Pythons to try, in order: the first one that exists runs rnote.py. */
const PYTHONS = process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python']

export class JobStartError extends Error {
  constructor(
    readonly code: 'not-set-up' | 'no-python' | 'failed',
    detail = ''
  ) {
    super(detail || code)
  }
}

/**
 * Starts a training run in a project set up for recording: `rnote.py run` (which detaches it and
 * records it in .rnote/jobs/). The command is the person's, run by a shell in the project folder.
 * Resolves to the job id.
 */
export async function startJob(root: string, command: string, job: JobStart, author = 'user'): Promise<string> {
  if (!(await exists(paths(root).helper))) throw new JobStartError('not-set-up')
  await refreshTools(root) // an older rnote.py has no `run`
  // --person: the research note's start button (an agent calling rnote.py run is refused)
  const args = ['.rnote/rnote.py', 'run', '--person', '--author', author]
  if (job.title) args.push('--title', job.title)
  if (job.version) args.push('--version', job.version)
  if (job.gpu) args.push('--gpu', job.gpu)
  // the environment is always said, so a run started here never depends on a not-yet-saved note
  if (job.docker?.container) {
    args.push('--docker-exec', job.docker.container)
    if (job.docker.workdir) args.push('--docker-workdir', job.docker.workdir)
    if (job.docker.asUser === false) args.push('--container-user')
  } else if (job.docker) {
    if (job.docker.image) args.push('--docker-image', job.docker.image)
    if (job.docker.scriptFile) args.push('--docker-script', job.docker.scriptFile)
    else if (job.docker.script.trim()) args.push('--docker-script-text', job.docker.script)
  } else args.push('--host')
  // one argument: rnote.py hands a command with spaces to the shell, as typed (a script file
  // may run without one)
  if (command.trim()) args.push('--', command.trim())
  for (const python of PYTHONS) {
    const r = await new Promise<{ code: number | string; out: string }>((resolve) => {
      execFile(python, args, { cwd: root, timeout: 30000, windowsHide: true }, (err, stdout, stderr) => {
        const code = err ? ((err as { code?: number | string }).code ?? 1) : 0
        resolve({ code: code as number | string, out: `${stdout}${stderr}` })
      })
    })
    if (r.code === 'ENOENT') continue
    const id = /j-\d{8}-\d{6}-[0-9a-f]{4,8}/.exec(r.out)?.[0] ?? ''
    if (r.code === 0 && JOB_ID_RE.test(id)) return id
    throw new JobStartError('failed', r.out.trim().slice(-1500))
  }
  throw new JobStartError('no-python')
}

/** Runs .rnote/rnote.py with these arguments in the project; its output, or why it failed. */
async function rnote(root: string, args: string[], timeout = 60000): Promise<{ ok: boolean; out: string }> {
  for (const python of PYTHONS) {
    const r = await new Promise<{ code: number | string; out: string }>((resolve) => {
      execFile(python, ['.rnote/rnote.py', ...args], { cwd: root, timeout, windowsHide: true }, (err, stdout, stderr) => {
        const code = err ? ((err as { code?: number | string }).code ?? 1) : 0
        resolve({ code: code as number | string, out: `${stdout}${stderr}` })
      })
    })
    if (r.code === 'ENOENT') continue
    return { ok: r.code === 0, out: r.out.trim() }
  }
  return { ok: false, out: 'python not found' }
}

export class ArtifactError extends Error {}

/** Makes (or remakes) a figure or table from the records (rnote.py figure / table); resolves to
 *  what rnote.py printed. Only a checked spec reaches the command line. */
export async function makeArtifact(root: string, spec: ArtifactSpec): Promise<string> {
  if (!(await exists(paths(root).helper))) throw new ArtifactError('not set up')
  await refreshTools(root) // an older rnote.py has no `figure`
  const r = await rnote(root, artifactArgs(spec), 180000)
  if (!r.ok) throw new ArtifactError(r.out.slice(-1500))
  return r.out
}

/** Reads a version's code from git into the note, or copies it out (rnote.py code). Resolves to
 *  what rnote.py printed. */
export async function readCode(root: string, ask: CodeAsk): Promise<string> {
  if (!(await exists(paths(root).helper))) throw new Error('not set up')
  await refreshTools(root) // an older rnote.py has no `code`
  const r = await rnote(root, codeArgs(ask), 120000)
  if (!r.ok) throw new Error(r.out.slice(-1500))
  return r.out
}

export class DraftError extends Error {}

/** "New version": opens the next version as a draft copied from `from` (rnote.py draft), or
 *  discards the open draft `discard`. Resolves to the draft's id (or the discarded one's). */
export async function draftVersion(root: string, req: { from?: string; discard?: string; author?: string }): Promise<string> {
  if (!(await exists(paths(root).helper))) throw new DraftError('not set up')
  await refreshTools(root) // an older rnote.py has no `draft`
  const args = req.discard ? ['draft', '--person', '--discard', req.discard] : ['draft', '--person', '--json', '--author', req.author ?? 'user', ...(req.from ? ['--from', req.from] : [])]
  const r = await rnote(root, args, 120000)
  if (!r.ok) throw new DraftError(r.out.slice(-1500))
  if (req.discard) return req.discard
  try {
    const rec = JSON.parse(r.out.split('\n').filter(Boolean).pop() ?? '') as { id?: string }
    return String(rec.id ?? '')
  } catch {
    return ''
  }
}

function nowIso(): string {
  const d = new Date()
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  const pad = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, '0')
  const local = new Date(d.getTime() + off * 60000).toISOString().slice(0, 19)
  return `${local}${sign}${pad(off / 60)}:${pad(off % 60)}`
}

export async function updateVersion(
  root: string,
  id: string,
  patch: { status?: VersionStatus; result?: string }
): Promise<void> {
  if (!VERSION_FILE.test(`${id}.json`)) throw new Error(`bad version id ${id}`)
  const file = join(paths(root).versions, `${id}.json`)
  const record = JSON.parse(await fs.readFile(file, 'utf8')) as VersionRecord
  if (patch.status !== undefined) {
    if (!STATUSES.includes(patch.status)) throw new Error(`bad status ${patch.status}`)
    record.status = patch.status
  }
  if (patch.result !== undefined) record.result = patch.result
  record.updatedAt = nowIso()
  await writeAtomic(file, `${JSON.stringify(record, null, 2)}\n`)
}

/** The project's hub, or null when the file is missing or not valid JSON (then it is left alone). */
export async function readHub(root: string): Promise<Hub | null> {
  try {
    return normalizeHub(JSON.parse(await fs.readFile(paths(root).hub, 'utf8')))
  } catch {
    return null
  }
}

/** Read-modify-write of the hub file, written atomically; false when it can't be read. */
export async function updateHub(root: string, change: (hub: Hub) => void): Promise<boolean> {
  const hub = await readHub(root)
  if (!hub) return false
  change(hub)
  const file = paths(root).hub
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tmp, encodeHub(hub))
  await fs.rename(tmp, file)
  return true
}

// ------------------------------------------------------------------ several notes (src/notes.ts)

/** A note's folder on disk: the project's root, or its folder in the project (null: not a folder a
 *  note can be in). */
export function noteRoot(projectRoot: string, dir: unknown): string | null {
  const d = cleanNoteDir(dir)
  if (d === null) return null
  return d ? join(projectRoot, ...d.split('/')) : projectRoot
}

/** The registry: the notes in folders of the project (not the top one). */
export async function readNotes(projectRoot: string): Promise<NoteEntry[]> {
  try {
    return normNotes(JSON.parse(await fs.readFile(join(paths(projectRoot).base, NOTES_FILE), 'utf8'))).filter((n) => n.dir)
  } catch {
    return []
  }
}

/** Every note of the project whose file is there: the top one first (unless it moved to a folder), then the registry's, each
 *  with the title its file has now. */
export async function listNotes(projectRoot: string): Promise<NoteEntry[]> {
  const out: NoteEntry[] = []
  const top = await readHub(projectRoot)
  if (top && !top.movedTo) out.push({ dir: '', title: top.title.trim(), createdAt: top.createdAt })
  for (const n of await readNotes(projectRoot)) {
    const root = noteRoot(projectRoot, n.dir)
    const hub = root ? await readHub(root) : null
    if (hub) out.push({ dir: n.dir, title: hub.title.trim() || n.title, createdAt: hub.createdAt || n.createdAt })
  }
  return out
}

/**
 * Writes the PDFs the note carries into .rnote/docs/ (a design document rides in the note until
 * the machine with the project has it). Returns each written document's path, by id. A
 * .rnote/docs that is a link is not written through.
 */
export async function writeDocs(root: string, docs: DesignDoc[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const todo = docs.filter((d) => d.kind === 'pdf' && d.data)
  if (!todo.length) return out
  const dir = join(paths(root).base, 'docs')
  await fs.mkdir(dir, { recursive: true })
  if ((await fs.lstat(dir)).isSymbolicLink()) return out
  for (const d of todo) {
    const name = docFileName(d)
    try {
      await fs.writeFile(join(dir, name), Buffer.from(d.data, 'base64'))
      out.set(d.id, `.rnote/docs/${name}`)
    } catch {
      // left in the note: rnote.py writes it when the agent reads it
    }
  }
  return out
}

export class NoteError extends Error {
  constructor(public code: 'bad' | 'taken' | 'nested') {
    super(code)
  }
}

/**
 * Starts a note in a folder of the project: the folder (an existing one keeps its files, which
 * become the note's code), its .rnote/ with rnote.py, the guides and the note file (its folder
 * and title), and the registry entry. A folder that holds a note, or sits in or around another
 * note's folder, is refused.
 */
export async function createNote(projectRoot: string, req: { dir: string; title: string }, lang: Lang = 'ko', now = new Date()): Promise<NoteEntry> {
  const registered = await readNotes(projectRoot)
  const problem = noteDirProblem(req.dir, registered.map((n) => n.dir))
  if (problem) throw new NoteError(problem)
  const dir = cleanNoteDir(req.dir)!
  const root = noteRoot(projectRoot, dir)!
  if (await exists(paths(root).hub)) throw new NoteError('taken')
  await fs.mkdir(root, { recursive: true })
  // a link must not take the note out of the project
  const [real, top] = await Promise.all([fs.realpath(root), fs.realpath(projectRoot)])
  if (!real.startsWith(top + sep)) throw new NoteError('bad')
  const title = req.title.trim().slice(0, 200)
  const createdAt = now.toISOString()
  await fs.mkdir(paths(root).base, { recursive: true })
  await fs.writeFile(paths(root).hub, `${hubTemplate(createdAt, { dir, title })}\n`, { flag: 'wx' })
  await setup(root, { agentFiles: false, lang })
  await fs.mkdir(join(root, 'paper'), { recursive: true })
  const entry: NoteEntry = { dir, title, createdAt }
  await fs.mkdir(paths(projectRoot).base, { recursive: true })
  await writeAtomic(join(paths(projectRoot).base, NOTES_FILE), encodeNotes([...(await readNotes(projectRoot)), entry]))
  return entry
}
