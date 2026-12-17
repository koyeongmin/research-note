// Architecture graph: diff against the parent version, block (group) collapsing, a layered
// top-to-bottom layout, and SVG rendering. `buildView` and `layout` are pure (tested in Node).
import { t } from '../src/i18n'
import type { ArchNode, Architecture, Json } from '../src/model'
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
  /** A block's module path ('encoder.block1'). */
  group?: string
  members?: ArchNode[]
  /** An external model (one box, insides not traced): drawn dashed. */
  external?: boolean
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

/** The module paths a node sits inside, outermost first ('encoder', 'encoder.block1'). A node
 * whose label is not a path (an agent's architecture) sits in its group. */
export function chainOf(n: ArchNode): string[] {
  if (n.kind === 'input' || n.kind === 'output') return []
  const base = n.kind === 'op' ? n.scope ?? '' : n.label ?? ''
  const parts = base ? base.split('.') : []
  const upto = n.kind === 'op' ? parts.length : parts.length - 1
  const chain: string[] = []
  for (let i = 1; i <= upto; i++) chain.push(parts.slice(0, i).join('.'))
  const g = n.group
  if (g && g !== 'input' && g !== 'output' && chain[0] !== g && !(n.kind === 'module' && n.label === g)) chain.unshift(g)
  return chain
}

/** Blocks (modules at any depth) with at least two drawn members, outer ones first. */
export function collapsibleGroups(arch: Architecture): string[] {
  const count = new Map<string, number>()
  for (const n of arch.nodes) {
    if (n.notCalled) continue
    for (const p of chainOf(n)) count.set(p, (count.get(p) ?? 0) + 1)
  }
  return [...count].filter(([, c]) => c >= 2).map(([g]) => g)
}

/** The blocks open when a version is first shown: all of them for a small model; for a big one
 * none (only the top blocks show), or each model's top blocks when there are several models. */
export function defaultOpen(arch: Architecture, smallUpTo = 40): Set<string> {
  const groups = collapsibleGroups(arch)
  if (arch.nodes.filter((n) => !n.notCalled).length <= smallUpTo) return new Set(groups)
  const models = new Set((arch.models ?? []).map((m) => m.name))
  return new Set(groups.filter((g) => models.has(g)))
}

/** Whether a node belongs to the part of the model in view (`focus`: a block's path, '' = all). */
export function inFocus(n: ArchNode, focus: string): boolean {
  if (!focus) return true
  if (n.kind === 'input' || n.kind === 'output') return n.model === focus
  return chainOf(n).includes(focus) || (n.kind === 'module' && n.label === focus)
}

/** What the module tree and the models list say about a block. */
export function blockInfo(arch: Architecture, path: string): { type: string; params?: number; trainable?: number; outShape?: Json } {
  const model = (arch.models ?? []).find((m) => m.name === path)
  const mod = (arch.modules ?? []).find((m) => m.path === path)
  if (model) return { type: model.modelClass ?? mod?.type ?? 'Module', params: model.totalParams, trainable: model.trainableParams, outShape: mod?.outShape }
  return { type: mod?.type ?? '', params: mod?.params, trainable: mod?.trainable ?? mod?.params, outShape: mod?.outShape }
}

/** A short "external timm · frozen" line for an external model's box. */
export function externalTag(ext: NonNullable<ArchNode['external']>): string {
  return [t('g.external') + (ext.lib ? ` ${ext.lib}` : ''), ext.frozen ? t('g.frozen') : ''].filter(Boolean).join(' · ')
}

/**
 * The drawn graph. Blocks not in `open` fold into one box (an open block shows its own blocks
 * folded, so a model is explored level by level). With `focus` only that block's insides are
 * drawn, with one input and one output standing for the rest of the model.
 */
export function buildView(arch: Architecture, diff: Diff, open: Set<string>, focus = ''): View {
  const groups = collapsibleGroups(arch)
  const isGroup = new Set(groups)
  const rel = (p: string) => (focus && p.startsWith(focus + '.') ? p.slice(focus.length + 1) : p)
  const nodes: VNode[] = []
  const visibleOf = new Map<string, string>()
  const groupNodes = new Map<string, VNode>()
  const several = (arch.models?.length ?? 0) > 1
  for (const n of arch.nodes) {
    if (n.notCalled || !inFocus(n, focus)) continue
    const st = diff.status.get(n.id) ?? 'same'
    const chain = chainOf(n)
    const from = focus ? chain.indexOf(focus) + 1 : 0
    const fold = chain.slice(from).find((p) => isGroup.has(p) && !open.has(p))
    if (fold) {
      const gid = `group:${fold}`
      visibleOf.set(n.id, gid)
      let g = groupNodes.get(fold)
      if (!g) {
        const [w, h] = SIZE.group
        g = { id: gid, kind: 'group', title: rel(fold), sub: '', status: 'same', group: fold, members: [], w, h }
        groupNodes.set(fold, g)
        nodes.push(g)
      }
      g.members!.push(n)
      continue
    }
    visibleOf.set(n.id, n.id)
    const [w, h] = SIZE[n.kind] ?? SIZE.module
    const shape = fmtShape(n.outShape)
    const frozen = n.kind === 'module' && !n.external && n.params > 0 && blockInfo(arch, n.label).trainable === 0
    const sub =
      n.kind === 'module'
        ? [n.type, n.external ? externalTag(n.external) : '', shape, n.params ? fmtParams(n.params) : '', frozen ? t('g.frozen') : ''].filter(Boolean).join(' · ')
        : n.kind === 'input' || n.kind === 'output'
          ? shape
          : ''
    const whose = several && n.model && n.model !== focus ? n.model : ''
    const inName = n.label.replace(/^input:?/, '')
    const title =
      n.kind === 'op'
        ? n.type
        : n.kind === 'input'
          ? t('g.input', { name: whose ? (inName ? `${whose}.${inName}` : whose) : inName }).trim()
          : n.kind === 'output'
            ? whose ? `${t('g.output')} · ${whose}` : t('g.output')
            : rel(n.label) || n.type
    nodes.push({ id: n.id, kind: n.kind, title, sub, status: st, node: n, group: n.group, external: !!n.external, w, h })
  }
  for (const g of groupNodes.values()) {
    const sts = g.members!.map((m) => diff.status.get(m.id) ?? 'same')
    g.status = sts.every((x) => x === 'added') ? 'added' : sts.some((x) => x !== 'same') ? 'changed' : 'same'
    const info = blockInfo(arch, g.group!)
    const params = info.params ?? g.members!.reduce((a, m) => a + (m.params || 0), 0)
    const shape = fmtShape(info.outShape ?? g.members![g.members!.length - 1].outShape)
    const frozen = !!params && info.trainable === 0
    g.sub = [info.type || 'block', t('g.layers', { count: g.members!.length }), shape, params ? fmtParams(params) : '', frozen ? t('g.frozen') : ''].filter(Boolean).join(' · ')
  }
  // focused on a block: one input and one output stand for the rest of the model
  const edges: [string, string][] = []
  const seen = new Set<string>()
  const add = (va: string, vb: string) => {
    const key = `${va}\u0000${vb}`
    if (va === vb || seen.has(key)) return
    seen.add(key)
    edges.push([va, vb])
  }
  let into: VNode | null = null
  let outOf: VNode | null = null
  const kindOf = new Map(arch.nodes.map((n) => [n.id, n.kind]))
  for (const [a, b] of arch.edges) {
    const va = visibleOf.get(a)
    const vb = visibleOf.get(b)
    if (va && vb) add(va, vb)
    else if (kindOf.get(a) === 'output' || kindOf.get(b) === 'input') continue // a link between two models
    else if (focus && vb && !va && arch.nodes.some((n) => n.id === a && !n.notCalled)) {
      if (!into) {
        const first = arch.nodes.find((n) => n.id === b)
        into = { id: 'focus:in', kind: 'input', title: t('g.input', { name: '' }).trim(), sub: fmtShape(first?.inShape), status: 'same', w: SIZE.input[0], h: SIZE.input[1] }
      }
      add(into.id, vb)
    } else if (focus && va && !vb && arch.nodes.some((n) => n.id === b && !n.notCalled)) {
      if (!outOf) outOf = { id: 'focus:out', kind: 'output', title: t('g.output'), sub: fmtShape(blockInfo(arch, focus).outShape), status: 'same', w: SIZE.output[0], h: SIZE.output[1] }
      add(va, outOf.id)
    }
  }
  if (into) nodes.unshift(into)
  if (outOf) nodes.push(outOf)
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
      class: `n ${kindClass} ${n.external ? 'ext' : ''} ${n.status} ${opts.selected === n.id ? 'sel' : ''}`,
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
