// The panel/editor <-> worker contract, declared once: the worker, the sidebar panel and the
// dashboard editor all read it.
import type { ProjectState, VersionDetail, VersionStatus, VersionSummary } from './model'
import type { ModelOption } from './models'
import type { AgentId } from './prompts'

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
    'agent.ask': { input: { agent: AgentId; prompt: string; model?: string; effort?: string }; output: { ok: boolean; reason?: string; detail?: string } }
    /**
     * A turn of the design conversation: `followUp` goes to the conversation's running agent
     * (`terminalId`: one the hub knows of, e.g. the server helper's), else an agent starts with `prompt`.
     */
    'chat.send': {
      input: { agent: AgentId; chat: string; prompt: string; followUp: string; terminalId?: string; model?: string; effort?: string }
      output: { ok: boolean; mode?: 'followUp' | 'launched'; terminalId?: string; reason?: string; detail?: string }
    }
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
    'dashboard.open': { input: { id?: string | null }; output: { opened: boolean; reason?: string } }
    /** The version the dashboard should show first. */
    'dashboard.selected': { output: { id: string | null } }
    /** The dashboard tells the worker what it read, so the panel can list a remote project's versions. */
    'bundle.report': { input: { versions: VersionSummary[] }; output: { ok: boolean } }
  }
  interface PluginPanelEvents {
    /** Records changed (files under .rnote/ locally, or a dashboard report for a remote project). */
    'history.changed': { root: string }
    /** Someone asked the dashboard to show this version. */
    'dashboard.select': { id: string | null }
  }
}
