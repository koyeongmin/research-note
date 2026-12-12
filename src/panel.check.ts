// `orca plugin check` renders the panel once per scenario. Requests are stubbed here so each
// scenario shows one state without touching the disk.
import { defineCheck } from 'orca/testing'
import { archV2 } from './fixtures'
import type { ProjectState, VersionDetail } from './model'

const base = {
  kind: 'ok' as const,
  name: 'cifar-lab',
  root: '/home/me/cifar-lab',
  workspaceId: 'w1',
  helperOutdated: false,
  agentFiles: { claude: true, agents: true },
  error: null
}

const tracked: ProjectState = {
  ...base,
  initialized: true,
  versions: [
    {
      id: 'v001', number: 1, title: '기준 ResNet-mini', status: 'success', author: 'claude', createdAt: '2026-11-30T10:00:00+09:00',
      parent: null, summary: '', metrics: { val_acc: 0.84 }, hparamChanges: [], changeCount: 2, runCount: 1, running: false
    },
    {
      id: 'v002', number: 2, title: 'SE 블록 추가', status: 'failed', author: 'codex', createdAt: '2026-11-30T12:00:00+09:00',
      parent: 'v001', summary: 'layer1 뒤에 SE 블록', metrics: { val_acc: 0.81 },
      hparamChanges: [{ key: 'lr', from: 0.001, to: 0.0003 }], changeCount: 1, runCount: 1, running: false
    },
    {
      id: 'v003', number: 3, title: 'Dropout 0.3 추가', status: 'running', author: 'claude', createdAt: '2026-11-30T14:00:00+09:00',
      parent: 'v002', summary: '', metrics: {}, hparamChanges: [{ key: 'dropout', to: 0.3 }], changeCount: 1, runCount: 1, running: true
    }
  ]
}

const detail: VersionDetail = {
  version: {
    schema: 'rnote.version/1', id: 'v002', number: 2, parent: 'v001', title: 'SE 블록 추가', createdAt: '2026-11-30T12:00:00+09:00',
    author: 'codex', status: 'failed', idea: '채널 주의(attention)로 중요한 특징을 강조하면 정확도가 오를 것',
    summary: 'layer1 뒤에 SE 블록 추가, lr 1e-3 → 3e-4', changes: [{ file: 'model.py', what: 'SEBlock 추가' }],
    hparams: { lr: 0.0003 }, dataflow: [], architecture: null, metrics: { val_acc: 0.81 },
    result: '0.84 → 0.81로 하락. 작은 데이터에서 과적합하는 듯.', tags: [], git: null
  },
  parent: null, runs: [], parentRuns: [], hparams: { lr: 0.0003 }, parentHparams: { lr: 0.001 },
  architecture: archV2, architectureSource: 'run', parentArchitecture: null, dataflow: [], parentDataflow: null
}

export default defineCheck({
  noWorkspace: { requests: { 'project.state': () => ({ kind: 'no-workspace' }) } },
  notStarted: { requests: { 'project.state': () => ({ ...base, initialized: false, versions: [] }) } },
  noVersions: { requests: { 'project.state': () => ({ ...base, initialized: true, versions: [] }) } },
  remoteFresh: {
    requests: { 'project.state': () => ({ kind: 'remote', name: 'gpu-project', workspaceId: 'w2', versions: null, reportedAt: null }) }
  },
  remoteReported: {
    requests: {
      'project.state': () => ({
        kind: 'remote', name: 'gpu-project', workspaceId: 'w2',
        versions: tracked.kind === 'ok' ? tracked.versions : [], reportedAt: 1764550000000
      })
    }
  },
  tracked: {
    requests: { 'project.state': () => tracked, 'version.detail': () => detail },
    persisted: { workspace: { selected: 'v002' } }
  },
  trackedKorean: {
    requests: { 'project.state': () => tracked, 'version.detail': () => detail },
    storage: { lang: 'ko' },
    persisted: { workspace: { selected: 'v002' } }
  },
  trackedEnglish: {
    requests: { 'project.state': () => tracked, 'version.detail': () => detail },
    storage: { lang: 'en' },
    persisted: { workspace: { selected: 'v002' } }
  },
  notStartedEnglish: {
    requests: { 'project.state': () => ({ ...base, initialized: false, versions: [] }) },
    storage: { lang: 'en' }
  }
})
