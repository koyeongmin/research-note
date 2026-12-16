// The panel/editor <-> worker contract, declared once: the worker, the sidebar panel and the
// dashboard editor all read it.
import type { ProjectState, VersionDetail, VersionStatus, VersionSummary } from './model'
import type { HubOverview } from './overview'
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
    'agent.ask': { input: { agent: AgentId; prompt: string; model?: string; effort?: string; note?: string }; output: { ok: boolean; reason?: string; detail?: string } }
    /**
     * Starts the design conversation's agent with the whole context (`prompt`). It then waits for
     * the next messages itself, in the same terminal (see chat-wait.ts).
     */
    'chat.send': {
      input: { agent: AgentId; chat: string; prompt: string; model?: string; effort?: string; note?: string }
      output: { ok: boolean; terminalId?: string; reason?: string; detail?: string }
    }
    /**
     * Starts a training run (rnote.py run) in the focused project when it is on this computer.
     * `remote`: the project is elsewhere, so the hub queues it for the server helper instead.
     */
    'job.start': {
      input: { command: string; title?: string; version?: string; gpu?: string; docker?: DockerStart; note?: string }
      /** `failed`: it ran but ended at once (its output is in `reason`). */
      output: { ok: boolean; id?: string; remote?: boolean; failed?: boolean; reason?: string }
    }
    /** The project's hyperparameter config (`file`, or one found when empty), when the project is on
     *  this computer (`remote`: the server helper stamps it into project.rnote instead). */
    /** "New version" (`from`: the version to copy) or discarding the draft `discard`, here. */
    'version.draft': { input: { from?: string; discard?: string; note?: string }; output: { ok: boolean; remote?: boolean; id?: string; reason?: string } }
    'hparams.read': { input: { file?: string; note?: string }; output: { ok: boolean; remote?: boolean; hparams?: HpFile; reason?: string } }
    /** Writes values into the config, if it is still as read (`changed` when it isn't). */
    'hparams.write': {
      input: { file: string; edits: Record<string, string>; mtime: number; note?: string }
      output: { ok: boolean; remote?: boolean; hparams?: HpFile; changed?: boolean; reason?: string }
    }
    /** The docker images where the focused project is, when that is this computer (`remote`: the
     *  server helper stamps them into project.rnote instead). */
    /** The containers where the focused project is, each marked whether it mounts the project
     *  (`remote`: the server helper stamps them into project.rnote instead). */
    'docker.containers': { output: { ok: boolean; remote?: boolean; containers: DockerContainer[]; error?: string } }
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
    'media.open': { input: { path: string }; output: { opened: boolean; reason?: string } }
    /** Opens the paper's compiled PDF (a .pdf inside the project, outside .rnote/) in an Orca tab. */
    'paper.pdf': { input: { path: string }; output: { opened: boolean; reason?: string } }
    /** The version the research note should show first. */
    'dashboard.selected': { output: { id: string | null } }
    /** The research note tells the worker the versions it carries and its overview, so the panel
     *  can show a remote project's (either may come alone). */
    'bundle.report': { input: { versions?: VersionSummary[]; overview?: HubOverview }; output: { ok: boolean } }
  }
  interface PluginPanelEvents {
    /** Records changed (files under .rnote/ locally, or a dashboard report for a remote project). */
    'history.changed': { root: string }
    /** Someone asked the dashboard to show this version. */
    'dashboard.select': { id: string | null }
  }
}
