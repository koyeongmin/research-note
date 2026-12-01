import { assert, test } from 'orca/testing'
import { archV1, archV2 } from '../src/fixtures'
import type { MetricPoint } from '../src/model'
import { niceTicks, seriesOf, xKey } from './charts'
import { buildView, collapsibleGroups, diffArchitectures, layout } from './graph'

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
  assert.deepEqual(collapsibleGroups(archV1), ['stem', 'layer1'])
  const diff = diffArchitectures(archV1, null)
  const view = buildView(archV1, diff, new Set(['stem', 'layer1']))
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
  const view = buildView(archV2, diff, new Set(['layer1']))
  assert.equal(view.nodes.find((n) => n.id === 'group:layer1')!.status, 'same')
  assert.equal(view.nodes.find((n) => n.id === 'se')!.status, 'added')
})

test('layout layers nodes top to bottom and routes skip edges around', () => {
  const view = buildView(archV1, diffArchitectures(archV1, null), new Set())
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
