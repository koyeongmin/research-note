// Line charts of run metrics: one chart per metric (never two y-scales), one line per run in
// fixed categorical slot order, the parent version's newest run as a dashed grey reference.
// Hover: a crosshair snaps to the nearest x and the tooltip lists every series there.
import { t } from '../src/i18n'
import type { MetricPoint } from '../src/model'
import { fmtNumber } from '../src/format'
import { h, s } from './dom'

export type Series = { name: string; colorVar: string; dashed?: boolean; points: [number, number][] }

// close to the drawn size (cards are ~340-480px wide), so text stays readable when scaled
const W = 380
const H = 200
const PAD = { l: 44, r: 10, t: 10, b: 26 }

/** x per point: `step` when every point has one, else `epoch`, else the point's position. */
export function xKey(points: MetricPoint[]): 'step' | 'epoch' | null {
  if (points.length && points.every((p) => typeof p.step === 'number')) return 'step'
  if (points.length && points.every((p) => typeof p.epoch === 'number')) return 'epoch'
  return null
}

export function seriesOf(points: MetricPoint[], metric: string): [number, number][] {
  const key = xKey(points)
  const out: [number, number][] = []
  points.forEach((p, i) => {
    const y = p[metric]
    if (typeof y !== 'number' || !Number.isFinite(y)) return
    out.push([key ? (p[key] as number) : i + 1, y])
  })
  return out
}

export function niceTicks(min: number, max: number, count = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return []
  if (min === max) {
    const d = Math.abs(min) || 1
    min -= d * 0.5
    max += d * 0.5
  }
  const raw = (max - min) / count
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((st) => st >= raw) ?? 10 * mag
  const ticks: number[] = []
  // floor..ceil, so the first and last tick bound the data (they become the y domain)
  for (let v = Math.floor(min / step) * step; v < max + step * (1 - 1e-9); v += step) ticks.push(Number(v.toPrecision(12)))
  if (ticks[ticks.length - 1] < max) ticks.push(Number((ticks[ticks.length - 1] + step).toPrecision(12)))
  return ticks
}

export function lineChart(metric: string, series: Series[], xLabel: string): HTMLElement {
  const all = series.flatMap((se) => se.points)
  const wrap = h('div', { class: 'card chart' }, h('h3', null, metric))
  if (!all.length) {
    wrap.appendChild(h('div', { class: 'muted' }, t('c.noValues')))
    return wrap
  }
  let [x0, x1] = [Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0]))]
  if (x0 === x1) [x0, x1] = [x0 - 1, x1 + 1]
  const yt = niceTicks(Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[1])), 4)
  const [y0, y1] = [yt[0], yt[yt.length - 1]]
  const sx = (v: number) => PAD.l + ((v - x0) / (x1 - x0)) * (W - PAD.l - PAD.r)
  const sy = (v: number) => H - PAD.b - ((v - y0) / (y1 - y0 || 1)) * (H - PAD.t - PAD.b)

  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': t('c.aria', { metric }) })
  const grid = s('g', { class: 'grid' })
  const axis = s('g', { class: 'axis' })
  for (const t of yt) {
    grid.appendChild(s('line', { x1: PAD.l, x2: W - PAD.r, y1: sy(t), y2: sy(t) }))
    axis.appendChild(s('text', { x: PAD.l - 6, y: sy(t) + 3, 'text-anchor': 'end' }, fmtNumber(t)))
  }
  for (const t of niceTicks(x0, x1, 5).filter((t) => t >= x0 && t <= x1)) {
    axis.appendChild(s('text', { x: sx(t), y: H - 8, 'text-anchor': 'middle' }, fmtNumber(t)))
  }
  axis.appendChild(s('text', { x: W - PAD.r, y: H - 8, 'text-anchor': 'end' }, xLabel))
  svg.append(grid, axis)

  const lines = s('g', { class: 'series' })
  // reference first so the current runs draw on top
  for (const se of [...series].sort((a, b) => Number(!!b.dashed) - Number(!!a.dashed))) {
    if (!se.points.length) continue
    const d = se.points.map((p, i) => `${i ? 'L' : 'M'}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join('')
    lines.appendChild(
      s('path', { d, style: `stroke: var(${se.colorVar})`, 'stroke-dasharray': se.dashed ? '5 4' : null })
    )
    if (se.points.length === 1) {
      const [px, py] = se.points[0]
      lines.appendChild(s('circle', { cx: sx(px), cy: sy(py), r: 4, class: 'dot', style: `fill: var(${se.colorVar})` }))
    }
  }
  svg.appendChild(lines)

  const hair = s('line', { class: 'hair', y1: PAD.t, y2: H - PAD.b, visibility: 'hidden' })
  const dots = s('g')
  svg.append(hair, dots)
  const tip = h('div', { class: 'tip', hidden: true })
  const xs = [...new Set(all.map((p) => p[0]))].sort((a, b) => a - b)

  const hide = () => {
    hair.setAttribute('visibility', 'hidden')
    dots.replaceChildren()
    tip.hidden = true
  }
  svg.addEventListener('pointerleave', hide)
  svg.addEventListener('pointermove', (ev: PointerEvent) => {
    const box = svg.getBoundingClientRect()
    const px = ((ev.clientX - box.left) / box.width) * W
    const xv = x0 + ((px - PAD.l) / (W - PAD.l - PAD.r)) * (x1 - x0)
    let near = xs[0]
    for (const x of xs) if (Math.abs(x - xv) < Math.abs(near - xv)) near = x
    hair.setAttribute('x1', String(sx(near)))
    hair.setAttribute('x2', String(sx(near)))
    hair.setAttribute('visibility', 'visible')
    dots.replaceChildren()
    const rows: HTMLElement[] = []
    for (const se of series) {
      if (!se.points.length) continue
      let best = se.points[0]
      for (const p of se.points) if (Math.abs(p[0] - near) < Math.abs(best[0] - near)) best = p
      if (Math.abs(best[0] - near) > (x1 - x0) / 20 && best[0] !== near) continue
      dots.appendChild(s('circle', { cx: sx(best[0]), cy: sy(best[1]), r: 4, class: 'dot', style: `fill: var(${se.colorVar})` }))
      rows.push(
        h(
          'div',
          { class: 'r' },
          h('span', { class: `key ${se.dashed ? 'dash' : ''}`, style: `border-color: var(${se.colorVar})` }),
          h('b', null, fmtNumber(best[1])),
          h('span', null, se.name)
        )
      )
    }
    tip.replaceChildren(h('div', { class: 'x' }, `${xLabel} ${fmtNumber(near)}`), ...rows)
    tip.hidden = false
    const wrapBox = wrap.getBoundingClientRect()
    const left = ev.clientX - wrapBox.left + 12
    tip.style.left = `${Math.min(left, wrapBox.width - tip.offsetWidth - 4)}px`
    tip.style.top = `${ev.clientY - wrapBox.top + 12}px`
  })

  wrap.append(svg, tip)
  if (series.length >= 2) {
    wrap.appendChild(
      h(
        'div',
        { class: 'lg' },
        series.map((se) =>
          h(
            'span',
            null,
            h('span', { class: `key ${se.dashed ? 'dash' : ''}`, style: `border-color: var(${se.colorVar})` }),
            se.name
          )
        )
      )
    )
  }
  // table view: every value is reachable without hovering
  const rows = xs.slice(-200)
  wrap.appendChild(
    h(
      'details',
      null,
      h('summary', null, t('c.table')),
      h(
        'div',
        { class: 'tablewrap', style: 'max-height: 240px' },
        h(
          'table',
          { class: 't' },
          h('thead', null, h('tr', null, h('th', null, xLabel), series.map((se) => h('th', null, se.name)))),
          h(
            'tbody',
            null,
            rows.map((x) =>
              h(
                'tr',
                null,
                h('td', null, fmtNumber(x)),
                series.map((se) => {
                  const p = se.points.find((q) => q[0] === x)
                  return h('td', null, p ? fmtNumber(p[1]) : '')
                })
              )
            )
          )
        )
      )
    )
  )
  return wrap
}
