// The panel/editor <-> worker contract, declared once: the worker, the sidebar panel and the
// dashboard editor all read it.
import type { ArtifactSpec } from './artifacts'
import type { CodeAsk } from './code'
import type { Lang } from './i18n'
import type { ProjectState, VersionDetail, VersionStatus, VersionSummary } from './model'
import type { HubOverview } from './overview'
import type { NoteEntry } from './notes'
import type { ModelOption } from './models'
import type { AgentId } from './prompts'
import type { HpFile } from './hparams'
import type { DockerContainer, DockerImage, DockerStart } from './runner'

export {}

declare module 'orca' {
  interface PluginRequests {
    /** Opens the project's research hub (.rnote/project.rnote), creating the file when missing. */
    'hub.open': {
      /** `created`: the person made the file by hand (shown `manual` command), so only open it. */
      input: { created?: boolean }
      output: { opened: boolean; reason?: string; manual?: string; detail?: string }
    }
    /** The hub editor showed a real (non-empty) project.rnote, so the file exists in this workspace. */
    'hub.seen': { output: { ok: boolean } }
    /** Starts Claude Code or Codex in the focused workspace with this prompt (it edits the hub file). */
    'agent.ask': { input: { agent: AgentId; prompt: string; model?: string; effort?: string; note?: string; dir?: string }; output: { ok: boolean; reason?: string; detail?: string } }
    /**
     * Starts the design conversation's agent with the whole context (`prompt`). It then waits for
     * the next messages itself, in the same terminal (see chat-wait.ts).
     */
    'chat.send': {
      input: { agent: AgentId; chat: string; prompt: string; model?: string; effort?: string; note?: string; dir?: string }
      output: { ok: boolean; terminalId?: string; reason?: string; detail?: string }
    }
    /**
     * Starts a training run (rnote.py run) in the focused project when it is on this computer.
     * `remote`: the project is elsewhere, so the hub queues it for the server helper instead.
     */
    'job.start': {
      input: { command: string; title?: string; version?: string; gpu?: string; docker?: DockerStart; note?: string; dir?: string }
      /** `failed`: it ran but ended at once (its output is in `reason`). */
      output: { ok: boolean; id?: string; remote?: boolean; failed?: boolean; reason?: string }
    }
    /** The project's hyperparameter config (`file`, or one found when empty), when the project is on
     *  this computer (`remote`: the server helper stamps it into project.rnote instead). */
    /** "New version" (`from`: the version to copy) or discarding the draft `discard`, here. */
    'version.draft': { input: { from?: string; discard?: string; note?: string; dir?: string }; output: { ok: boolean; remote?: boolean; id?: string; reason?: string } }
    /** Makes a figure or table from the records here (rnote.py figure / table). */
    'artifact.make': { input: { spec: ArtifactSpec; note?: string; dir?: string }; output: { ok: boolean; remote?: boolean; out?: string; reason?: string } }
    /** Reads a version's code from git into the note (`codeView`), or copies it to .rnote/code/. */
    'code.read': { input: { ask: CodeAsk; note?: string; dir?: string }; output: { ok: boolean; remote?: boolean; out?: string; reason?: string } }
    /** Gets the project ready for experiments: .rnote/ tools, agent rules, git. */
    'project.prepare': { input: { lang: Lang; note?: string; dir?: string }; output: { ok: boolean; remote?: boolean; reason?: string } }
    'hparams.read': { input: { file?: string; note?: string; dir?: string }; output: { ok: boolean; remote?: boolean; hparams?: HpFile; reason?: string } }
    /** Writes values into the config, if it is still as read (`changed` when it isn't). */
    'hparams.write': {
      input: { file: string; edits: Record<string, string>; mtime: number; note?: string; dir?: string }
      output: { ok: boolean; remote?: boolean; hparams?: HpFile; changed?: boolean; reason?: string }
    }
    /** The docker images where the focused project is, when that is this computer (`remote`: the
     *  server helper stamps them into project.rnote instead). */
    /** The containers where the focused project is, each marked whether it mounts the project
     *  (`remote`: the server helper stamps them into project.rnote instead). */
    'docker.containers': { input: { dir?: string }; output: { ok: boolean; remote?: boolean; containers: DockerContainer[]; error?: string } }
    'docker.images': { output: { ok: boolean; remote?: boolean; images: DockerImage[]; error?: string } }
    /** Codex's model list on this computer (from its own cache); empty when Codex isn't set up here. */
    'agent.models': { output: { codex: ModelOption[] } }
    /** What this computer's Orca reports about workspaces and projects, for support. */
    'diag.dump': { output: { text: string } }
    /** The focused workspace's project and its version summaries. */
    'project.state': { output: ProjectState }
    /** Creates .rnote/ (helper, agent guide, dashboard bundle) and optionally the CLAUDE.md / AGENTS.md rules. Local workspaces only. */
    'project.setup': { input: { agentFiles: boolean }; output: ProjectState }
    /** Full detail of one version (default: the newest). Local workspaces only. */
    'version.detail': { input: { id?: string | null }; output: VersionDetail | null }
    /** Changes a version's status or result note from the UI. Local workspaces only. */
    'version.update': {
      input: { id: string; status?: VersionStatus; result?: string }
      output: ProjectState
    }
    /** Opens .rnote/dashboard.rnote in the dashboard editor, showing `id`. */
    /** Opens the research note at this version (its experiment tab). */
    'dashboard.open': { input: { id?: string | null }; output: { opened: boolean; reason?: string } }
    /** Opens a run's image or video (a path under .rnote/media/) in an Orca tab. */
    'media.open': { input: { path: string; dir?: string }; output: { opened: boolean; reason?: string } }
    /** Opens the paper's compiled PDF (a .pdf inside the project, outside .rnote/) in an Orca tab. */
    'paper.pdf': { input: { path: string; dir?: string }; output: { opened: boolean; reason?: string } }
    /** The version the research note should show first. */
    'dashboard.selected': { output: { id: string | null } }
    /** The research note tells the worker the versions it carries and its overview, so the panel
     *  can show a remote project's (either may come alone). */
    'bundle.report': { input: { versions?: VersionSummary[]; overview?: HubOverview; dir?: string; notes?: NoteEntry[] }; output: { ok: boolean } }
    /** Picks the note in folder `dir` ('' the project's own) and opens it. */
    'note.open': { input: { dir: string }; output: { opened: boolean; reason?: string } }
    /** Starts a note in a new (or existing) folder of the project and opens it; a remote project's
     *  is queued for its server helper by the open note (`queued`). */
    'note.create': { input: { dir: string; title: string }; output: { ok: boolean; dir?: string; queued?: boolean; reason?: string } }
    /** The open note asks for a remote project's new note to queue (handed out once). */
    'note.pending': { output: { note: { dir: string; title: string } | null } }
  }
  interface PluginPanelEvents {
    /** Records changed (files under .rnote/ locally, or a dashboard report for a remote project). */
    'history.changed': { root: string }
    /** Someone asked the dashboard to show this version. */
    'dashboard.select': { id: string | null; dir?: string }
    /** A remote project's new note waits: the open note asks for it (`note.pending`). */
    'note.pending': Record<string, never>
  }
}
