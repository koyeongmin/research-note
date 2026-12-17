// The analysis tab's chart: each version's main metric as a dot (its seeds' spread as a bar), a
// grey line to the version it is compared with, coloured by its verdict. Plus the tab's styles.
import type { AnalysisRow, Judged } from '../src/analysis'
import { fmtNumber } from '../src/format'
import { niceTicks } from './charts'
import { h, s } from './dom'

const SLOT = 64
const H = 210
const PAD = { l: 52, r: 16, t: 12, b: 28 }

export type ChartRow = AnalysisRow & { verdict: Judged; tip: string }

/** Dots for the versions that have the metric; `onPick` gets a version's id. */
export function resultChart(rows: ChartRow[], onPick: (id: string) => void): HTMLElement | null {
  const shown = rows.filter((r) => r.value)
  if (!shown.length) return null
  const lo = Math.min(...shown.map((r) => r.value!.value - (r.value!.std ?? 0)))
  const hi = Math.max(...shown.map((r) => r.value!.value + (r.value!.std ?? 0)))
  const ticks = niceTicks(lo, hi, 4)
  const [y0, y1] = [ticks[0], ticks[ticks.length - 1]]
  const w = PAD.l + PAD.r + rows.length * SLOT
  const x = (i: number) => PAD.l + i * SLOT + SLOT / 2
  const y = (v: number) => PAD.t + (H - PAD.t - PAD.b) * (1 - (v - y0) / (y1 - y0 || 1))
  const at = new Map(rows.map((r, i) => [r.id, i]))
  const svg = s('svg', { class: 'achart', width: w, height: H, viewBox: `0 0 ${w} ${H}`, role: 'img' })
  for (const tv of ticks) {
    svg.append(
      s('line', { x1: PAD.l, x2: w - PAD.r, y1: y(tv), y2: y(tv), class: 'grid' }),
      s('text', { x: PAD.l - 6, y: y(tv) + 3.5, class: 'tick', 'text-anchor': 'end' }, fmtNumber(tv))
    )
  }
  rows.forEach((r, i) => svg.appendChild(s('text', { x: x(i), y: H - 9, class: `tick ${r.value ? '' : 'faint'}`, 'text-anchor': 'middle' }, r.id)))
  // the line to what each version is compared with
  for (const r of shown) {
    if (!r.ref || !r.refValue || !at.has(r.ref)) continue
    svg.appendChild(s('line', { x1: x(at.get(r.ref)!), y1: y(r.refValue.value), x2: x(at.get(r.id)!), y2: y(r.value!.value), class: 'link' }))
  }
  for (const r of shown) {
    const i = at.get(r.id)!
    const v = r.value!
    const g = s('g', { class: `dot ${r.verdict}`, tabindex: '0', role: 'button', 'aria-label': r.tip, onclick: () => onPick(r.id), onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(r.id) } } })
    g.appendChild(s('title', null, r.tip))
    if (v.std) g.appendChild(s('line', { x1: x(i), x2: x(i), y1: y(v.value - v.std), y2: y(v.value + v.std), class: 'err' }))
    g.appendChild(s('circle', { cx: x(i), cy: y(v.value), r: 5.5 }))
    svg.appendChild(g)
  }
  return h('div', { class: 'achartwrap' }, svg)
}

export const analysisCss = `
.ana .ahead { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin: 4px 0 10px; }
.ana .ahead label { display: flex; gap: 6px; align-items: center; }
.ana .ahead select { width: auto; }
.ana .vchips { display: flex; gap: 6px; flex-wrap: wrap; }
.ana .vchip { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; padding: 2px 10px; border-radius: 99px; border: 1px solid var(--border); background: var(--card); color: var(--fg); cursor: pointer; }
.ana .vchip.on { border-color: var(--fg); font-weight: 600; }
.ana .vchip::before, .ana .vbadge::before { content: ''; width: 8px; height: 8px; border-radius: 50%; background: var(--vc, var(--muted-fg)); }
.ana .improved { --vc: var(--add); }
.ana .worse { --vc: var(--del); }
.ana .neutral { --vc: #8a8f98; }
.ana .error { --vc: var(--chg); }
.ana .baseline { --vc: var(--run); }
.ana .running { --vc: var(--s7); }
.ana .none { --vc: color-mix(in srgb, var(--muted-fg) 50%, transparent); }
.ana .achartwrap { overflow-x: auto; border: 1px solid var(--border); border-radius: 8px; background: var(--bg); padding: 4px 0; }
.ana .achart { display: block; }
.ana .achart .grid { stroke: var(--border); stroke-width: 1; }
.ana .achart .tick { font-size: 10.5px; fill: var(--muted-fg); }
.ana .achart .tick.faint { opacity: .45; }
.ana .achart .link { stroke: var(--edge); stroke-width: 1.5; stroke-dasharray: 3 3; }
.ana .achart .dot { cursor: pointer; outline: none; }
.ana .achart .dot circle { fill: var(--vc); stroke: var(--card); stroke-width: 2; }
.ana .achart .dot .err { stroke: var(--vc); stroke-width: 2; }
.ana .achart .dot:hover circle, .ana .achart .dot:focus-visible circle { r: 7.5; }
.ana .alist { display: flex; flex-direction: column; gap: 8px; }
.ana .arow { border: 1px solid var(--border); border-left: 4px solid var(--vc); border-radius: 8px; padding: 8px 12px; background: var(--card); scroll-margin: 80px; }
.ana .arow.flash { box-shadow: 0 0 0 2px var(--vc); }
.ana .arow .top { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.ana .arow .vid { font-family: var(--mono); font-weight: 600; padding: 0 2px; background: none; border: 0; color: var(--primary); cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.ana .arow .what { flex: 1 1 220px; min-width: 0; font-weight: 600; }
.ana .arow .num { font-family: var(--mono); font-size: 12.5px; white-space: nowrap; }
.ana .arow .dlt { font-size: 12px; white-space: nowrap; color: var(--muted-fg); }
.ana .arow .dlt.up { color: var(--add); }
.ana .arow .dlt.down { color: var(--del); }
.ana .arow select { width: auto; font-size: 12.5px; }
.ana .arow textarea { margin-top: 6px; width: 100%; box-sizing: border-box; font-size: 13px; }
.ana .arow .by { font-size: 11px; }
.ana .artform { display: flex; flex-direction: column; gap: 8px; border: 1px dashed var(--border); border-radius: 8px; padding: 10px 12px; margin-bottom: 12px; background: var(--bg); }
.ana .artform label, .ana .artform .arow2 { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.ana .artform label > span:first-child, .ana .artform .arow2 > span:first-child { min-width: 92px; }
.ana .artform select { width: auto; }
.ana .artform input { flex: 1 1 260px; }
.ana .artform .chips { display: flex; gap: 4px; flex-wrap: wrap; }
.ana .artform .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.ana .arts-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(420px, 1fr)); gap: 10px; }
.ana .art { display: flex; flex-direction: column; gap: 8px; border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; background: var(--card); }
.ana .art.stale { border-color: var(--chg); }
.ana .art .aprev { background: #fff; border-radius: 6px; overflow: auto; max-height: 260px; display: flex; justify-content: center; }
.ana .art .aprev img { max-width: 100%; height: auto; display: block; }
.ana .art .atable { color: #222; padding: 6px; }
.ana .art .atable table { border-collapse: collapse; font-size: 12px; }
.ana .art .atable th, .ana .art .atable td { padding: 3px 8px; border-bottom: 1px solid #ddd; text-align: right; white-space: nowrap; }
.ana .art .atable th:first-child, .ana .art .atable td:first-child { text-align: left; }
.ana .art .atable thead th { border-bottom: 1.5px solid #555; }
.ana .art .ameta { display: flex; flex-direction: column; gap: 4px; }
.ana .art .ameta p { margin: 0; }
.ana .art .atop { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.ana .art .afile { word-break: break-all; }
.ana .art .asecs { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.ana .art .asecs select { width: auto; font-size: 12.5px; }
.ana .art .row { display: flex; gap: 8px; flex-wrap: wrap; }
.ana h2.sub { font-size: 15px; margin: 0 0 2px; }
.ana .asum textarea { width: 100%; box-sizing: border-box; min-height: 7em; }
`
