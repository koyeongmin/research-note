// `orca plugin check` renders the panel once per scenario. Requests are stubbed here so each
// scenario shows one state without touching the disk.
import { defineCheck } from 'orca/testing'
import type { ProjectState } from './model'
import type { HubOverview } from './overview'

const base = {
  kind: 'ok' as const,
  name: 'cifar-lab',
  root: '/home/me/cifar-lab',
  workspaceId: 'w1',
  dir: '',
  notes: [] as { dir: string; title: string; createdAt: string }[],
  helperOutdated: false,
  agentFiles: { claude: true, agents: true },
  error: null
}

const overview: HubOverview = {
  title: '작은 데이터에서 채널 주의가 정확도를 올리는가',
  question: 'CIFAR-10의 10% 데이터로 학습할 때 SE 블록이 과적합 없이 정확도를 올릴 수 있을까?',
  flow: { total: 7, decided: 5 },
  ideas: { total: 4, pending: 2 },
  versions: { count: 3, latest: { id: 'v003', title: 'Dropout 0.3 추가', status: 'running', running: true } },
  jobs: 1,
  analysis: { counts: { baseline: 1, worse: 1, running: 1 }, best: { metric: 'val_acc', id: 'v001', value: 0.84 }, summary: true },
  paper: { venue: 'NeurIPS 2027', template: 'neurips_2027.zip', sections: 7, drafted: 2, polished: 0, plan: true },
  refs: { research: 5, paper: 12 },
  lastActivity: '2026-11-30T14:00:00+09:00'
}

const fresh: HubOverview = {
  title: '', question: '', flow: { total: 0, decided: 0 }, ideas: { total: 0, pending: 0 }, versions: { count: 0, latest: null }, jobs: 0,
  analysis: { counts: {}, best: null, summary: false }, paper: { venue: '', template: '', sections: 0, drafted: 0, polished: 0, plan: false },
  refs: { research: 0, paper: 0 }, lastActivity: ''
}

const tracked: ProjectState = {
  ...base,
  initialized: true,
  git: true,
  overview,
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

export default defineCheck({
  noWorkspace: { requests: { 'project.state': () => ({ kind: 'no-workspace' }) } },
  noNote: { requests: { 'project.state': () => ({ ...base, initialized: false, git: false, versions: [], overview: null }) } },
  emptyNote: { requests: { 'project.state': () => ({ ...base, initialized: true, git: true, versions: [], overview: fresh }) } },
  remoteFresh: {
    requests: { 'project.state': () => ({ kind: 'remote', name: 'gpu-project', workspaceId: 'w2', versions: null, reportedAt: null, overview: null, dir: '', notes: [] }) }
  },
  remoteReported: {
    requests: {
      'project.state': () => ({
        kind: 'remote', name: 'gpu-project', workspaceId: 'w2',
        versions: tracked.kind === 'ok' ? tracked.versions : [], reportedAt: 1764550000000, overview, dir: '', notes: []
      })
    }
  },
  tracked: { requests: { 'project.state': () => tracked } },
  trackedKorean: { requests: { 'project.state': () => tracked }, storage: { lang: 'ko' } },
  trackedEnglish: { requests: { 'project.state': () => tracked }, storage: { lang: 'en' } },
  // two papers in one project: the second picked
  severalNotes: {
    requests: {
      'project.state': () => ({
        ...tracked,
        dir: 'paper-b',
        root: '/home/me/cifar-lab/paper-b',
        notes: [
          { dir: '', title: '소규모 데이터 증강 비교', createdAt: '2026-11-30T09:00:00+09:00' },
          { dir: 'paper-b', title: '증강과 보정의 관계', createdAt: '2026-12-10T09:00:00+09:00' },
          { dir: 'paper-c', title: '', createdAt: '2026-12-16T09:00:00+09:00' }
        ]
      })
    }
  },
  noNoteEnglish: {
    requests: { 'project.state': () => ({ ...base, initialized: false, git: false, versions: [], overview: null }) },
    storage: { lang: 'en' }
  }
})
