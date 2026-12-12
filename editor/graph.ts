// Architecture graph: diff against the parent version, block (group) collapsing, a layered
// top-to-bottom layout, and SVG rendering. `buildView` and `layout` are pure (tested in Node).
import { t } from '../src/i18n'
import type { ArchNode, Architecture } from '../src/model'
import { fmtParams, fmtShape } from '../src/format'
import { s, truncate } from './dom'

export type DiffStatus = 'added' | 'changed' | 'same'

export type Diff = { status: Map<string, DiffStatus>; removed: ArchNode[]; previous: Map<string, ArchNode> }

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/**
 * Identity of a node across versions. Modules: their path. Ops: fx names them by global order
 * (`relu`, `relu_1`...), which shifts when anything earlier changes, so they match by
 * scope + op + occurrence within that scope instead.
 */
export function nodeKeys(arch: Architecture): Map<string, string> {
  const keys = new Map<string, string>()
  const seen = new Map<string, number>()
  for (const n of arch.nodes) {
    if (n.kind !== 'op') {
      keys.set(n.id, n.id)
      continue
    }
    const base = `${n.scope ?? n.group ?? ''}/${n.type}`
    const k = (seen.get(base) ?? 0) + 1
    seen.set(base, k)
    keys.set(n.id, `${base}#${k}`)
  }
  return keys
}

export function diffArchitectures(cur: Architecture, prev: Architecture | null): Diff {
  const status = new Map<string, DiffStatus>()
  const previous = new Map<string, ArchNode>()
  const curKeys = nodeKeys(cur)
  const prevKeys = prev ? nodeKeys(prev) : new Map<string, string>()
  const prevByKey = new Map((prev?.nodes ?? []).map((n) => [prevKeys.get(n.id)!, n]))
  for (const n of cur.nodes) {
    const p = prevByKey.get(curKeys.get(n.id)!)
    if (!prev || n.kind === 'input' || n.kind === 'output') status.set(n.id, 'same')
    else if (!p) status.set(n.id, 'added')
    else {
      previous.set(n.id, p)
      const changed = p.type !== n.type || p.detail !== n.detail || p.params !== n.params || !sameJson(p.outShape, n.outShape)
      status.set(n.id, changed ? 'changed' : 'same')
    }
  }
  const present = new Set(curKeys.values())
  const removed = prev ? prev.nodes.filter((n) => !present.has(prevKeys.get(n.id)!) && n.kind !== 'input' && n.kind !== 'output') : []
  return { status, removed, previous }
}

export type VNode = {
  id: string
  kind: 'input' | 'output' | 'module' | 'op' | 'group'
  title: string
  sub: string
  status: DiffStatus
  node?: ArchNode
  group?: string
  members?: ArchNode[]
  w: number
  h: number
}

export type View = { nodes: VNode[]; edges: [string, string][]; groups: string[] }

const SIZE: Record<VNode['kind'], [number, number]> = {
  module: [220, 46],
  group: [240, 50],
  op: [130, 28],
  input: [170, 30],
  output: [170, 30]
}

/** Groups (top-level modules) with at least two drawn members can collapse into one box. */
export function collapsibleGroups(arch: Architecture): string[] {
  const count = new Map<string, number>()
  for (const n of arch.nodes) {
    if (n.notCalled || !n.group || n.kind === 'input' || n.kind === 'output') continue
    count.set(n.group, (count.get(n.group) ?? 0) + 1)
  }
  return [...count].filter(([, c]) => c >= 2).map(([g]) => g)
}

export function buildView(arch: Architecture, diff: Diff, collapsed: Set<string>): View {
  const groups = collapsibleGroups(arch)
  const modulesByPath = new Map((arch.modules ?? []).map((m) => [m.path, m]))
  const nodes: VNode[] = []
  const visibleOf = new Map<string, string>()
  const groupNodes = new Map<string, VNode>()
  for (const n of arch.nodes) {
    if (n.notCalled) continue
    const st = diff.status.get(n.id) ?? 'same'
    if (n.group && collapsed.has(n.group) && groups.includes(n.group)) {
      const gid = `group:${n.group}`
      visibleOf.set(n.id, gid)
      let g = groupNodes.get(n.group)
      if (!g) {
        const [w, h] = SIZE.group
        g = { id: gid, kind: 'group', title: n.group, sub: '', status: 'same', group: n.group, members: [], w, h }
        groupNodes.set(n.group, g)
        nodes.push(g)
      }
      g.members!.push(n)
      continue
    }
    visibleOf.set(n.id, n.id)
    const [w, h] = SIZE[n.kind] ?? SIZE.module
    const shape = fmtShape(n.outShape)
    const sub =
      n.kind === 'module'
        ? [n.type, shape, n.params ? fmtParams(n.params) : ''].filter(Boolean).join(' · ')
        : n.kind === 'input' || n.kind === 'output'
          ? shape
          : ''
    const title = n.kind === 'op' ? n.type : n.kind === 'input' ? t('g.input', { name: n.label.replace(/^input:?/, '') }).trim() : n.kind === 'output' ? t('g.output') : n.label
    nodes.push({ id: n.id, kind: n.kind, title, sub, status: st, node: n, group: n.group, w, h })
  }
  for (const g of groupNodes.values()) {
    const sts = g.members!.map((m) => diff.status.get(m.id) ?? 'same')
    g.status = sts.every((x) => x === 'added') ? 'added' : sts.some((x) => x !== 'same') ? 'changed' : 'same'
    const mod = modulesByPath.get(g.group!)
    const params = mod?.params ?? g.members!.reduce((a, m) => a + (m.params || 0), 0)
    const shape = fmtShape(mod?.outShape ?? g.members![g.members!.length - 1].outShape)
    g.sub = [mod?.type ?? 'block', t('g.layers', { count: g.members!.length }), shape, params ? fmtParams(params) : ''].filter(Boolean).join(' · ')
  }
  const edges: [string, string][] = []
  const seen = new Set<string>()
  for (const [a, b] of arch.edges) {
    const va = visibleOf.get(a)
    const vb = visibleOf.get(b)
    if (!va || !vb || va === vb) continue
    const key = `${va}\u0000${vb}`
    if (seen.has(key)) continue
    seen.add(key)
    edges.push([va, vb])
  }
  return { nodes, edges, groups }
}

export type Placed = VNode & { x: number; y: number; layer: number }
export type Layout = { nodes: Placed[]; edges: { from: Placed; to: Placed; d: string }[]; width: number; height: number }

const GAP_X = 28
const GAP_Y = 30
const MARGIN = 24

/** Longest-path layering in node order (fx order is topological), pred-average placement. */
export function layout(view: View): Layout {
  const index = new Map(view.nodes.map((n, i) => [n.id, i]))
  const preds = new Map<string, string[]>(view.nodes.map((n) => [n.id, []]))
  for (const [a, b] of view.edges) {
    if ((index.get(a) ?? 0) < (index.get(b) ?? 0)) preds.get(b)!.push(a)
  }
  const layerOf = new Map<string, number>()
  for (const n of view.nodes) {
    const ps = preds.get(n.id)!
    layerOf.set(n.id, ps.length ? Math.max(...ps.map((p) => layerOf.get(p) ?? 0)) + 1 : 0)
  }
  const layers: VNode[][] = []
  for (const n of view.nodes) (layers[layerOf.get(n.id)!] ??= []).push(n)

  const x = new Map<string, number>()
  for (const layer of layers) {
    if (!layer) continue
    const desired = layer.map((n) => {
      const ps = preds.get(n.id)!.filter((p) => x.has(p))
      return { n, want: ps.length ? ps.reduce((a, p) => a + x.get(p)!, 0) / ps.length : 0 }
    })
    desired.sort((a, b) => a.want - b.want)
    const placed: number[] = []
    desired.forEach((d, i) => {
      const prev = i > 0 ? placed[i - 1] + desired[i - 1].n.w / 2 + GAP_X + d.n.w / 2 : -Infinity
      placed.push(Math.max(d.want, prev))
    })
    const shift = desired.reduce((a, d, i) => a + d.want - placed[i], 0) / desired.length
    desired.forEach((d, i) => x.set(d.n.id, placed[i] + shift))
  }

  const minX = Math.min(...view.nodes.map((n) => x.get(n.id)! - n.w / 2))
  const maxX = Math.max(...view.nodes.map((n) => x.get(n.id)! + n.w / 2))
  const out = new Map<string, Placed>()
  let y = MARGIN
  layers.forEach((layer, li) => {
    if (!layer) return
    const lh = Math.max(...layer.map((n) => n.h))
    for (const n of layer) out.set(n.id, { ...n, x: x.get(n.id)! - minX + MARGIN, y: y + lh / 2, layer: li })
    y += lh + GAP_Y
  })
  const placedNodes = view.nodes.map((n) => out.get(n.id)!)
  const width = maxX - minX + MARGIN * 2
  let skip = 0
  const edges = view.edges.map(([a, b]) => {
    const from = out.get(a)!
    const to = out.get(b)!
    const sx = from.x
    const sy = from.y + from.h / 2
    const dx = to.x
    const dy = to.y - to.h / 2
    let d: string
    const between = placedNodes.filter(
      (n) =>
        n.layer > Math.min(from.layer, to.layer) &&
        n.layer < Math.max(from.layer, to.layer) &&
        n.x + n.w / 2 > Math.min(sx, dx) - 4 &&
        n.x - n.w / 2 < Math.max(sx, dx) + 4
    )
    if (to.layer <= from.layer) {
      // a back edge (a module reused later): loop around the right
      const rx = Math.max(from.x + from.w / 2, to.x + to.w / 2) + 20 + (skip++ % 4) * 8
      d = `M${from.x + from.w / 2},${from.y} C${rx},${from.y} ${rx},${to.y} ${to.x + to.w / 2},${to.y}`
    } else if (between.length) {
      const rx = Math.max(...between.map((n) => n.x + n.w / 2), sx, dx) + 18 + (skip++ % 4) * 8
      d = `M${sx},${sy} C${sx},${sy + 18} ${rx},${sy + 4} ${rx},${sy + 26} L${rx},${dy - 26} C${rx},${dy - 4} ${dx},${dy - 18} ${dx},${dy}`
    } else {
      const my = (sy + dy) / 2
      d = `M${sx},${sy} C${sx},${my} ${dx},${my} ${dx},${dy}`
    }
    return { from, to, d }
  })
  const extra = edges.some((e) => e.d.includes('L')) || edges.some((e) => e.to.layer <= e.from.layer) ? 60 : 0
  return { nodes: placedNodes, edges, width: Math.max(width + extra, 240), height: y - GAP_Y + MARGIN }
}

export function renderGraph(
  lay: Layout,
  opts: { selected: string | null; onSelect: (n: Placed) => void }
): SVGElement {
  const svg = s('svg', {
    width: lay.width,
    height: lay.height,
    viewBox: `0 0 ${lay.width} ${lay.height}`,
    role: 'img',
    'aria-label': t('g.aria')
  })
  svg.appendChild(
    s(
      'defs',
      null,
      s(
        'marker',
        { id: 'arr', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' },
        s('path', { d: 'M0,1 L9,5 L0,9 z', class: 'arrow' })
      )
    )
  )
  const eg = s('g')
  for (const e of lay.edges) {
    eg.appendChild(s('path', { d: e.d, class: `e ${e.to.status === 'added' ? 'added' : ''}`, 'marker-end': 'url(#arr)' }))
  }
  svg.appendChild(eg)
  for (const n of lay.nodes) {
    const kindClass = n.kind === 'input' || n.kind === 'output' ? 'io' : n.kind
    const g = s('g', {
      class: `n ${kindClass} ${n.status} ${opts.selected === n.id ? 'sel' : ''}`,
      transform: `translate(${n.x - n.w / 2},${n.y - n.h / 2})`,
      tabindex: 0,
      role: 'button',
      'aria-label': `${n.title} ${n.sub}`,
      onclick: () => opts.onSelect(n),
      onkeydown: (ev: KeyboardEvent) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault()
          opts.onSelect(n)
        }
      }
    })
    const r = n.kind === 'op' || n.kind === 'input' || n.kind === 'output' ? n.h / 2 : 8
    g.appendChild(s('rect', { width: n.w, height: n.h, rx: r }))
    const maxChars = Math.floor((n.w - 20) / 7)
    if (n.kind === 'module' || n.kind === 'group') {
      const prefix = n.kind === 'group' ? '▸ ' : ''
      const mark = n.status === 'added' ? ' +' : n.status === 'changed' ? ' ~' : ''
      g.appendChild(s('text', { x: 10, y: 19, 'font-weight': 600, class: 'mono' }, truncate(prefix + n.title + mark, maxChars)))
      g.appendChild(s('text', { x: 10, y: 36, class: 'l2' }, truncate(n.sub, maxChars + 4)))
    } else {
      const label = n.sub ? `${n.title} ${n.sub}` : n.title
      g.appendChild(s('text', { x: n.w / 2, y: n.h / 2 + 4, 'text-anchor': 'middle', class: n.kind === 'op' ? 'mono' : '' }, truncate(label, maxChars + 2)))
    }
    g.appendChild(s('title', null, `${n.title}\n${n.sub}`))
    svg.appendChild(g)
  }
  return svg
}
