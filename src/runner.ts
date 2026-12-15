// Where a training run happens: on the server itself, or in a docker container. The settings live
// in project.rnote ("runner"), so the start button (on a PC or the server) and an agent running
// `rnote.py run` use the same environment. rnote.py runs the container with a run script: its own
// default (DOCKER_SCRIPT below, the same lines as in rnote.py), the person's text, or a script file
// already on the server (run in place, with the command as its arguments).
import { cleanHpPath } from './hparams'
import type { Lang } from './i18n'

export const SCRIPT_USES = ['default', 'text', 'file', 'exec'] as const
export type ScriptUse = (typeof SCRIPT_USES)[number]
export type Runner = {
  docker: boolean
  image: string
  use: ScriptUse
  script: string
  scriptFile: string
  /** The hyperparameter config the training reads (relative to the project; '' = look for one). */
  config: string
  /** use 'exec': a container that is already there, the project's path inside it ('' = from its
   *  mounts), and whether to run as the person (not the container's own user, often root). */
  container: string
  workdir: string
  asUser: boolean
}

/** A container on the server, as `docker ps -a` lists it; `sees`: it mounts the project folder. */
export type DockerContainer = { name: string; image: string; running: boolean; status: string; sees: boolean }
/** The `docker ps -a --no-trunc` format parseDockerContainers reads (mount sources last). */
export const DOCKER_PS_FORMAT = '{{.Names}}\t{{.Image}}\t{{.State}}\t{{.Status}}\t{{.Mounts}}'
export const CONTAINER_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/
export const WORKDIR_RE = /^\/[^\n\r\0]{0,499}$/

/** `docker ps -a` output to a list; `sees` from whether a mounted folder holds `root` (the mount
 *  paths themselves are not kept: the list goes into the note file). */
export function parseDockerContainers(text: string, root: string): DockerContainer[] {
  const out: DockerContainer[] = []
  const base = root.replace(/[\\/]+$/, '')
  for (const line of text.split('\n')) {
    const [name = '', image = '', state = '', status = '', mounts = ''] = line.trim().split('\t')
    if (!CONTAINER_RE.test(name) || out.some((c) => c.name === name)) continue
    const sees = mounts.split(',').some((m) => m.startsWith('/') && (base === m.replace(/\/+$/, '') || base.startsWith(m.replace(/\/+$/, '') + '/')))
    out.push({ name, image: image.slice(0, 255), running: state === 'running', status: status.slice(0, 60), sees })
    if (out.length >= 100) break
  }
  return out
}

export function normDockerContainers(v: unknown): DockerContainer[] {
  if (!Array.isArray(v)) return []
  const out: DockerContainer[] = []
  for (const x of v) {
    const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : {}
    const name = typeof o.name === 'string' ? o.name : ''
    if (!CONTAINER_RE.test(name) || out.some((c) => c.name === name)) continue
    const s = (k: string, n: number) => (typeof o[k] === 'string' ? (o[k] as string).slice(0, n) : '')
    out.push({ name, image: s('image', 255), running: o.running === true, status: s('status', 60), sees: o.sees === true })
    if (out.length >= 100) break
  }
  return out
}

/** A docker image on the server, as `docker images` lists it. */
export type DockerImage = { ref: string; size: string; age: string }
export const DOCKER_IMAGES_MAX = 100
/** The `docker images` format parseDockerImages reads. */
export const DOCKER_IMAGES_FORMAT = '{{.Repository}}:{{.Tag}}\t{{.Size}}\t{{.CreatedSince}}'

/** `docker images` output to a list: untagged images left out, each name once, newest first as listed. */
export function parseDockerImages(text: string): DockerImage[] {
  const out: DockerImage[] = []
  const seen = new Set<string>()
  for (const line of text.split('\n')) {
    const [ref = '', size = '', age = ''] = line.trim().split('\t')
    if (!ref || ref.includes('<none>') || seen.has(ref) || !DOCKER_IMAGE_RE.test(ref)) continue
    seen.add(ref)
    out.push({ ref, size: size.slice(0, 20), age: age.slice(0, 40) })
    if (out.length >= DOCKER_IMAGES_MAX) break
  }
  return out
}

export function normDockerImages(v: unknown): DockerImage[] {
  if (!Array.isArray(v)) return []
  const lines = v.map((x) => {
    const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : {}
    const s = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : '')
    return [s('ref'), s('size'), s('age')].join('\t')
  })
  return parseDockerImages(lines.join('\n'))
}

export const SCRIPT_PATH_MAX = 500
const SCRIPT_PATH_RE = /^[^\n\r\0]{1,500}$/

export const DOCKER_IMAGE_RE = /^[A-Za-z0-9][A-Za-z0-9._/:@+-]{0,254}$/
export const DOCKER_SCRIPT_MAX = 8000

/** rnote.py's default run script (a test keeps it equal to DOCKER_SCRIPT there). */
export const DOCKER_SCRIPT = `exec docker run --rm --init --name "$RNOTE_CONTAINER" --gpus "$RNOTE_GPUS" \\
  --user "$(id -u):$(id -g)" -e HOME=/tmp --shm-size 8g \\
  -v "$RNOTE_PROJECT":/workspace -w /workspace -v /etc/localtime:/etc/localtime:ro \\
  -e RNOTE_JOB -e RNOTE_VERSION -e RNOTE_ROOT=/workspace -e PYTHONUNBUFFERED=1 \\
  "$RNOTE_IMAGE" bash -lc "$RNOTE_COMMAND"
`

const HEAD: Record<Lang, string> = {
  ko: `# 연구노트가 이 스크립트를 서버의 프로젝트 폴더에서 bash로 실행해요. 쓸 수 있는 값:
#   $RNOTE_IMAGE      도커 이미지        $RNOTE_COMMAND  학습 명령
#   $RNOTE_GPUS       --gpus 값 (all 또는 "device=0,1")
#   $RNOTE_CONTAINER  컨테이너 이름: 중지 버튼이 이 이름으로 멈춰요. --name은 지우지 마세요.
#   $RNOTE_PROJECT    프로젝트 폴더      $RNOTE_JOB, $RNOTE_VERSION  실행 기록 연결용 (컨테이너에 넘겨 주세요)
# 데이터 폴더는 -v /data:/data 처럼 더 붙여요. 비밀값(토큰)은 여기 적지 말고 --env-file로 넘겨요.
# --user는 결과 파일이 root 소유가 되지 않게 해요. root가 필요한 이미지면 그 줄을 지워요.
`,
  en: `# The research note runs this script with bash in the project folder on the server. Available:
#   $RNOTE_IMAGE      docker image       $RNOTE_COMMAND  training command
#   $RNOTE_GPUS       value for --gpus (all, or "device=0,1")
#   $RNOTE_CONTAINER  container name: the Stop button stops it by this name. Keep --name.
#   $RNOTE_PROJECT    project folder     $RNOTE_JOB, $RNOTE_VERSION  link the run records (pass them in)
# Mount data folders with more -v /data:/data. Don't write secrets (tokens) here; use --env-file.
# --user keeps output files from being owned by root; drop that line for images that need root.
`
}

/** The default script with notes, where a person starts writing their own. */
export function dockerScriptTemplate(lang: Lang): string {
  return HEAD[lang] + DOCKER_SCRIPT
}

export function defaultRunner(): Runner {
  return { docker: false, image: '', use: 'default', script: '', scriptFile: '', config: '', container: '', workdir: '', asUser: true }
}

export function normRunner(v: unknown): Runner {
  const o = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
  const image = typeof o.image === 'string' ? o.image.trim().slice(0, 255) : ''
  const script = typeof o.script === 'string' ? o.script.slice(0, DOCKER_SCRIPT_MAX) : ''
  const scriptFile = typeof o.scriptFile === 'string' ? o.scriptFile.trim().slice(0, SCRIPT_PATH_MAX) : ''
  // before `use` existed, a written script meant using it
  const use = SCRIPT_USES.includes(o.use as ScriptUse) ? (o.use as ScriptUse) : script ? 'text' : 'default'
  const config = typeof o.config === 'string' ? cleanHpPath(o.config) : ''
  const container = typeof o.container === 'string' ? o.container.trim().slice(0, 128) : ''
  const workdir = typeof o.workdir === 'string' ? o.workdir.trim().slice(0, 500) : ''
  return { docker: o.docker === true, image, use, script, scriptFile, config, container, workdir, asUser: o.asUser !== false }
}

export function runnerIsDefault(r: Runner): boolean {
  return !r.docker && !r.image && !r.script && !r.scriptFile && r.use === 'default' && !r.config && !r.container && !r.workdir && r.asUser
}

/** A script path as it may be handed to rnote.py ('' when it can't be). */
export function cleanScriptPath(v: string): string {
  const p = v.trim()
  return SCRIPT_PATH_RE.test(p) ? p : ''
}

/** What a docker run needs, or why it can't start: '' when fine. */
export function runnerProblem(r: Runner): '' | 'image' | 'missing' | 'file' | 'container' | 'workdir' {
  if (!r.docker) return ''
  if (r.use === 'exec') return !CONTAINER_RE.test(r.container) ? 'container' : r.workdir && !WORKDIR_RE.test(r.workdir) ? 'workdir' : ''
  if (r.image && !DOCKER_IMAGE_RE.test(r.image)) return 'image'
  if (r.use === 'file') return cleanScriptPath(r.scriptFile) ? '' : 'file'
  if (r.use === 'text') return r.script.trim() ? '' : 'missing'
  return r.image ? '' : 'missing'
}

/** The run's docker part as the start request carries it (null: not in docker). */
export type DockerStart = { image: string; script: string; scriptFile: string; container?: string; workdir?: string; asUser?: boolean }

export function runnerStart(r: Runner): DockerStart | null {
  if (!r.docker) return null
  if (r.use === 'exec') return { image: '', script: '', scriptFile: '', container: r.container.trim(), workdir: r.workdir.trim(), asUser: r.asUser }
  return { image: r.image, script: r.use === 'text' ? r.script : '', scriptFile: r.use === 'file' ? r.scriptFile.trim() : '' }
}
