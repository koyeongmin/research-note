// The design's data-flow graph: edges, layout, and reading flows written before the graph.
import { assert, test } from 'orca/testing'
import { autoLayout, canvasSize, edgeRefusal, edgesOf, NODE_H, NODE_W, newNodeId, placeNodes, removeNode } from './flow'
import { emptyHub, encodeHub, mergeHub, normalizeHub, type FlowStage } from './hub'
import { buildPrompt } from './prompts'

const node = (id: string, inputs: string[] = [], extra: Partial<FlowStage> = {}): FlowStage => ({ id, title: id, kind: '', inputs, summary: '', points: [], output: '', open: [], status: 'todo', ...extra })

// two datasets, two models, one merge: the shape the graph exists for
const fusion = () => [node('img'), node('txt'), node('cnn', ['img']), node('bert', ['txt']), node('fuse', ['cnn', 'bert']), node('eval', ['fuse'])]

test('edges come from inputs; unknown ids and self-loops are ignored', () => {
  const nodes = [node('a'), node('b', ['a', 'ghost', 'b'])]
  assert.deepEqual(edgesOf(nodes), [{ from: 'a', to: 'b' }])
})

test('an edge is refused when it would loop, repeat, point at itself or at nothing', () => {
  const nodes = fusion()
  assert.equal(edgeRefusal(nodes, 'img', 'fuse'), null)
  assert.equal(edgeRefusal(nodes, 'eval', 'img'), 'loop')
  assert.equal(edgeRefusal(nodes, 'cnn', 'fuse'), 'exists')
  assert.equal(edgeRefusal(nodes, 'cnn', 'cnn'), 'self')
  assert.equal(edgeRefusal(nodes, 'cnn', 'ghost'), 'missing')
})

test('removing a node removes the edges that touched it', () => {
  const left = removeNode(fusion(), 'cnn')
  assert.ok(!left.some((n) => n.id === 'cnn'))
  assert.deepEqual(left.find((n) => n.id === 'fuse')!.inputs, ['bert'])
})

test('new node ids follow the kind and never clash', () => {
  const nodes = [node('model'), node('model-2')]
  assert.equal(newNodeId(nodes, 'model'), 'model-3')
  assert.equal(newNodeId(nodes, 'data'), 'data')
  assert.equal(newNodeId(nodes, '데이터'), 'node')
})

test('layout: rows by distance from the data, parallel branches side by side, no overlap', () => {
  const pos = autoLayout(fusion())
  const x = (id: string) => pos.get(id)!.x
  const y = (id: string) => pos.get(id)!.y
  assert.equal(y('img'), y('txt'))
  assert.ok(y('cnn') > y('img'))
  assert.equal(y('cnn'), y('bert'))
  assert.ok(y('fuse') > y('cnn'))
  assert.ok(y('eval') > y('fuse'))
  assert.notEqual(x('cnn'), x('bert'))
  // a branch runs straight down from its data
  assert.equal(x('cnn'), x('img'))
  assert.equal(x('bert'), x('txt'))
  const all = [...pos.values()]
  for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) assert.ok(Math.abs(a.x - b.x) >= NODE_W || Math.abs(a.y - b.y) >= NODE_H)
  const size = canvasSize(pos)
  assert.ok(size.h > y('eval') + NODE_H - 1)
})

test('layout: a node with no lines sits on top, and a chain under it runs in one column', () => {
  const pos = autoLayout([node('problem'), node('data'), node('model', ['data']), node('eval', ['model'])])
  assert.ok(pos.get('problem')!.y < pos.get('data')!.y)
  assert.equal(new Set([...pos.values()].map((p) => p.x)).size, 1)
  // nothing linked: one column
  const none = autoLayout([node('a'), node('b'), node('c')])
  assert.equal(new Set([...none.values()].map((p) => p.x)).size, 1)
})

test('layout survives a loop written into the file', () => {
  const pos = autoLayout([node('a', ['c']), node('b', ['a']), node('c', ['b'])])
  assert.equal(pos.size, 3)
})

test('a dragged node keeps its place; an automatic one moves off it', () => {
  const nodes = [node('a'), node('b', ['a'])]
  const auto = autoLayout(nodes)
  // a is dragged onto where b would go
  nodes[0].pos = { ...auto.get('b')!, down: true }
  const pos = placeNodes(nodes)
  assert.deepEqual(pos.get('a'), auto.get('b'))
  assert.ok(Math.abs(pos.get('b')!.x - pos.get('a')!.x) >= NODE_W)
})

test('a flow written before the graph becomes a chain; the problem statement stays apart', () => {
  const hub = normalizeHub({ design: { flow: [{ id: 'problem', title: 'P' }, { id: 'data', title: 'D' }, { id: 'model', title: 'M' }] } })
  assert.deepEqual(hub.design.flow.map((n) => n.inputs), [[], [], ['data']])
  assert.deepEqual(hub.design.flow.map((n) => n.kind), ['problem', 'data', 'model'])
  // a graph is read as it is
  const graph = normalizeHub({ design: { flow: [{ id: 'a', title: 'A', inputs: [] }, { id: 'b', title: 'B', kind: 'model', inputs: 'a', pos: { x: -5, y: 99999.4, down: true } }, { id: 'old', title: 'Old', pos: { x: 40, y: 10 } }, { id: 'c', title: 'C' }] } })
  assert.deepEqual(graph.design.flow.map((n) => n.inputs), [[], ['a'], [], []])
  assert.deepEqual(graph.design.flow[1].pos, { x: 0, y: 20000, down: true })
  // a place from the older left-to-right drawing is dropped
  assert.equal(graph.design.flow[3].pos, undefined)
  assert.equal(graph.design.flow[1].kind, 'model')
  // and written back as it was read
  assert.deepEqual(normalizeHub(JSON.parse(encodeHub(graph))).design.flow, graph.design.flow)
})

test('a person moving a node and an agent connecting it both survive the merge', () => {
  const base = emptyHub('t0')
  base.design.flow = [node('a'), node('b')]
  const mine = structuredClone(base)
  mine.design.flow[1].pos = { x: 300, y: 40, down: true }
  const agent = structuredClone(base)
  agent.design.flow[1].inputs = ['a']
  const merged = mergeHub(base, agent, mine)
  assert.deepEqual(merged.design.flow[1].pos, { x: 300, y: 40, down: true })
  assert.deepEqual(merged.design.flow[1].inputs, ['a'])
})

test('prompts describe the graph: kinds, inputs, merge, and leave pos to people', () => {
  const hub = emptyHub('t0')
  hub.design.chat = [{ id: 'm1', role: 'me', text: 'two datasets, one fused model', createdAt: '' }]
  for (const lang of ['ko', 'en'] as const) {
    const p = buildPrompt({ kind: 'chat' }, hub, 'claude', lang)
    assert.ok(p.includes('"inputs"'))
    assert.ok(p.includes('merge'))
    assert.ok(p.includes('"pos"'))
    // the starting chain is in the snapshot, so a first write keeps every node
    assert.ok(p.includes('"id": "preprocess"'))
    assert.ok(p.includes(lang === 'ko' ? '기본 연결도' : 'starting graph'))
  }
  hub.design.flow = fusion()
  const now = buildPrompt({ kind: 'chat' }, hub, 'codex', 'en')
  assert.ok(now.includes('- fuse (fuse, kind -) ← cnn, bert'))
})
