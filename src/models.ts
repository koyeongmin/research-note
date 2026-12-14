// Which model and reasoning effort an agent runs with. Orca's agent.launch takes neither, so the
// worker adds them in the agent.launch.before hook for launches it started itself:
//   Claude Code: ANTHROPIC_MODEL / CLAUDE_CODE_EFFORT_LEVEL in the environment (no shell quoting)
//   Codex:       -m <model> -c model_reasoning_effort=<effort> appended to the command
// Values come from the panel and, on a server, from a file anyone can write, so both are checked
// against a strict pattern before they reach a command line.
import type { AgentId } from './prompts'

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const
export type Effort = (typeof EFFORTS)[number]

/** '' means "whatever the CLI is set to". */
export type ModelChoice = { model: string; effort: string }
export const DEFAULT_CHOICE: ModelChoice = { model: '', effort: '' }

export type ModelOption = {
  id: string
  /** Shown as is; for aliases the panel adds "(latest)". */
  label: string
  /** An alias that follows the newest model of a family. */
  alias?: boolean
  /** Efforts this model takes; empty means the agent's usual list. */
  efforts: Effort[]
}

const CLAUDE_EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']
const CODEX_EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max']

export const AGENT_EFFORTS: Record<AgentId, Effort[]> = { claude: CLAUDE_EFFORTS, codex: CODEX_EFFORTS }

/** Claude Code's aliases and current models; anything else can be typed in. */
export const CLAUDE_MODELS: ModelOption[] = [
  { id: 'fable', label: 'Fable', alias: true, efforts: [] },
  { id: 'opus', label: 'Opus', alias: true, efforts: [] },
  { id: 'sonnet', label: 'Sonnet', alias: true, efforts: [] },
  { id: 'haiku', label: 'Haiku', alias: true, efforts: [] },
  { id: 'claude-fable-5-2', label: 'Fable 5.2', efforts: [] },
  { id: 'claude-fable-5-1', label: 'Fable 5.1', efforts: [] },
  { id: 'claude-opus-5-5', label: 'Opus 5.5', efforts: [] },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', efforts: [] },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5', efforts: [] }
]

/** Used when neither this computer nor the server helper has Codex's own model list. */
export const CODEX_FALLBACK: ModelOption[] = [
  { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol', efforts: [...CODEX_EFFORTS, 'ultra'] },
  { id: 'gpt-6.2-astra', label: 'GPT-6.2-Astra', efforts: [...CODEX_EFFORTS, 'ultra'] },
  { id: 'gpt-6.1-terra', label: 'GPT-6.1-Terra', efforts: [...CODEX_EFFORTS, 'ultra'] },
  { id: 'gpt-6.1-sol', label: 'GPT-6.1-Sol', efforts: [...CODEX_EFFORTS, 'ultra'] }
]

// Claude ids may carry a context suffix such as "[1m]"; they only go into an env value.
const CLAUDE_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,79}(\[[0-9a-z]{1,8}\])?$/
// Codex ids go on the command line, so nothing a shell would read specially.
const CODEX_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

export function validModel(agent: AgentId, model: string): boolean {
  return (agent === 'codex' ? CODEX_MODEL_RE : CLAUDE_MODEL_RE).test(model)
}

/** A choice with anything unsafe or unknown dropped back to the default. */
export function cleanChoice(agent: AgentId, c: unknown): ModelChoice {
  const o = c && typeof c === 'object' ? (c as Record<string, unknown>) : {}
  const model = typeof o.model === 'string' ? o.model.trim() : ''
  const effort = typeof o.effort === 'string' ? o.effort : ''
  return {
    model: model && validModel(agent, model) ? model : '',
    effort: (EFFORTS as readonly string[]).includes(effort) && (agent === 'codex' || effort !== 'ultra') ? effort : ''
  }
}

export function isDefault(c: ModelChoice): boolean {
  return !c.model && !c.effort
}

/**
 * What the launch hook changes: env for Claude Code, flags for Codex. `command` is Orca's own
 * (e.g. `claude` or `codex --some-flag`); the flags go at the end.
 */
export function applyChoice(agent: AgentId, choice: ModelChoice, event: { command: string; env: Record<string, string> }): { command: string; env: Record<string, string> } {
  const c = cleanChoice(agent, choice)
  if (agent === 'claude') {
    const env = { ...event.env }
    if (c.model) env.ANTHROPIC_MODEL = c.model
    if (c.effort) env.CLAUDE_CODE_EFFORT_LEVEL = c.effort
    return { command: event.command, env }
  }
  const flags: string[] = []
  if (c.model) flags.push('-m', c.model)
  if (c.effort) flags.push('-c', `model_reasoning_effort=${c.effort}`)
  return { command: flags.length ? `${event.command} ${flags.join(' ')}` : event.command, env: event.env }
}

/** Codex's own model cache (~/.codex/models_cache.json): the models it lists, with their efforts. */
export function codexModelsFromCache(json: unknown): ModelOption[] {
  const models = json && typeof json === 'object' ? (json as { models?: unknown }).models : null
  if (!Array.isArray(models)) return []
  const out: ModelOption[] = []
  for (const m of models) {
    if (!m || typeof m !== 'object') continue
    const o = m as Record<string, unknown>
    const id = typeof o.slug === 'string' ? o.slug : ''
    if (!id || !CODEX_MODEL_RE.test(id) || o.visibility === 'hide') continue
    const levels = Array.isArray(o.supported_reasoning_levels) ? o.supported_reasoning_levels : []
    const efforts = levels
      .map((l) => (l && typeof l === 'object' ? (l as { effort?: unknown }).effort : l))
      .filter((e): e is Effort => (EFFORTS as readonly unknown[]).includes(e))
    out.push({ id, label: typeof o.display_name === 'string' && o.display_name.trim() ? o.display_name.trim().slice(0, 60) : id, efforts })
    if (out.length >= 30) break
  }
  return out
}

/** "gpt-6.2-sol" → "GPT-6.2-Sol", for lists stored without labels. */
export function codexLabel(id: string): string {
  return id
    .split('-')
    .map((p, i) => (i === 0 && p === 'gpt' ? 'GPT' : p.charAt(0).toUpperCase() + p.slice(1)))
    .join('-')
}

/** How a model list is kept in the hub file: one short line per model, { id: "low medium …" }. */
export function encodeModelList(list: ModelOption[]): Record<string, string> {
  return Object.fromEntries(list.map((m) => [m.id, m.efforts.join(' ')]))
}

const toEfforts = (v: unknown): Effort[] =>
  (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\s,]+/) : []).filter((e): e is Effort => (EFFORTS as readonly unknown[]).includes(e))

/** A model list read back from a file (the compact map, or a list of objects): only well-formed entries. */
export function normModelList(v: unknown): ModelOption[] {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    return Object.entries(v as Record<string, unknown>)
      .filter(([id]) => CODEX_MODEL_RE.test(id))
      .slice(0, 30)
      .map(([id, efforts]) => ({ id, label: codexLabel(id), efforts: toEfforts(efforts) }))
  }
  if (!Array.isArray(v)) return []
  const out: ModelOption[] = []
  for (const m of v) {
    if (!m || typeof m !== 'object') continue
    const o = m as Record<string, unknown>
    const id = typeof o.id === 'string' ? o.id : ''
    if (!id || !CODEX_MODEL_RE.test(id)) continue
    out.push({ id, label: typeof o.label === 'string' && o.label.trim() ? o.label.trim().slice(0, 60) : codexLabel(id), efforts: toEfforts(o.efforts) })
    if (out.length >= 30) break
  }
  return out
}

/** Efforts to offer for a model; the agent's usual list when the model doesn't say. */
export function effortsFor(agent: AgentId, model: string, options: ModelOption[]): Effort[] {
  const m = options.find((o) => o.id === model)
  return m && m.efforts.length ? m.efforts : AGENT_EFFORTS[agent]
}
