// Shapes of the records python/rnote.py writes under <project>/.rnote/, and the summaries the
// worker derives from them. Shared by the worker, the sidebar panel and the dashboard editor.
// `type` aliases (not interfaces) so they stay assignable to JSON in plugin requests.

import type { HubOverview } from './overview'
import type { NoteEntry } from './notes'

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

export type VersionStatus = 'draft' | 'running' | 'done' | 'success' | 'failed' | 'abandoned'

export type ArchNode = {
  id: string
  kind: 'input' | 'output' | 'module' | 'op'
  type: string
  label: string
  params: number
  detail: string
  inShape?: Json
  outShape?: Json
  group: string
  scope?: string
  notCalled?: boolean
  /** A model from an installed library (a pretrained backbone) or one the training code marked:
   * one box, its insides not traced. */
  external?: ArchExternal
  /** Input and output nodes when several models are drawn: whose they are. */
  model?: string
}

export type ArchExternal = {
  /** The library its class comes from (timm, transformers, torchvision...); empty when marked by hand. */
  lib?: string
  /** Where its weights come from (a Hugging Face model name, timm's pretrained tag, or what the code said). */
  source?: string
  /** No parameter of it is trained. */
  frozen?: boolean
  /** Parameters that are trained, when only some are. */
  trainable?: number
}

export type ArchModel = {
  name: string
  modelClass?: string
  totalParams?: number
  trainableParams?: number
  inputShape?: Json
  approximate?: boolean
}

export type Architecture = {
  source: 'torch' | 'agent' | string
  modelClass?: string
  totalParams?: number
  trainableParams?: number
  inputShape?: Json
  nodes: ArchNode[]
  edges: [string, string][]
  approximate?: boolean
  traceError?: string
  truncated?: number
  modules?: { path: string; type: string; params: number; trainable?: number; outShape?: Json }[]
  repr?: string
  /** Several models (a generator and a discriminator, a teacher and a student): each one's paths
   * start with its name. */
  models?: ArchModel[]
  /** Which model's output feeds which ([from, to] model names). */
  links?: [string, string][]
}

export type FlowStep = { label: string; detail: string; kind?: string; shape?: Json }

export type Change = { file: string; what: string }

export type GitInfo = {
  commit?: string | null
  branch?: string | null
  dirty?: boolean
  base?: string | null
  diffStat?: string
  changedFiles?: string[]
  untrackedFiles?: string[]
}

export type VersionRecord = {
  schema: string
  id: string
  number: number
  parent: string | null
  title: string
  createdAt: string
  updatedAt?: string
  author: string
  status: VersionStatus
  idea: string
  summary: string
  changes: Change[]
  hparams: Record<string, Json>
  dataflow: FlowStep[]
  architecture: Architecture | null
  metrics: Record<string, Json>
  result: string
  tags: string[]
  git: GitInfo | null
  /** Training started for it: it no longer changes (older records: every status but draft). */
  locked?: boolean
  /** The project's code when training started (a git commit at refs/rnote/<id>). */
  snapshot?: { ref: string; commit: string; at?: string; skipped?: string[] } | null
  /** The version it was copied from ("New version"). */
  from?: string
  /** Opened from an older version: where the code before it was kept. */
  restored?: { backup: string; removed?: number } | null
}

/**
 * One evaluation of a trained model (rnote.evaluate / rnote.py eval), in .rnote/evals/: its metrics
 * ("09/ate_m" for a group) and result pictures, for the version's Evaluation tab.
 */
export type EvalRecord = {
  schema?: string
  id: string
  version: string
  /** The training run whose model was evaluated (none: a model trained elsewhere, or a method without training). */
  run?: string
  /** What it was evaluated on ("test", "KITTI 09/10"). */
  name: string
  status?: string
  startedAt?: string
  endedAt?: string
  checkpoint?: string
  command?: string
  metrics: Record<string, Json>
  media?: MediaEntry[]
  notes?: string
  by?: string
  error?: string
}

export type MetricPoint = { t?: number; step?: number } & Record<string, Json>

export type RunRecord = {
  schema: string
  id: string
  version: string
  name: string
  status: 'running' | 'finished' | 'failed' | 'interrupted' | 'unknown' | string
  startedAt: string
  endedAt?: string
  updatedAt?: string
  command?: string
  hparams: Record<string, Json>
  architecture: Architecture | null
  dataflow: FlowStep[] | null
  metrics: MetricPoint[]
  final: Record<string, Json>
  notes?: string
  error?: string
  git?: GitInfo | null
  /** Images and videos the training code kept (run.log_image / run.log_video). */
  media?: MediaEntry[]
  /** The run's own folder for big results (run.out_dir) and, once it ended, what is in it: the
   *  biggest files, how many there are and their total size. */
  out?: string
  outFiles?: { name: string; size: number }[]
  outCount?: number
  outBytes?: number
}

/**
 * One image or video of a run. Files live under .rnote/media/ (out of git); in the note's records
 * `thumb` (the thumbnail's path) is replaced by `thumbData` (a data URL) for the few embedded.
 */
export type MediaEntry = {
  name: string
  step: number
  /** An evaluation's picture: which sample it shows (the same in every version). */
  sample?: string
  kind: 'image' | 'video' | string
  path: string
  caption?: string
  w?: number
  h?: number
  thumb?: string
  thumbData?: string
  at?: string
}

/** A run without its architecture and metric series (small enough to list them all). */
export type RunSummary = {
  id: string
  version: string
  name: string
  status: string
  startedAt: string
  endedAt: string | null
  updatedAt: string | null
  final: Record<string, Json>
  last: Record<string, Json>
  metricKeys: string[]
  points: number
  error: string | null
  hasArchitecture: boolean
}

/** `from`/`to` are left out (never undefined: answers must be JSON) when the key is absent. */
export type HparamChange = { key: string; from?: Json; to?: Json }

export type VersionSummary = {
  id: string
  number: number
  title: string
  status: VersionStatus
  author: string
  createdAt: string
  parent: string | null
  summary: string
  /** The version's own metrics, else the newest finished run's final metrics. */
  metrics: Record<string, Json>
  hparamChanges: HparamChange[]
  changeCount: number
  runCount: number
  running: boolean
}

export type ProjectState =
  | { kind: 'no-workspace' }
  | { kind: 'unsupported'; name: string; reason: string; detail?: string }
  /** A workspace on another machine (SSH or a paired Orca server): the worker cannot read its
   *  disk, so versions are what the dashboard last read from the bundle file, if it was open. */
  | { kind: 'remote'; name: string; workspaceId: string; versions: VersionSummary[] | null; reportedAt: number | null; overview: HubOverview | null; dir: string; notes: NoteEntry[] }
  | {
      kind: 'ok'
      name: string
      root: string
      workspaceId: string
      initialized: boolean
      /** The project is in a git repository (versions keep their code there). */
      git: boolean
      helperOutdated: boolean
      agentFiles: { claude: boolean; agents: boolean }
      versions: VersionSummary[]
      error: string | null
      /** The research note in a few lines; null when the project has none yet. */
      overview: HubOverview | null
      /** The note shown (its folder; '' the project's own) and every note of the project. `root`
       *  and the rest are that note's. */
      dir: string
      notes: NoteEntry[]
    }

/** Everything the dashboard needs to draw one version. */
export type VersionDetail = {
  version: VersionRecord
  parent: VersionRecord | null
  runs: (RunSummary & { series: MetricPoint[]; media?: MediaEntry[] })[]
  parentRuns: (RunSummary & { series: MetricPoint[]; media?: MediaEntry[] })[]
  hparams: Record<string, Json>
  parentHparams: Record<string, Json> | null
  architecture: Architecture | null
  architectureSource: 'run' | 'version' | null
  parentArchitecture: Architecture | null
  dataflow: FlowStep[]
  parentDataflow: FlowStep[] | null
}
