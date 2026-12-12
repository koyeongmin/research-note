// Test fixtures: a small two-version project with one training run each.
import { mkdtempSync, promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ArchNode, Architecture, RunRecord, VersionRecord } from './model'

export const archV1: Architecture = {
  source: 'torch',
  modelClass: 'Net',
  totalParams: 1000,
  trainableParams: 1000,
  inputShape: [2, 3, 8, 8],
  nodes: [
    { id: 'input:x', kind: 'input', type: 'Input', label: 'x', params: 0, detail: '', group: 'input', outShape: [2, 3, 8, 8] },
    { id: 'stem.0', kind: 'module', type: 'Conv2d', label: 'stem.0', params: 448, detail: '3, 16, kernel_size=(3, 3)', group: 'stem' },
    { id: 'stem.1', kind: 'module', type: 'ReLU', label: 'stem.1', params: 0, detail: '', group: 'stem' },
    { id: 'layer1.0.conv', kind: 'module', type: 'Conv2d', label: 'layer1.0.conv', params: 2320, detail: '16, 16', group: 'layer1' },
    { id: 'add', kind: 'op', type: 'add', label: 'add', params: 0, detail: '', group: 'layer1', scope: 'layer1.0' },
    { id: 'fc', kind: 'module', type: 'Linear', label: 'fc', params: 170, detail: 'in=16, out=10', group: 'fc' },
    { id: 'output', kind: 'output', type: 'Output', label: 'output', params: 0, detail: '', group: 'output' }
  ],
  edges: [
    ['input:x', 'stem.0'],
    ['stem.0', 'stem.1'],
    ['stem.1', 'layer1.0.conv'],
    ['layer1.0.conv', 'add'],
    ['stem.1', 'add'],
    ['add', 'fc'],
    ['fc', 'output']
  ],
  approximate: false,
  modules: [{ path: 'stem', type: 'Sequential', params: 448 }]
}

export const archV2: Architecture = {
  ...archV1,
  totalParams: 1300,
  nodes: ([
    ...archV1.nodes.filter((n) => n.id !== 'fc' && n.id !== 'output'),
    { id: 'se', kind: 'module', type: 'SEBlock', label: 'se', params: 300, detail: '', group: 'se' },
    { id: 'fc', kind: 'module', type: 'Linear', label: 'fc', params: 170, detail: 'in=16, out=10, bias=False', group: 'fc' },
    { id: 'output', kind: 'output', type: 'Output', label: 'output', params: 0, detail: '', group: 'output' }
  ] as ArchNode[]).filter((n) => n.id !== 'stem.1'),
  edges: [
    ['input:x', 'stem.0'],
    ['stem.0', 'layer1.0.conv'],
    ['layer1.0.conv', 'add'],
    ['stem.0', 'add'],
    ['add', 'se'],
    ['se', 'fc'],
    ['fc', 'output']
  ]
}

export function version(n: number, extra: Partial<VersionRecord> = {}): VersionRecord {
  const id = `v${String(n).padStart(3, '0')}`
  return {
    schema: 'rnote.version/1',
    id,
    number: n,
    parent: n > 1 ? `v${String(n - 1).padStart(3, '0')}` : null,
    title: `버전 ${n}`,
    createdAt: `2026-11-30T1${n}:00:00+09:00`,
    author: 'claude',
    status: 'draft',
    idea: '',
    summary: '',
    changes: [],
    hparams: {},
    dataflow: [],
    architecture: null,
    metrics: {},
    result: '',
    tags: [],
    git: null,
    ...extra
  }
}

export function run(id: string, versionId: string, extra: Partial<RunRecord> = {}): RunRecord {
  return {
    schema: 'rnote.run/1',
    id,
    version: versionId,
    name: 'train.py',
    status: 'finished',
    startedAt: '2026-11-30T12:00:00+09:00',
    hparams: { 'optim.lr': 0.001, epochs: 3 },
    architecture: archV1,
    dataflow: [{ label: 'Dataset', detail: 'CIFAR10' }],
    metrics: [
      { t: 1, epoch: 0, loss: 1.0, val_acc: 0.5 },
      { t: 2, epoch: 1, loss: 0.7, val_acc: 0.6 }
    ],
    final: { val_acc: 0.6 },
    ...extra
  }
}

export async function makeProject(opts: { setup?: boolean } = {}): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'rnote-test-'))
  if (opts.setup === false) return root
  const base = join(root, '.rnote')
  await fs.mkdir(join(base, 'versions'), { recursive: true })
  await fs.mkdir(join(base, 'runs'), { recursive: true })
  const write = (p: string, v: unknown) => fs.writeFile(join(base, p), JSON.stringify(v, null, 2))
  await write('versions/v001.json', version(1, { status: 'success', title: '기준 모델', hparams: { lr: 0.001 } }))
  await write(
    'versions/v002.json',
    version(2, { title: 'SE 블록 추가', hparams: { lr: 0.0003 }, dataflow: [{ label: 'Dataset', detail: 'CIFAR10 + flip' }] })
  )
  await write('runs/r1.json', run('r1', 'v001'))
  await write(
    'runs/r2.json',
    run('r2', 'v002', {
      status: 'running',
      architecture: archV2,
      hparams: { 'optim.lr': 0.0003, epochs: 3 },
      final: {},
      metrics: [{ t: 1, epoch: 0, loss: 0.9, val_acc: 0.55 }]
    })
  )
  return root
}
