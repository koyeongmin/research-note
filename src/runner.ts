// Where a training run happens: on the server itself, or in a docker container. The settings live
// in project.rnote ("runner"), so the start button (on a PC or the server) and an agent running
// `rnote.py run` use the same environment. rnote.py runs the container with a run script: its own
// default (DOCKER_SCRIPT below, the same lines as in rnote.py), or the person's.
import type { Lang } from './i18n'

export type Runner = { docker: boolean; image: string; script: string }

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
  return { docker: false, image: '', script: '' }
}

export function normRunner(v: unknown): Runner {
  const o = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
  const image = typeof o.image === 'string' ? o.image.trim().slice(0, 255) : ''
  const script = typeof o.script === 'string' ? o.script.slice(0, DOCKER_SCRIPT_MAX) : ''
  return { docker: o.docker === true, image, script }
}

export function runnerIsDefault(r: Runner): boolean {
  return !r.docker && !r.image && !r.script
}

/** What a docker run needs, or why it can't start: '' when fine. */
export function runnerProblem(r: Runner): '' | 'image' | 'missing' {
  if (!r.docker) return ''
  if (r.image && !DOCKER_IMAGE_RE.test(r.image)) return 'image'
  if (!r.image && !r.script.trim()) return 'missing'
  return ''
}
