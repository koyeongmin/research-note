// Prompts the hub sends to Claude Code / Codex. The agent edits .rnote/project.rnote itself; the
// hub editor sees the write and merges it into the screen. Each prompt carries a snapshot of the
// screen, because the person's latest typing may not be saved to the file yet. Korean and English
// versions say the same thing; the UI language picks one (and the language the agent writes in).
import { DESIGN_FIELDS, encodeHub, HUB_FILE, type DesignField, type Hub } from './hub'
import type { Lang } from './i18n'

export type AgentId = 'claude' | 'codex'
export const AGENTS: AgentId[] = ['claude', 'codex']
export const AGENT_NAME: Record<AgentId, string> = { claude: 'Claude', codex: 'Codex' }

export type Task =
  | { kind: 'kickoff' }
  | { kind: 'title' }
  | { kind: 'meeting' }
  | { kind: 'fill' }
  | { kind: 'field'; field: DesignField }
  | { kind: 'references' }
  | { kind: 'setupRecording' }

const PATH = `.rnote/${HUB_FILE}`
const SNAPSHOT_MAX = 8000

function snapshot(hub: Hub): string {
  // the helper's bookkeeping (queued requests, nonce) is not the agent's business
  const text = encodeHub({ ...hub, requests: [], helper: null })
  return text.length > SNAPSHOT_MAX ? `${text.slice(0, SNAPSHOT_MAX)}\n…(truncated; read ${PATH} for the rest)` : text
}

const FIELD_KO: Record<DesignField, string> = {
  question: '연구 질문',
  goal: '목표',
  success: '성공 기준',
  background: '배경·관련 연구 메모',
  hypothesis: '가설',
  variables: '변수 (바꿀 것 / 고정할 것)',
  baseline: '비교 기준 (베이스라인)',
  metrics: '평가 지표',
  data: '데이터',
  plan: '진행 단계',
  resources: '자원·일정',
  risks: '예상 문제·대안'
}
const FIELD_EN: Record<DesignField, string> = {
  question: 'research question',
  goal: 'goal',
  success: 'success criteria',
  background: 'background / related-work notes',
  hypothesis: 'hypothesis',
  variables: 'variables (what changes / what stays fixed)',
  baseline: 'baseline',
  metrics: 'evaluation metrics',
  data: 'data',
  plan: 'steps',
  resources: 'resources and schedule',
  risks: 'risks and fallbacks'
}

function rulesKo(agent: string): string {
  return [
    `연구노트 파일: ${PATH} (JSON, schema "rnote.project/1"). 이 파일을 직접 수정해서 결과를 남겨 주세요. 연구노트 화면이 바로 반영해요.`,
    '규칙:',
    '- 유효한 JSON을 유지하고, 작업과 관계없는 내용이나 사람이 쓴 내용은 지우거나 바꾸지 마세요.',
    `- 텍스트 필드(design.${DESIGN_FIELDS.join(', design.')})를 채우면 filledBy["design.<필드>"] = "${agent}"로 표시하세요.`,
    `- 아이디어는 design.ideas에 {"id": "i-<임의 문자>", "text": "...", "status": "new", "author": "${agent}", "note": "", "createdAt": "<ISO 시간>"} 형식으로 추가해요.`,
    `- 참고자료는 design.references에 {"id": "r-<임의 문자>", "title": "...", "url": "...", "note": "왜 관련 있는지", "author": "${agent}"} 형식으로 추가해요.`,
    '- 필요하면 이 프로젝트의 코드와 문서를 읽고 맥락을 파악하세요. 내용은 한국어로, 짧고 구체적으로 써 주세요.',
    '- 확실하지 않은 사실(논문 제목, 수치 등)은 지어내지 말고 note에 "확인 필요"라고 적어 주세요.'
  ].join('\n')
}

function rulesEn(agent: string): string {
  return [
    `Research note file: ${PATH} (JSON, schema "rnote.project/1"). Record your result by editing this file directly; the Research Note screen picks it up right away.`,
    'Rules:',
    '- Keep the JSON valid. Do not remove or rewrite anything a person wrote or anything outside your task.',
    `- When you fill a text field (design.${DESIGN_FIELDS.join(', design.')}), set filledBy["design.<field>"] = "${agent}".`,
    `- Add ideas to design.ideas as {"id": "i-<random>", "text": "...", "status": "new", "author": "${agent}", "note": "", "createdAt": "<ISO time>"}.`,
    `- Add references to design.references as {"id": "r-<random>", "title": "...", "url": "...", "note": "why it is relevant", "author": "${agent}"}.`,
    "- Read this project's code and docs for context when useful. Write in English, short and concrete.",
    '- Never invent facts (paper titles, numbers); if unsure, write "needs checking" in the note.'
  ].join('\n')
}

const TITLE_KO =
  '연구노트 내용(가제, 연구 질문, 채택한 아이디어, 가설)을 바탕으로 연구·논문 제목 후보 3~5개를 만들어, 최상위 키 "titleCandidates"에 문자열 배열로 넣어 주세요(기존 후보는 바꿔도 돼요). 짧고 구체적으로, 서로 다른 스타일(설명형, 질문형, 방법 강조형 등)로 써 주세요. "title"은 사람이 고르니 바꾸지 말고, filledBy["titleCandidates"]를 에이전트 이름으로 표시해 주세요.'
const TITLE_EN =
  'From the research note (working title, research question, adopted ideas, hypothesis), write 3–5 title ideas for the research or paper and put them in the top-level key "titleCandidates" as an array of strings (replacing earlier ideas is fine). Keep them short and specific, in different styles (descriptive, question, method-first…). Leave "title" alone, the person picks; set filledBy["titleCandidates"] to your agent name.'
const TITLE_TAIL_KO = ' "title"이 비어 있으면 최상위 키 "titleCandidates"에 제목 후보 3개도 문자열 배열로 넣어 주세요("title"은 사람이 고르니 바꾸지 마세요).'
const TITLE_TAIL_EN = ' If "title" is empty, also put 3 title ideas in the top-level key "titleCandidates" as an array of strings (leave "title" itself to the person).'

function taskKo(task: Task, hub: Hub): string {
  switch (task.kind) {
    case 'kickoff':
      return '아이디어 회의를 시작해요. 아래 연구노트의 첫 생각(아이디어)과 가제를 바탕으로, 비어 있는 연구 질문·목표·성공 기준의 초안을 쓰고, 서로 다른 방향의 아이디어 3~5개를 design.ideas에 추가해 주세요. 각 아이디어의 note에는 장점·위험을 한두 줄로 적어 주세요.' + (hub.title.trim() ? '' : TITLE_TAIL_KO)
    case 'title':
      return TITLE_KO
    case 'meeting':
      return '아이디어 회의 참가자로서 의견을 주세요. 연구 질문과 지금까지의 아이디어를 검토해서, (1) 각 아이디어의 note 끝에 "[에이전트 이름] 의견" 형식으로 장단점·보완점을 덧붙이고, (2) 빠진 관점의 새 아이디어 2~4개를 추가해 주세요. status는 사람이 정하니 바꾸지 마세요.'
    case 'fill': {
      const empty = DESIGN_FIELDS.filter((f) => !hub.design[f].trim()).map((f) => `${FIELD_KO[f]}(design.${f})`)
      return empty.length
        ? `실험 설계의 빈 항목을 채워 주세요: ${empty.join(', ')}. 이미 채워진 항목은 그대로 두고, 채택(adopted)된 아이디어와 연구 질문에 맞춰 일관되게 써 주세요.`
        : '실험 설계의 모든 항목이 채워져 있어요. 항목 사이에 모순이나 빠진 점이 있으면 해당 아이디어의 note나 design.risks에 짧게 지적해 주세요. 사람이 쓴 문장은 바꾸지 마세요.'
    }
    case 'field': {
      const f = task.field
      return hub.design[f].trim()
        ? `"${FIELD_KO[f]}"(design.${f}) 항목을 다듬어 주세요. 지금 내용의 의도는 유지하면서 더 구체적이고 검증 가능하게 고쳐 써 주세요.`
        : `"${FIELD_KO[f]}"(design.${f}) 항목을 써 주세요. 연구 질문, 아이디어, 다른 항목과 일관되게 작성해 주세요.`
    }
    case 'references':
      return '이 연구와 관련된 선행 연구·자료를 3~6개 찾아 design.references에 추가해 주세요. 실제로 존재한다고 확신하는 것만 적고, note에 이 연구와의 관련성을 한 줄로 써 주세요. 웹 검색을 쓸 수 있으면 확인해 주세요. design.background에 관련 연구 흐름을 3~5줄로 요약해도 좋아요(비어 있을 때만).'
    case 'setupRecording':
      return [
        '이 프로젝트에서 실험 버전 기록을 시작해 주세요.',
        '1. ~/research-note 가 없으면: git clone https://github.com/koyeongmin/research-note ~/research-note',
        '2. 프로젝트 폴더에서: python3 ~/research-note/python/rnote.py install . --lang ko',
        '3. 생성된 .rnote/AGENT_GUIDE.md를 읽고, 학습 코드가 있으면 rnote.log(...)를 넣을 위치를 제안해 주세요(코드 수정은 확인 후).',
        `${PATH}는 건드리지 마세요.`
      ].join('\n')
  }
}

function taskEn(task: Task, hub: Hub): string {
  switch (task.kind) {
    case 'kickoff':
      return "Let's start an idea meeting. From the first thought (idea) and working title in the research note below, draft the empty research question, goal and success criteria, and add 3–5 ideas that take different directions to design.ideas. In each idea's note, give its upside and risk in a line or two." + (hub.title.trim() ? '' : TITLE_TAIL_EN)
    case 'title':
      return TITLE_EN
    case 'meeting':
      return 'Join the idea meeting. Review the research question and the ideas so far, then (1) append your view to the end of each idea\'s note as "[agent name] ..." with pros, cons and improvements, and (2) add 2–4 new ideas from angles that are missing. Leave status alone; people decide it.'
    case 'fill': {
      const empty = DESIGN_FIELDS.filter((f) => !hub.design[f].trim()).map((f) => `${FIELD_EN[f]} (design.${f})`)
      return empty.length
        ? `Fill in the empty parts of the experiment design: ${empty.join(', ')}. Leave filled parts as they are, and stay consistent with the research question and the adopted ideas.`
        : 'Every part of the design is filled. If parts contradict each other or something is missing, point it out briefly in design.risks or the relevant idea\'s note. Do not rewrite what people wrote.'
    }
    case 'field': {
      const f = task.field
      return hub.design[f].trim()
        ? `Refine the "${FIELD_EN[f]}" part (design.${f}). Keep its intent, and make it more concrete and testable.`
        : `Write the "${FIELD_EN[f]}" part (design.${f}), consistent with the research question, the ideas and the other parts.`
    }
    case 'references':
      return 'Find 3–6 prior works or resources related to this research and add them to design.references. Only list ones you are confident exist, with a one-line note on how each relates. Verify with web search if you can. If design.background is empty, you may summarise the line of related work there in 3–5 lines.'
    case 'setupRecording':
      return [
        'Start recording experiment versions in this project.',
        '1. If ~/research-note is missing: git clone https://github.com/koyeongmin/research-note ~/research-note',
        '2. In the project folder: python3 ~/research-note/python/rnote.py install . --lang en',
        '3. Read the generated .rnote/AGENT_GUIDE.md and, if there is training code, suggest where to add rnote.log(...) (change code only after I confirm).',
        `Leave ${PATH} alone.`
      ].join('\n')
  }
}

export function buildPrompt(task: Task, hub: Hub, agent: AgentId, lang: Lang): string {
  if (task.kind === 'setupRecording') return lang === 'ko' ? taskKo(task, hub) : taskEn(task, hub)
  const head = lang === 'ko' ? '[연구노트 요청]' : '[Research Note request]'
  const now = lang === 'ko' ? '지금 화면의 내용 (파일보다 최신일 수 있어요. 이 내용을 기준으로 파일에 반영해 주세요):' : 'What the screen shows now (may be newer than the file; write your changes on top of this):'
  const body = (lang === 'ko' ? taskKo(task, hub) : taskEn(task, hub)).replace(/\[(에이전트 이름|agent name)\]/, `[${AGENT_NAME[agent]}]`)
  return [
    head,
    body,
    '',
    lang === 'ko' ? rulesKo(agent) : rulesEn(agent),
    '',
    now,
    snapshot(hub)
  ].join('\n')
}

export function fieldLabel(field: DesignField, lang: Lang): string {
  return (lang === 'ko' ? FIELD_KO : FIELD_EN)[field]
}
