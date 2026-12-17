import { assert, test } from 'orca/testing'
import { archV1, archV2 } from '../src/fixtures'
import type { MetricPoint } from '../src/model'
import { niceTicks, seriesOf, xKey } from './charts'
import type { Architecture } from '../src/model'
import { buildView, chainOf, collapsibleGroups, defaultOpen, diffArchitectures, layout } from './graph'

test('diff marks added, changed and removed layers', () => {
  const diff = diffArchitectures(archV2, archV1)
  assert.equal(diff.status.get('se'), 'added')
  assert.equal(diff.status.get('fc'), 'changed') // detail gained bias=False
  assert.equal(diff.status.get('stem.0'), 'same')
  assert.deepEqual(diff.removed.map((n) => n.id), ['stem.1'])
  // no parent: nothing is marked
  assert.equal(diffArchitectures(archV2, null).status.get('se'), 'same')
})

test('ops match by scope and order, not by fx global names', () => {
  const op = (id: string, scope: string) => ({ id, kind: 'op' as const, type: 'relu', label: 'relu', params: 0, detail: '', group: scope.split('.')[0], scope })
  const prev = { ...archV1, nodes: [op('relu', 'se'), op('relu_1', 'layer1.0')], edges: [] }
  const cur = { ...archV1, nodes: [op('relu', 'layer1.0')], edges: [] }
  const diff = diffArchitectures(cur, prev)
  assert.equal(diff.status.get('relu'), 'same') // layer1.0's relu, renamed from relu_1
  assert.deepEqual(diff.removed.map((n) => n.scope), ['se'])
})

test('collapsing a block folds its members and their edges', () => {
  assert.deepEqual(collapsibleGroups(archV1), ['stem', 'layer1', 'layer1.0'])
  const diff = diffArchitectures(archV1, null)
  const view = buildView(archV1, diff, new Set())
  assert.deepEqual(view.nodes.map((n) => n.id), ['input:x', 'group:stem', 'group:layer1', 'fc', 'output'])
  assert.deepEqual(view.edges, [
    ['input:x', 'group:stem'],
    ['group:stem', 'group:layer1'],
    ['group:layer1', 'fc'],
    ['fc', 'output']
  ])
  const stem = view.nodes.find((n) => n.id === 'group:stem')!
  assert.equal(stem.members!.length, 2)
  assert.ok(stem.sub.startsWith('Sequential · 2개 층'))
})

test('a collapsed block takes its members diff status', () => {
  const diff = diffArchitectures(archV2, archV1)
  const view = buildView(archV2, diff, new Set(['stem']))
  assert.equal(view.nodes.find((n) => n.id === 'group:layer1')!.status, 'same')
  assert.equal(view.nodes.find((n) => n.id === 'se')!.status, 'added')
})

test('layout layers nodes top to bottom and routes skip edges around', () => {
  const view = buildView(archV1, diffArchitectures(archV1, null), new Set(collapsibleGroups(archV1)))
  const lay = layout(view)
  const y = (id: string) => lay.nodes.find((n) => n.id === id)!.y
  assert.ok(y('input:x') < y('stem.0'))
  assert.ok(y('layer1.0.conv') < y('add'))
  assert.ok(y('add') < y('fc'))
  // stem.1 -> add skips over layer1.0.conv: routed with a straight side segment
  const skip = lay.edges.find((e) => e.from.id === 'stem.1' && e.to.id === 'add')!
  assert.ok(skip.d.includes('L'))
  for (const n of lay.nodes) assert.ok(n.x - n.w / 2 >= 0 && n.x + n.w / 2 <= lay.width)
})

test('chart helpers pick x and ticks', () => {
  const pts: MetricPoint[] = [
    { epoch: 0, loss: 1 },
    { epoch: 1, loss: 0.5 },
    { epoch: 2 }
  ]
  assert.equal(xKey(pts), 'epoch')
  assert.deepEqual(seriesOf(pts, 'loss'), [
    [0, 1],
    [1, 0.5]
  ])
  assert.deepEqual(niceTicks(0.43, 0.91, 4), [0.4, 0.6, 0.8, 1])
  assert.deepEqual(niceTicks(0, 1, 5), [0, 0.2, 0.4, 0.6, 0.8, 1])
  assert.equal(xKey([{ loss: 1 }]), null)
})

test('blocks open level by level, and a block can be shown alone', () => {
  assert.deepEqual(chainOf(archV1.nodes.find((n) => n.id === 'add')!), ['layer1', 'layer1.0'])
  assert.deepEqual(chainOf(archV1.nodes.find((n) => n.id === 'layer1.0.conv')!), ['layer1', 'layer1.0'])
  assert.deepEqual(chainOf({ id: 'c', kind: 'module', type: 'Conv2d', label: 'conv1', params: 0, detail: '', group: 'stem' }), ['stem'], 'an agent label in a group')
  const diff = diffArchitectures(archV1, null)
  // opening layer1 shows its inner block folded
  const one = buildView(archV1, diff, new Set(['layer1']))
  assert.deepEqual(one.nodes.map((n) => n.id), ['input:x', 'group:stem', 'group:layer1.0', 'fc', 'output'])
  assert.equal(one.nodes.find((n) => n.id === 'group:layer1.0')!.members!.length, 2)
  // layer1 alone: the rest of the model becomes one input and one output
  const alone = buildView(archV1, diff, new Set(['layer1', 'layer1.0']), 'layer1')
  assert.deepEqual(alone.nodes.map((n) => n.id), ['focus:in', 'layer1.0.conv', 'add', 'focus:out'])
  assert.deepEqual(alone.edges, [['focus:in', 'layer1.0.conv'], ['layer1.0.conv', 'add'], ['focus:in', 'add'], ['add', 'focus:out']])
  assert.equal(alone.nodes.find((n) => n.id === 'layer1.0.conv')!.title, '0.conv', 'paths read from the block in view')
  // small models open fully, big ones start folded
  assert.deepEqual([...defaultOpen(archV1)], ['stem', 'layer1', 'layer1.0'])
  assert.deepEqual([...defaultOpen(archV1, 3)], [])
})

test('several models side by side, and an external model as one box', () => {
  const io = (id: string, kind: 'input' | 'output', model: string) => ({ id, kind, type: kind, label: kind === 'input' ? 'z' : 'output', params: 0, detail: '', group: kind, model })
  const mod = (label: string, extra = {}) => ({ id: label, kind: 'module' as const, type: 'Linear', label, params: 10, detail: '', group: label.split('.')[0], scope: label.split('.').slice(0, -1).join('.'), ...extra })
  const arch: Architecture = {
    source: 'torch',
    modelClass: 'G + D',
    models: [{ name: 'generator', modelClass: 'G', totalParams: 20 }, { name: 'discriminator', modelClass: 'D', totalParams: 1000 }],
    nodes: [
      io('input:generator.z', 'input', 'generator'),
      mod('generator.fc1'),
      mod('generator.fc2'),
      io('output:generator', 'output', 'generator'),
      io('input:discriminator.x', 'input', 'discriminator'),
      mod('discriminator.backbone', { type: 'ResNet', params: 1000, external: { lib: 'timm', frozen: true } }),
      mod('discriminator.head'),
      io('output:discriminator', 'output', 'discriminator')
    ],
    edges: [
      ['input:generator.z', 'generator.fc1'], ['generator.fc1', 'generator.fc2'], ['generator.fc2', 'output:generator'],
      ['output:generator', 'input:discriminator.x'],
      ['input:discriminator.x', 'discriminator.backbone'], ['discriminator.backbone', 'discriminator.head'], ['discriminator.head', 'output:discriminator']
    ],
    modules: [{ path: 'generator', type: 'G', params: 20 }, { path: 'discriminator', type: 'D', params: 1010 }]
  }
  assert.deepEqual(collapsibleGroups(arch), ['generator', 'discriminator'])
  assert.deepEqual([...defaultOpen(arch, 0)], ['generator', 'discriminator'], 'a big pair opens each model')
  const diff = diffArchitectures(arch, null)
  const folded = buildView(arch, diff, new Set())
  assert.deepEqual(folded.nodes.map((n) => n.id), ['input:generator.z', 'group:generator', 'output:generator', 'input:discriminator.x', 'group:discriminator', 'output:discriminator'])
  assert.ok(folded.nodes.find((n) => n.id === 'group:generator')!.sub.startsWith('G · 2개 층'))
  assert.equal(folded.nodes[0].title, '입력 generator.z')
  assert.equal(folded.nodes[2].title, '출력 · generator')
  // one model alone: its own input and output, no stand-ins
  const d = buildView(arch, diff, new Set(['discriminator']), 'discriminator')
  assert.deepEqual(d.nodes.map((n) => n.id), ['input:discriminator.x', 'discriminator.backbone', 'discriminator.head', 'output:discriminator'])
  assert.equal(d.nodes[0].title, '입력 z', 'its own input, no model name')
  const box = d.nodes.find((n) => n.id === 'discriminator.backbone')!
  assert.ok(box.external)
  assert.equal(box.title, 'backbone')
  assert.ok(box.sub.startsWith('ResNet · 외부 timm · 고정'), box.sub)
})
