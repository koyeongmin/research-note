// The panel/editor <-> worker contract, declared once: the worker, the sidebar panel and the
// dashboard editor all read it.
import type { ProjectState, VersionDetail, VersionStatus, VersionSummary } from './model'

export {}

declare module 'orca' {
  interface PluginRequests {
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
