// The data-flow graph of the design stage: nodes are boxes placed by src/flow.ts (or where a person
// dragged them), edges are curves from a node's bottom to the top of the node it feeds.
//
// Press a node to select it; drag it to move it; drag from the dot on its bottom edge onto another
// node to connect them; press an edge to select it and its × to remove it; drag the empty
// background to move the view. While a drag is going
// on the hub must not re-render (it would drop the element under the pointer): `onDrag` says when.

import type { FlowStage } from '../src/hub'
import { edgesOf, NODE_H, NODE_W, type Point } from '../src/flow'
import { h, s, truncate } from './dom'

export type Edge = { from: string; to: string }

export type CanvasProps = {
  nodes: FlowStage[]
  pos: Map<string, Point>
  size: { w: number; h: number }
  selected: string | null
  selectedEdge: Edge | null
  editable: boolean
  /** Drawing scale (1 = actual size). */
  zoom: number
  kindLabel: (kind: string) => string
  kindColor: (kind: string) => string
  statusLabel: (status: string) => string
  labels: { connect: string; removeEdge: string; openCount: (n: number) => string }
  onSelect: (id: string | null) => void
  onSelectEdge: (edge: Edge | null) => void
  onMove: (id: string, p: Point) => void
  onConnect: (from: string, to: string) => void
  onRemoveEdge: (edge: Edge) => void
  /** An extra class for a node (what changed from another graph). */
  mark?: (id: string) => string
  onDrag: (active: boolean) => void
  /** Ctrl/⌘ + wheel: the new scale, and the drawing point under the pointer with where it sits in
   *  the visible area, so the view can keep that point in place. */
  onZoom: (zoom: number, anchor: { x: number; y: number; vx: number; vy: number }) => void
}

export const ZOOM_MIN = 0.25
export const ZOOM_MAX = 2
export const clampZoom = (z: number) => Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)) * 100) / 100

const MOVE_THRESHOLD = 4
/** Room to drag a node past the current edge of the drawing. */
const SLACK = 160
/** Less room sideways: the graph sits in a narrow column. */
const SLACK_X = 40

function curve(a: Point, b: Point): string {
  const x1 = a.x + NODE_W / 2
  const y1 = a.y + NODE_H
  const x2 = b.x + NODE_W / 2
  const y2 = b.y
  const dy = Math.max(24, Math.abs(y2 - y1) / 2)
  return `M${x1},${y1} C${x1},${y1 + dy} ${x2},${y2 - dy} ${x2},${y2}`
}

/** Keeps the pointer's moves coming to `el` while it is held (not possible for every pointer). */
function capture(el: Element, pointerId: number): void {
  try {
    el.setPointerCapture(pointerId)
  } catch {
    // the moves still arrive while the pointer stays over the element
  }
}

const sameEdge = (a: Edge | null, b: Edge) => !!a && a.from === b.from && a.to === b.to

export function flowCanvas(p: CanvasProps): HTMLElement {
  const pos = new Map([...p.pos].map(([id, q]) => [id, { ...q }]))
  const edges = edgesOf(p.nodes)
  const w = p.size.w + SLACK_X
  const hgt = p.size.h + SLACK / 2
  const paths = new Map<string, SVGElement[]>()
  const key = (e: Edge) => `${e.from}\u0000${e.to}`
  const svg = s('svg', { class: 'fedges', width: w, height: hgt, viewBox: `0 0 ${w} ${hgt}` })
  svg.appendChild(
    s('defs', null, s('marker', { id: 'farrowhead', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, s('path', { d: 'M0,0 L10,5 L0,10 z', class: 'fhead' })))
  )
  for (const e of edges) {
    const d = curve(pos.get(e.from)!, pos.get(e.to)!)
    const on = sameEdge(p.selectedEdge, e)
    const hit = s('path', { d, class: 'fhit', onclick: (ev: Event) => { ev.stopPropagation(); p.onSelectEdge(on ? null : e) } })
    const line = s('path', { d, class: `fline ${on ? 'on' : ''}`, 'marker-end': 'url(#farrowhead)' })
    svg.append(line, hit)
    paths.set(key(e), [line, hit])
  }
  const temp = s('path', { class: 'fline temp', d: '' })
  svg.appendChild(temp)

  const z = p.zoom
  const layer = h('div', { class: 'fnodes', style: `width:${w}px;height:${hgt}px;transform:scale(${z})` }, svg)
  // the scroll area follows the scaled size
  const sizer = h('div', { class: 'fsizer', style: `width:${Math.ceil(w * z)}px;height:${Math.ceil(hgt * z)}px` }, layer)
  const boxes = new Map<string, HTMLElement>()

  const redrawEdges = (id: string) => {
    for (const e of edges) {
      if (e.from !== id && e.to !== id) continue
      const d = curve(pos.get(e.from)!, pos.get(e.to)!)
      for (const el of paths.get(key(e)) ?? []) el.setAttribute('d', d)
    }
  }

  // the × of the selected edge, at its middle
  const se = p.selectedEdge && edges.find((e) => sameEdge(p.selectedEdge, e))
  if (se && p.editable) {
    const a = pos.get(se.from)!
    const b = pos.get(se.to)!
    const mx = (a.x + b.x + NODE_W) / 2
    const my = (a.y + NODE_H + b.y) / 2
    layer.appendChild(h('button', { type: 'button', class: 'fedgex', style: `left:${mx - 11}px;top:${my - 11}px`, title: p.labels.removeEdge, 'aria-label': p.labels.removeEdge, onclick: () => p.onRemoveEdge(se) }, '×'))
  }

  // pointer position in drawing coordinates (the layer is scaled)
  const local = (ev: { clientX: number; clientY: number }): Point => {
    const r = layer.getBoundingClientRect()
    return { x: (ev.clientX - r.left) / z, y: (ev.clientY - r.top) / z }
  }

  for (const n of p.nodes) {
    const at = pos.get(n.id)!
    const handle = p.editable ? h('span', { class: 'fport', title: p.labels.connect, 'aria-label': p.labels.connect }) : null
    const box = h(
      'div',
      {
        class: `fnode2 ${n.status} ${p.selected === n.id ? 'on' : ''} ${p.mark?.(n.id) ?? ''}`,
        style: `left:${at.x}px;top:${at.y}px;width:${NODE_W}px;height:${NODE_H}px;--kind:${p.kindColor(n.kind)}`,
        dataset: { node: n.id },
        role: 'button',
        tabindex: '0',
        'aria-pressed': p.selected === n.id ? 'true' : 'false',
        onkeydown: (ev: KeyboardEvent) => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault()
            p.onSelect(n.id)
          }
        }
      },
      h('span', { class: 'fkind' }, p.kindLabel(n.kind)),
      h('span', { class: 'ftitle2' }, truncate(n.title, 34)),
      h(
        'span',
        { class: 'fmeta' },
        h('span', { class: `fdot ${n.status}` }),
        p.statusLabel(n.status),
        n.open.length ? h('span', { class: 'fopen' }, p.labels.openCount(n.open.length)) : null
      ),
      handle
    )
    boxes.set(n.id, box)
    layer.appendChild(box)

    // press: select; drag: move (only once the pointer really moved)
    box.addEventListener('pointerdown', (ev: PointerEvent) => {
      if (ev.button !== 0 || (ev.target as HTMLElement).classList.contains('fport')) return
      const start = local(ev)
      const origin = { ...pos.get(n.id)! }
      let moved = false
      capture(box, ev.pointerId)
      const move = (e: PointerEvent) => {
        const q = local(e)
        if (!moved && Math.hypot(q.x - start.x, q.y - start.y) < MOVE_THRESHOLD) return
        if (!p.editable) return
        if (!moved) {
          moved = true
          p.onDrag(true)
          box.classList.add('dragging')
        }
        const next = { x: Math.max(0, Math.round(origin.x + q.x - start.x)), y: Math.max(0, Math.round(origin.y + q.y - start.y)) }
        pos.set(n.id, next)
        box.style.left = `${next.x}px`
        box.style.top = `${next.y}px`
        redrawEdges(n.id)
      }
      const up = () => {
        box.removeEventListener('pointermove', move)
        box.removeEventListener('pointerup', up)
        box.removeEventListener('pointercancel', up)
        if (moved) {
          box.classList.remove('dragging')
          p.onDrag(false)
          p.onMove(n.id, pos.get(n.id)!)
        } else p.onSelect(n.id)
      }
      box.addEventListener('pointermove', move)
      box.addEventListener('pointerup', up)
      box.addEventListener('pointercancel', up)
    })

    // drag from the dot: a line follows the pointer; let go over a node to connect
    handle?.addEventListener('pointerdown', (ev: PointerEvent) => {
      if (ev.button !== 0) return
      ev.stopPropagation()
      capture(handle, ev.pointerId)
      p.onDrag(true)
      layer.classList.add('connecting')
      const from = pos.get(n.id)!
      const move = (e: PointerEvent) => {
        const q = local(e)
        temp.setAttribute('d', curve(from, { x: q.x - NODE_W / 2, y: q.y }))
        for (const [id, b] of boxes) b.classList.toggle('target', id !== n.id && b === (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest('[data-node]'))
      }
      const up = (e: PointerEvent) => {
        handle.removeEventListener('pointermove', move)
        handle.removeEventListener('pointerup', up)
        handle.removeEventListener('pointercancel', up)
        temp.setAttribute('d', '')
        layer.classList.remove('connecting')
        for (const b of boxes.values()) b.classList.remove('target')
        p.onDrag(false)
        const target = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-node]')
        const to = target?.dataset.node
        if (e.type === 'pointerup' && to && to !== n.id) p.onConnect(n.id, to)
      }
      handle.addEventListener('pointermove', move)
      handle.addEventListener('pointerup', up)
      handle.addEventListener('pointercancel', up)
    })
  }

  const empty = (t: EventTarget | null) => t === view || t === sizer || t === layer || t === svg
  // a drag that moved the view is not also a press that clears the selection
  let panned = false
  const view: HTMLElement = h(
    'div',
    {
      class: 'fcanvas',
      dataset: { scroll: 'flow' },
      onclick: (ev: Event) => {
        if (panned) {
          panned = false
          return
        }
        // a press on empty space clears the selection
        if (empty(ev.target)) {
          if (p.selectedEdge) p.onSelectEdge(null)
          else if (p.selected) p.onSelect(null)
        }
      },
      onwheel: (ev: WheelEvent) => {
        if (!ev.ctrlKey && !ev.metaKey) return
        ev.preventDefault()
        const at = local(ev)
        const r = view.getBoundingClientRect()
        p.onZoom(clampZoom(z * (ev.deltaY < 0 ? 1.1 : 1 / 1.1)), { x: at.x, y: at.y, vx: ev.clientX - r.left, vy: ev.clientY - r.top })
      }
    },
    sizer
  )

  // drag the empty background (or anything with the middle button) to move the view
  view.addEventListener('pointerdown', (ev: PointerEvent) => {
    panned = false
    if (!(ev.button === 1 || (ev.button === 0 && empty(ev.target)))) return
    // the scroll bars stay scroll bars
    const r = view.getBoundingClientRect()
    if (ev.clientX - r.left >= view.clientWidth || ev.clientY - r.top >= view.clientHeight) return
    ev.preventDefault()
    const start = { x: ev.clientX, y: ev.clientY, left: view.scrollLeft, top: view.scrollTop }
    let moved = false
    capture(view, ev.pointerId)
    const move = (e: PointerEvent) => {
      const dx = e.clientX - start.x
      const dy = e.clientY - start.y
      if (!moved && Math.hypot(dx, dy) < MOVE_THRESHOLD) return
      if (!moved) {
        moved = true
        p.onDrag(true)
        view.classList.add('panning')
      }
      view.scrollLeft = start.left - dx
      view.scrollTop = start.top - dy
    }
    const up = () => {
      view.removeEventListener('pointermove', move)
      view.removeEventListener('pointerup', up)
      view.removeEventListener('pointercancel', up)
      if (moved) {
        panned = true
        view.classList.remove('panning')
        p.onDrag(false)
      }
    }
    view.addEventListener('pointermove', move)
    view.addEventListener('pointerup', up)
    view.addEventListener('pointercancel', up)
  })
  return view
}
