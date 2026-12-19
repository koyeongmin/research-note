// A version's Evaluation tab: the trained models' evaluations (rnote.evaluate / rnote.py eval).
// The metrics the researcher chose (from the design), a table across versions and runs with the
// mean and standard deviation of several runs and the best value marked (quantitative), and the
// result pictures of the same samples side by side (qualitative).
import { evalColumns, evalHigher, evalNames, evalPictures, evalTable, evalTableTsv, EVAL_METRIC_RE, pictureOf, type EvalMetric, type EvalRow } from '../src/evals'
import { fmtDate, fmtNumber } from '../src/format'
import { t } from '../src/i18n'
import type { EvalRecord, MediaEntry, VersionRecord } from '../src/model'
import { h, type Child } from './dom'

export type EvalCtx = {
  version: VersionRecord
  versions: VersionRecord[]
  evals: EvalRecord[]
  chosen: EvalMetric[]
  editable: boolean
  setChosen: (m: EvalMetric[]) => void
  rerender: () => void
  /** Opens a picture in an Orca tab; resolves to an error message or null. */
  openMedia?: (path: string) => Promise<string | null>
  copy: (text: string) => Promise<boolean>
  /** Puts a message for the AI into the conversation box. */
  ask: (text: string) => void
  /** The text a run is named by (its id's end). */
  runLabel: (run: string) => string
}

/** What the tab remembers between renders. */
const es = {
  name: '',
  all: true,
  adding: '',
  sample: new Map<string, string>(),
  copied: 0
}

const DATA_IMAGE = /^data:image\/(jpeg|png|gif|webp);base64,[A-Za-z0-9+/=]+$/
const PICTURE_VERSIONS = 6
const SAMPLE_CHIPS = 40

function btn(label: string, onclick: () => void, cls = 'btn small', attrs: Record<string, string | boolean> = {}): HTMLButtonElement {
  return h('button', { class: cls, type: 'button', onclick, ...attrs }, label)
}

export function evalTab(ctx: EvalCtx): Child[] {
  const v = ctx.version
  const names = evalNames(ctx.evals)
  const mine = ctx.evals.filter((e) => e.version === v.id)
  const askBtn = ctx.editable ? btn(t('h.eval.ask'), () => ctx.ask(t('h.eval.askMsg', { id: v.id })), mine.length ? 'btn small' : 'btn small primary') : null
  const out: Child[] = [metricsBar(ctx)]
  if (!names.length) {
    out.push(
      h('div', { class: 'empty evalempty' }, h('p', null, t('h.eval.none')), h('pre', { class: 'mono small' }, t('h.eval.howCode')), h('p', { class: 'muted small' }, t('h.eval.howCli')), askBtn)
    )
    return out
  }
  if (!es.name || !names.includes(es.name)) es.name = (mine.length ? evalNames(mine)[0] : '') || names[0]
  const lineage = new Set<string>()
  for (let cur: VersionRecord | undefined = v; cur && !lineage.has(cur.id); cur = ctx.versions.find((x) => x.id === cur!.parent)) lineage.add(cur.id)
  const table = evalTable(ctx.versions, ctx.evals, es.name, ctx.chosen, es.all ? undefined : lineage)
  const label = (r: EvalRow) => (r.n ? `${r.version} ${t('h.eval.mean', { n: r.n })}` : r.run ? `${r.version} · ${ctx.runLabel(r.run)}` : r.version)
  out.push(
    h(
      'div',
      { class: 'evalbar' },
      names.length > 1
        ? h('label', null, t('h.eval.on'), h('select', { onchange: (ev: Event) => { es.name = (ev.target as HTMLSelectElement).value; ctx.rerender() } }, names.map((n) => h('option', { value: n, selected: n === es.name }, n))))
        : h('span', { class: 'muted small' }, t('h.eval.onOne', { name: es.name })),
      h(
        'span',
        { class: 'seg' },
        btn(t('h.eval.all'), () => { es.all = true; ctx.rerender() }, `seg ${es.all ? 'on' : ''}`),
        btn(t('h.eval.lineage'), () => { es.all = false; ctx.rerender() }, `seg ${!es.all ? 'on' : ''}`)
      ),
      h('span', { class: 'grow' }),
      btn(es.copied && Date.now() - es.copied < 3000 ? t('h.eval.copied') : t('h.eval.copy'), () => void ctx.copy(evalTableTsv(table, label)).then((ok) => { es.copied = ok ? Date.now() : 0; ctx.rerender() }), 'btn small ghost', { title: t('h.eval.copyTip') }),
      askBtn
    )
  )
  if (!mine.some((e) => e.name === es.name)) out.push(h('p', { class: 'note' }, t('h.eval.notThis', { id: v.id })))
  out.push(h('h3', { class: 'subhead' }, t('h.eval.quant')), tableView(table, v.id, label))
  out.push(...pictures(ctx, lineage))
  if (mine.length) out.push(h('h3', { class: 'subhead' }, t('h.eval.records', { id: v.id })), h('ul', { class: 'evallist' }, [...mine].reverse().map((e) => recordRow(e, ctx))))
  return out
}

/** The chosen metrics: chips (direction, remove) and a box to add one (keys already recorded offered). */
function metricsBar(ctx: EvalCtx): HTMLElement {
  const known = evalColumns(ctx.evals, []).map((c) => c.key.slice(c.key.lastIndexOf('/') + 1))
  const offer = [...new Set(known)].filter((k) => !ctx.chosen.some((m) => m.key === k)).slice(0, 200)
  const add = () => {
    const key = es.adding.trim()
    if (!EVAL_METRIC_RE.test(key) || ctx.chosen.some((m) => m.key === key)) return
    es.adding = ''
    ctx.setChosen([...ctx.chosen, { key, better: evalHigher(key) ? 'higher' : 'lower' }])
  }
  const input = h('input', {
    type: 'text', class: 'evaladd', list: 'evalkeys', dataset: { focus: 'eval:add' }, placeholder: t('h.eval.addPh'), value: es.adding, disabled: !ctx.editable, 'aria-label': t('h.eval.addPh'),
    oninput: (ev: Event) => { es.adding = (ev.target as HTMLInputElement).value },
    onkeydown: (ev: KeyboardEvent) => { if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); add() } }
  })
  return h(
    'div',
    { class: 'evalmetrics' },
    h('span', { class: 'lbl' }, t('h.eval.metrics')),
    ctx.chosen.length
      ? ctx.chosen.map((m, i) =>
          h(
            'span',
            { class: 'chip evalchip' },
            h('span', { class: 'mono' }, m.key),
            btn(m.better === 'higher' ? '↑' : '↓', () => ctx.setChosen(ctx.chosen.map((x, j) => (j === i ? { ...x, better: x.better === 'higher' ? 'lower' : 'higher' } : x))), 'dir', { title: t(m.better === 'higher' ? 'h.eval.higher' : 'h.eval.lower'), disabled: !ctx.editable }),
            btn('×', () => ctx.setChosen(ctx.chosen.filter((_, j) => j !== i)), 'x', { title: t('h.eval.remove'), 'aria-label': t('h.eval.remove'), disabled: !ctx.editable })
          )
        )
      : h('span', { class: 'muted small' }, t('h.eval.allKeys')),
    input,
    h('datalist', { id: 'evalkeys' }, offer.map((k) => h('option', { value: k }))),
    btn(t('h.eval.add'), add, 'btn small', { disabled: !ctx.editable }),
    h('span', { class: 'muted small' }, t('h.eval.metricsNote'))
  )
}

function tableView(table: ReturnType<typeof evalTable>, current: string, label: (r: EvalRow) => string): HTMLElement {
  if (!table.columns.length) return h('p', { class: 'muted' }, t('h.eval.noNumbers'))
  const head = h(
    'tr',
    null,
    h('th', null, t('h.eval.row')),
    table.columns.map((c) => h('th', { title: c.key, class: 'num' }, c.metric, ' ', h('span', { class: 'dir' }, c.higher ? '↑' : '↓'), c.sub ? h('div', { class: 'sub' }, c.sub) : null))
  )
  const body = table.rows.map((r) =>
    h(
      'tr',
      { class: [r.version === current ? 'cur' : '', r.n ? 'mean' : ''].join(' ') },
      h('td', { class: 'rl' }, label(r), r.eval?.startedAt ? h('div', { class: 'sub' }, fmtDate(r.eval.startedAt)) : null),
      r.values.map((x, i) => {
        // a version's best is its mean when it has several runs, else its one row
        const rep = r.n !== undefined || !table.rows.some((o) => o.n && o.version === r.version)
        const best = rep && x !== undefined && table.best[i] !== undefined && x === table.best[i]
        return h('td', { class: `num ${best ? 'best' : ''}`, title: best ? t('h.eval.bestTip') : '' }, x === undefined ? '—' : fmtNumber(x), r.std && r.std[i] !== undefined && x !== undefined ? h('span', { class: 'std' }, ` ± ${fmtNumber(r.std[i]!)}`) : null)
      })
    )
  )
  return h('div', null, h('div', { class: 'tablewrap evaltable' }, h('table', { class: 't' }, h('thead', null, head), h('tbody', null, body))), h('p', { class: 'muted small' }, t('h.eval.tableNote')))
}

/** Result pictures: per picture name, a sample to pick and that sample in each version side by side. */
function pictures(ctx: EvalCtx, lineage: Set<string>): Child[] {
  const pics = evalPictures(ctx.evals, es.name)
  if (!pics.length) return [h('h3', { class: 'subhead' }, t('h.eval.qual')), h('p', { class: 'muted small' }, t('h.eval.noPictures'))]
  const v = ctx.version
  // each version's newest evaluation on this name: this version first, its ancestors, then the rest newest first
  const newest = new Map<string, EvalRecord>()
  for (const e of [...ctx.evals].filter((x) => x.name === es.name && x.media?.length).sort((a, b) => ((a.startedAt ?? a.id) < (b.startedAt ?? b.id) ? 1 : -1))) if (!newest.has(e.version)) newest.set(e.version, e)
  const order = ctx.versions.map((x) => x.id)
  const rank = (id: string) => (id === v.id ? 0 : lineage.has(id) ? 1 : 2)
  const shown = [...newest.values()].filter((e) => es.all || lineage.has(e.version)).sort((a, b) => rank(a.version) - rank(b.version) || order.indexOf(b.version) - order.indexOf(a.version)).slice(0, PICTURE_VERSIONS)
  const out: Child[] = [h('h3', { class: 'subhead' }, t('h.eval.qual'))]
  for (const p of pics) {
    const key = `${es.name}/${p.name}`
    const pick = es.sample.get(key)
    const sample = p.samples.some((s) => s.label === pick) ? pick! : p.samples[0].label
    out.push(
      h(
        'div',
        { class: 'media mblock' },
        h('div', { class: 'mtop' }, h('h4', null, p.name), h('span', { class: 'muted small' }, t('h.eval.samples', { n: p.samples.length }))),
        p.samples.length > 1
          ? h('div', { class: 'samples' }, p.samples.slice(0, SAMPLE_CHIPS).map((s) => btn(s.label, () => { es.sample.set(key, s.label); ctx.rerender() }, `chip ${s.label === sample ? 'on' : ''}`)), p.samples.length > SAMPLE_CHIPS ? h('span', { class: 'muted small' }, `+${p.samples.length - SAMPLE_CHIPS}`) : null)
          : null,
        h('div', { class: 'mgrid' }, shown.map((e) => cell(ctx, e, pictureOf(e, p.name, sample))))
      )
    )
  }
  if (newest.size > PICTURE_VERSIONS) out.push(h('p', { class: 'muted small' }, t('h.eval.picCapped', { max: PICTURE_VERSIONS })))
  return out
}

function cell(ctx: EvalCtx, e: EvalRecord, m: MediaEntry | undefined): HTMLElement {
  const name = `${e.version}${e.run ? ` · ${ctx.runLabel(e.run)}` : ''}`
  if (!m) return h('div', { class: 'mcell none' }, h('div', { class: 'mhead' }, name), h('div', { class: 'mthumb' }, h('span', { class: 'muted small' }, t('h.eval.noSample'))))
  const status = h('span', { class: 'muted small merr', role: 'status' })
  const open = async () => {
    if (!ctx.openMedia) return
    status.textContent = ''
    const err = await ctx.openMedia(m.path)
    if (err) status.textContent = t('e.media.failed', { error: err })
  }
  const pic = typeof m.thumbData === 'string' && DATA_IMAGE.test(m.thumbData) ? h('img', { src: m.thumbData, alt: `${name} ${m.name} ${m.sample ?? ''}`, loading: 'lazy' }) : h('span', { class: 'muted small' }, t('e.media.noThumb'))
  return h(
    'div',
    { class: `mcell ${e.version === ctx.version.id ? 'cur' : ''}` },
    h('div', { class: 'mhead' }, name),
    h('button', { class: 'mthumb', type: 'button', title: t('e.media.openTip'), onclick: () => void open(), disabled: !ctx.openMedia }, pic),
    m.caption ? h('div', { class: 'mcap small' }, m.caption) : null,
    h('div', { class: 'mrow' }, btn(t('e.media.open'), () => void open(), 'btn small ghost', { disabled: !ctx.openMedia }), status)
  )
}

function recordRow(e: EvalRecord, ctx: EvalCtx): HTMLElement {
  const n = Object.keys(e.metrics ?? {}).length
  const bits = [
    e.name,
    e.startedAt ? fmtDate(e.startedAt) : '',
    e.run ? t('h.eval.ofRun', { run: ctx.runLabel(e.run) }) : t('h.eval.noRun'),
    t('h.eval.counts', { n, p: e.media?.length ?? 0 }),
    e.by ? e.by : ''
  ].filter(Boolean)
  return h(
    'li',
    { class: e.status === 'failed' ? 'bad' : '' },
    h('span', null, bits.join(' · ')),
    e.checkpoint ? h('div', { class: 'mono small muted' }, e.checkpoint) : null,
    e.status === 'failed' && e.error ? h('div', { class: 'small bad' }, e.error) : null,
    e.status === 'running' ? h('div', { class: 'small muted' }, t('h.eval.running')) : null,
    e.notes ? h('div', { class: 'small' }, e.notes) : null
  )
}

export const evalCss = `
.evalmetrics { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 12px; }
.evalmetrics .lbl { font-weight: 600; font-size: 13px; margin-right: 4px; }
.evalmetrics .evalchip { display: inline-flex; align-items: center; gap: 2px; padding: 2px 4px 2px 8px; border: 1px solid var(--border); border-radius: 999px; font-size: 12px; background: var(--muted); }
.evalmetrics .evalchip button { border: 0; background: none; color: inherit; font: inherit; cursor: pointer; padding: 0 4px; border-radius: 4px; }
.evalmetrics .evalchip button:hover:not(:disabled) { background: var(--bg); }
.evalmetrics .evalchip .dir { font-weight: 700; color: var(--primary); }
.evalmetrics .evaladd { width: 160px; }
.evalbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
.evalbar .grow { flex: 1; }
.evalbar label { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted-fg); }
.evalbar select { width: auto; max-width: 260px; }
.vview .evaltable td.num, .vview .evaltable th.num { text-align: right; }
.vview .evaltable th .dir { color: var(--muted-fg); font-weight: 400; }
.vview .evaltable .sub { font-size: 10.5px; font-weight: 400; color: var(--muted-fg); }
.vview .evaltable tr.cur td { background: color-mix(in srgb, var(--primary) 7%, transparent); }
.vview .evaltable tr.mean td { font-weight: 600; border-bottom-width: 2px; }
.vview .evaltable td.best { font-weight: 700; color: var(--add); }
.vview .evaltable td .std { font-weight: 400; color: var(--muted-fg); font-size: 11px; }
.vview .evaltable td.rl { white-space: nowrap; }
.vview .media .samples { display: flex; flex-wrap: wrap; gap: 4px; margin: 4px 0 8px; }
.vview .media .samples .chip.on { background: var(--primary); color: var(--primary-fg, #fff); border-color: var(--primary); }
.vview .media .mcell.cur .mhead { font-weight: 700; }
.evalempty pre { text-align: left; white-space: pre-wrap; background: var(--muted); padding: 10px; border-radius: 6px; max-width: 640px; margin: 8px auto; }
.evallist { margin: 6px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; font-size: 12px; }
.evallist li.bad { color: var(--del); }
`
