// The design's data-flow graph: nodes are the steps of design.flow (a dataset, a preprocessing, a
// model, a fusion…) and each node lists the nodes whose data comes into it (`inputs`). Edges only
// say which way data goes. Several datasets, parallel models and a node that merges their
// predictions are all just nodes and inputs.
//
// The layout is automatic (top to bottom, by how far a node is from the data it starts from); a
// node a person dragged keeps its `pos`, and "Arrange" clears those. Pure functions, tested in Node.

import type { FlowStage } from './hub'

export const NODE_W = 160
export const NODE_H = 66
const GAP_X = 20
const GAP_Y = 28
const PAD = 16

export type Point = { x: number; y: number }

/** The inputs of each node that point at a node that exists (and not at itself). */
export function edgesOf(nodes: FlowStage[]): { from: string; to: string }[] {
  const ids = new Set(nodes.map((n) => n.id))
  const out: { from: string; to: string }[] = []
  for (const n of nodes) for (const from of n.inputs) if (from !== n.id && ids.has(from)) out.push({ from, to: n.id })
  return out
}

/** Whether data can already get from `from` to `to` (so `to -> from` would close a loop). */
export function reaches(nodes: FlowStage[], from: string, to: string): boolean {
  const next = new Map<string, string[]>()
  for (const e of edgesOf(nodes)) next.set(e.from, [...(next.get(e.from) ?? []), e.to])
  const seen = new Set<string>()
  const stack = [from]
  while (stack.length) {
    const id = stack.pop()!
    if (id === to) return true
    if (seen.has(id)) continue
    seen.add(id)
    stack.push(...(next.get(id) ?? []))
  }
  return false
}

export type EdgeRefusal = 'self' | 'exists' | 'loop' | 'missing'

/** Why `from -> to` can't be added, or null when it can. */
export function edgeRefusal(nodes: FlowStage[], from: string, to: string): EdgeRefusal | null {
  if (from === to) return 'self'
  const target = nodes.find((n) => n.id === to)
  if (!target || !nodes.some((n) => n.id === from)) return 'missing'
  if (target.inputs.includes(from)) return 'exists'
  if (reaches(nodes, to, from)) return 'loop'
  return null
}

/** A new node id from its kind: `model`, then `model-2`, `model-3`… */
export function newNodeId(nodes: FlowStage[], kind: string): string {
  const base = (kind || 'node').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'node'
  const ids = new Set(nodes.map((n) => n.id))
  if (!ids.has(base)) return base
  for (let i = 2; ; i++) if (!ids.has(`${base}-${i}`)) return `${base}-${i}`
}

/** Removes a node and every edge that touched it. */
export function removeNode(nodes: FlowStage[], id: string): FlowStage[] {
  return nodes.filter((n) => n.id !== id).map((n) => (n.inputs.includes(id) ? { ...n, inputs: n.inputs.filter((x) => x !== id) } : n))
}

/**
 * Rows by the longest path from a node with no inputs (edges that would close a loop are ignored),
 * each node as near under the middle of its inputs as the row leaves room for, so lines run
 * straight down where they can. Nodes with no lines at all (the problem statement) stack on top.
 */
export function autoLayout(nodes: FlowStage[]): Map<string, Point> {
  const ids = nodes.map((n) => n.id)
  const index = new Map(ids.map((id, i) => [id, i]))
  const ins = new Map<string, string[]>(ids.map((id) => [id, []]))
  // keep only edges that go forward in a depth-first order, so a loop cannot hang the layering
  const state = new Map<string, 0 | 1 | 2>()
  const outs = new Map<string, string[]>(ids.map((id) => [id, []]))
  const edges = edgesOf(nodes)
  for (const e of edges) outs.get(e.from)!.push(e.to)
  const visit = (id: string) => {
    state.set(id, 1)
    for (const to of outs.get(id)!) {
      const s = state.get(to) ?? 0
      if (s === 1) continue // back edge
      ins.get(to)!.push(id)
      if (s === 0) visit(to)
    }
    state.set(id, 2)
  }
  for (const id of ids) if (!state.get(id)) visit(id)
  const linked = new Set(edges.flatMap((e) => [e.from, e.to]))
  const alone = ids.filter((id) => !linked.has(id))
  const layer = new Map<string, number>()
  alone.forEach((id, i) => layer.set(id, i))
  const depth = (id: string, guard = 0): number => {
    const known = layer.get(id)
    if (known !== undefined) return known
    const d = guard > ids.length ? alone.length : Math.max(alone.length - 1, ...ins.get(id)!.map((x) => depth(x, guard + 1))) + 1
    layer.set(id, d)
    return d
  }
  ids.forEach((id) => depth(id))
  const rows: string[][] = []
  for (const id of ids) (rows[layer.get(id)!] ??= []).push(id)
  const slot = new Map<string, number>()
  for (const row of rows) {
    if (!row) continue
    const want = (id: string) => {
      const from = ins.get(id)!.filter((x) => slot.has(x))
      return from.length ? from.reduce((s, x) => s + slot.get(x)!, 0) / from.length : Number.MAX_SAFE_INTEGER
    }
    const order = [...row].sort((a, b) => want(a) - want(b) || index.get(a)! - index.get(b)!)
    let next = 0
    for (const id of order) {
      const w = want(id)
      const at = w === Number.MAX_SAFE_INTEGER ? next : Math.max(next, w)
      slot.set(id, at)
      next = at + 1
    }
  }
  const pos = new Map<string, Point>()
  for (const id of ids) pos.set(id, { x: PAD + slot.get(id)! * (NODE_W + GAP_X), y: PAD + layer.get(id)! * (NODE_H + GAP_Y) })
  return pos
}

const overlaps = (a: Point, b: Point) => Math.abs(a.x - b.x) < NODE_W + 8 && Math.abs(a.y - b.y) < NODE_H + 8

/**
 * Where each node is drawn: its own `pos` when a person placed it, else the automatic place,
 * moved right past any placed node it would sit on.
 */
export function placeNodes(nodes: FlowStage[]): Map<string, Point> {
  const auto = autoLayout(nodes)
  // placed nodes first, so an automatic one never lands on any of them
  const taken: Point[] = nodes.filter((n) => n.pos).map((n) => n.pos!)
  const out = new Map<string, Point>()
  for (const n of nodes) {
    if (n.pos) {
      out.set(n.id, { x: n.pos.x, y: n.pos.y })
      continue
    }
    const p = { ...auto.get(n.id)! }
    for (let guard = 0; guard < 200 && taken.some((q) => overlaps(p, q)); guard++) p.x += NODE_W + GAP_X
    taken.push(p)
    out.set(n.id, p)
  }
  return out
}

/** The size the drawing needs. */
export function canvasSize(pos: Map<string, Point>): { w: number; h: number } {
  let w = 0
  let h = 0
  for (const p of pos.values()) {
    w = Math.max(w, p.x + NODE_W)
    h = Math.max(h, p.y + NODE_H)
  }
  return { w: w + PAD, h: h + PAD }
}
