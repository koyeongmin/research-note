// The dashboard: Orca opens .rnote/dashboard.rnote in this editor. The file's text is not used;
// everything comes from the plugin's worker, which reads the project's .rnote/ records and
// posts `history.changed` when an agent, the CLI or a training run writes.
import '../src/protocol'
import { fmtDate, fmtMetrics, fmtNumber, fmtParams, fmtShape, fmtValue, runStatusLabel, statusLabel } from '../src/format'
import { LANG_KEY, resolveLang, setLang, t, type Lang, type MessageKey } from '../src/i18n'
import { detailOf, hparamTableOf, parseBundle, summarize, type Bundle } from '../src/derive'
import type { FlowStep, Json, VersionDetail, VersionStatus, VersionSummary } from '../src/model'
import { lineChart, seriesOf, xKey, type Series } from './charts'
import { h, type Child } from './dom'
import { buildView, collapsibleGroups, diffArchitectures, layout, renderGraph, type Placed } from './graph'
import { css } from './style'

type Tab = 'overview' | 'arch' | 'flow' | 'hparams' | 'metrics'
const TABS: [Tab, MessageKey][] = [
  ['overview', 'e.tab.overview'],
  ['arch', 'e.tab.arch'],
  ['flow', 'e.tab.flow'],
  ['hparams', 'e.tab.hparams'],
  ['metrics', 'e.tab.metrics']
]
const SERIES_VARS = ['--s1', '--s2', '--s3', '--s4', '--s5', '--s6', '--s7', '--s8']
const AUTO_COLLAPSE_OVER = 40

type Loaded = { bundle: Bundle; summaries: VersionSummary[]; table: ReturnType<typeof hparamTableOf> }

const ui = {
  /** 'loading' until Orca hands over the file; 'empty' when it holds no bundle yet. */
  doc: 'loading' as 'loading' | 'empty' | 'ok',
  data: null as Loaded | null,
  detail: null as VersionDetail | null,
  selected: null as string | null,
  tab: 'overview' as Tab,
  error: null as string | null,
  collapsed: null as Set<string> | null,
  collapsedFor: null as string | null,
  node: null as string | null,
  hpChangedOnly: true,
  showDiff: true
}

const app = h('div')

function versions(): VersionSummary[] {
  return ui.data?.summaries ?? []
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** The file Orca opened is the bundle python/rnote.py (or the worker) keeps current. */
function applyDocument(text: string): void {
  const bundle = parseBundle(text)
  if (!bundle) {
    ui.doc = 'empty'
    ui.data = null
    ui.detail = null
    render()
    return
  }
  const summaries = summarize(bundle.versions, bundle.runs)
  ui.data = { bundle, summaries, table: hparamTableOf(bundle.versions, bundle.runs) }
  ui.doc = 'ok'
  const ids = summaries.map((v) => v.id)
  if (!ui.selected || !ids.includes(ui.selected)) ui.selected = ids[ids.length - 1] ?? null
  ui.detail = detailOf(bundle.versions, bundle.runs, ui.selected)
  ui.error = null
  render()
  // lets the sidebar panel list a remote project's versions; harmless when the worker is away
  orca.plugin.request('bundle.report', { versions: summaries }).catch(() => {})
}

function select(id: string | null): void {
  if (!id || id === ui.selected || !ui.data) return
  if (!ui.data.summaries.some((v) => v.id === id)) return
  ui.selected = id
  ui.node = null
  ui.detail = detailOf(ui.data.bundle.versions, ui.data.bundle.runs, id)
  render()
}

// ------------------------------------------------------------------ pieces

function statusChip(status: VersionStatus, running = false): HTMLElement {
  const st = running ? 'running' : status
  return h('span', { class: `status ${st}` }, statusLabel(st))
}

function card(title: string, ...body: Child[]): HTMLElement {
  return h('div', { class: 'card' }, h('h3', null, title), ...body)
}

function section(title: string, ...body: Child[]): HTMLElement {
  return h('div', { class: 'section' }, h('h2', null, title), ...body)
}

function delta(cur: number | undefined, prev: number | undefined, fmt: (n: number) => string, higherIsBetter?: boolean) {
  if (cur === undefined || prev === undefined || cur === prev) return null
  const d = cur - prev
  const cls = higherIsBetter === undefined ? '' : (d > 0) === higherIsBetter ? 'up' : 'down'
  return h('div', { class: `d ${cls}` }, t('e.vsPrev', { delta: `${d > 0 ? '+' : '−'}${fmt(Math.abs(d))}` }))
}

/** Lower is better for losses and errors, higher for everything else. */
function higherIsBetter(metric: string): boolean {
  return !/loss|err|perplex|ppl|mse|mae|rmse|wer|cer|fid/i.test(metric)
}

function stat(label: string, value: string, extra?: HTMLElement | null): HTMLElement {
  return h('div', { class: 'stat' }, h('div', { class: 'k' }, label), h('div', { class: 'v' }, value), extra ?? null)
}

// ------------------------------------------------------------------ tabs

function overview(d: VersionDetail): HTMLElement {
  const v = d.version
  const summary = versions().find((x) => x.id === v.id)
  const parentSummary = versions().find((x) => x.id === v.parent)
  const out = h('div')

  const stats = h('div', { class: 'stats' })
  if (d.architecture?.totalParams !== undefined) {
    stats.appendChild(
      stat(t('e.params'), fmtParams(d.architecture.totalParams), delta(d.architecture.totalParams, d.parentArchitecture?.totalParams, fmtParams))
    )
  }
  for (const [k, val] of Object.entries(summary?.metrics ?? {}).slice(0, 4)) {
    if (typeof val !== 'number') continue
    const prev = parentSummary?.metrics[k]
    stats.appendChild(stat(k, fmtNumber(val), delta(val, typeof prev === 'number' ? prev : undefined, fmtNumber, higherIsBetter(k))))
  }
  stats.appendChild(stat(t('e.hpChangedCount'), String(summary?.hparamChanges.length ?? 0)))
  stats.appendChild(stat(t('e.runs'), String(d.runs.length)))
  out.appendChild(stats)

  const notes = h('div', { class: 'grid', style: 'margin-top: 12px' })
  if (v.idea) notes.appendChild(card(t('e.idea'), h('p', null, v.idea)))
  if (v.summary) notes.appendChild(card(t('e.summary'), h('p', null, v.summary)))
  notes.appendChild(card(t('e.result'), v.result ? h('p', null, v.result) : h('p', { class: 'muted' }, t('e.noResult'))))
  out.appendChild(notes)

  if (v.changes.length) {
    out.appendChild(
      section(
        t('e.changes', { count: v.changes.length }),
        h('div', { class: 'card' }, h('ul', { class: 'changes' }, v.changes.map((c) => h('li', null, c.file ? h('span', { class: 'file' }, c.file) : null, c.what))))
      )
    )
  }

  if (summary?.hparamChanges.length) {
    out.appendChild(
      section(
        t('e.hpChanges', { from: v.parent ?? '', to: v.id }),
        h(
          'div',
          { class: 'tablewrap' },
          h(
            'table',
            { class: 't' },
            h('thead', null, h('tr', null, h('th', null, t('e.col.item')), h('th', null, t('e.col.before')), h('th', null, t('e.col.now')))),
            h(
              'tbody',
              null,
              summary.hparamChanges.map((c) =>
                h('tr', null, h('td', { class: 'mono' }, c.key), h('td', { class: 'muted' }, fmtValue(c.from)), h('td', null, fmtValue(c.to)))
              )
            )
          )
        )
      )
    )
  }

  if (d.runs.length) {
    out.appendChild(
      section(
        t('e.runs'),
        h(
          'div',
          { class: 'tablewrap' },
          h(
            'table',
            { class: 't' },
            h('thead', null, h('tr', null, h('th', null, t('e.col.run')), h('th', null, t('e.col.status')), h('th', null, t('e.col.started')), h('th', null, t('e.col.result')))),
            h(
              'tbody',
              null,
              d.runs.map((r) =>
                h(
                  'tr',
                  null,
                  h('td', { class: 'mono' }, r.name, h('div', { class: 'muted', style: 'font-size: 11px' }, r.id)),
                  h('td', null, h('span', { class: `status ${r.status === 'finished' ? 'success' : r.status === 'failed' ? 'failed' : r.status === 'running' ? 'running' : ''}` }, runStatusLabel(r.status))),
                  h('td', null, fmtDate(r.startedAt)),
                  h('td', null, r.error ? h('span', { class: 'down' }, r.error) : fmtMetrics(Object.keys(r.final).length ? r.final : r.last, 4))
                )
              )
            )
          )
        )
      )
    )
  }

  const git = v.git
  if (git && (git.commit || git.changedFiles?.length)) {
    out.appendChild(
      section(
        t('e.git'),
        h(
          'div',
          { class: 'card' },
          h(
            'div',
            { class: 'muted', style: 'margin-bottom: 6px' },
            git.branch ? `${git.branch} · ` : '',
            git.commit ? `commit ${git.commit.slice(0, 8)}` : '',
            git.dirty ? t('e.git.dirty') : ''
          ),
          git.diffStat ? h('pre', null, git.diffStat) : h('div', { class: 'muted' }, t('e.git.noDiff')),
          git.untrackedFiles?.length ? h('div', { class: 'muted', style: 'margin-top: 6px' }, t('e.git.newFiles', { files: git.untrackedFiles.join(', ') })) : null
        )
      )
    )
  }
  return out
}

function architecture(d: VersionDetail): HTMLElement {
  const arch = d.architecture
  const out = h('div')
  if (!arch || !arch.nodes.length) {
    out.appendChild(
      h(
        'div',
        { class: 'empty' },
        t('e.arch.none1'),
        h('br'),
        t('e.arch.none2')
      )
    )
    return out
  }
  const prev = ui.showDiff ? d.parentArchitecture : null
  const diff = diffArchitectures(arch, prev)
  const groups = collapsibleGroups(arch)
  if (ui.collapsedFor !== d.version.id || !ui.collapsed) {
    ui.collapsed = new Set(arch.nodes.filter((n) => !n.notCalled).length > AUTO_COLLAPSE_OVER ? groups : [])
    ui.collapsedFor = d.version.id
  }
  const collapsed = ui.collapsed
  const view = buildView(arch, diff, collapsed)
  const lay = layout(view)

  const stats = h('div', { class: 'stats', style: 'margin-bottom: 12px' })
  stats.appendChild(stat(t('e.arch.model'), arch.modelClass ?? '—'))
  stats.appendChild(stat(t('e.arch.total'), fmtParams(arch.totalParams), delta(arch.totalParams, d.parentArchitecture?.totalParams, fmtParams)))
  if (arch.trainableParams !== undefined && arch.trainableParams !== arch.totalParams) stats.appendChild(stat(t('e.arch.trainable'), fmtParams(arch.trainableParams)))
  stats.appendChild(stat(t('e.arch.input'), fmtShape(arch.inputShape) || '—'))
  if (prev) {
    const counts = { added: 0, changed: 0 }
    for (const st of diff.status.values()) if (st !== 'same') counts[st]++
    stats.appendChild(stat(t('e.arch.vs', { parent: d.version.parent ?? '' }), `+${counts.added} ~${counts.changed} −${diff.removed.length}`))
  }
  out.appendChild(stats)

  if (d.architectureSource === 'version') out.appendChild(h('div', { class: 'note' }, t('e.arch.agentWritten')))
  if (arch.approximate) {
    out.appendChild(
      h('div', { class: 'note warn' }, t('e.arch.approx'), arch.traceError ? h('div', { class: 'muted mono' }, arch.traceError) : null)
    )
  }
  if (arch.truncated) out.appendChild(h('div', { class: 'note warn' }, t('e.arch.truncated', { total: arch.truncated, kept: arch.nodes.length })))

  const toolbar = h('div', { class: 'toolbar' })
  if (groups.length) {
    toolbar.append(
      h('button', { class: `btn ${collapsed.size === groups.length ? 'on' : ''}`, onclick: () => { ui.collapsed = new Set(groups); render() } }, t('e.arch.blocks')),
      h('button', { class: `btn ${collapsed.size === 0 ? 'on' : ''}`, onclick: () => { ui.collapsed = new Set(); render() } }, t('e.arch.all'))
    )
  }
  if (d.parentArchitecture) {
    toolbar.appendChild(h('button', { class: `btn ${ui.showDiff ? 'on' : ''}`, onclick: () => { ui.showDiff = !ui.showDiff; render() } }, t('e.arch.compare', { parent: d.version.parent ?? '' })))
  }
  if (prev) {
    toolbar.appendChild(
      h('span', { class: 'legend' }, h('span', null, h('span', { class: 'sw add' }), t('e.legend.add')), h('span', null, h('span', { class: 'sw chg' }), t('e.legend.chg')), h('span', null, h('span', { class: 'sw del' }), t('e.legend.del')))
    )
  }
  if (groups.length) toolbar.appendChild(h('span', { class: 'muted', style: 'font-size: 12px' }, t('e.arch.expandHint')))
  out.appendChild(toolbar)

  if (diff.removed.length) {
    out.appendChild(
      h('div', { class: 'note', style: 'border: 1px dashed var(--del); background: var(--del-bg)' }, t('e.arch.removed', { count: diff.removed.length }), diff.removed.slice(0, 30).map((n) => h('span', { class: 'file' }, n.kind === 'op' ? t('e.arch.opIn', { scope: n.scope || n.group || t('e.arch.top'), op: n.type }) : `${n.label} (${n.type})`)))
    )
  }

  const onSelect = (n: Placed) => {
    if (n.kind === 'group' && n.group) {
      collapsed.delete(n.group)
      ui.node = null
    } else {
      ui.node = n.id
    }
    render()
  }
  const graph = h('div', { class: 'graph', dataset: { keep: 'graph' } })
  graph.appendChild(renderGraph(lay, { selected: ui.node, onSelect }))
  out.appendChild(h('div', { class: 'archwrap' }, graph, nodePanel(d, diff, collapsed)))

  const notCalled = arch.nodes.filter((n) => n.notCalled)
  if (notCalled.length) out.appendChild(h('div', { class: 'note', style: 'margin-top: 10px' }, t('e.arch.notCalled', { layers: notCalled.map((n) => n.label).join(', ') })))
  if (arch.repr) out.appendChild(h('details', null, h('summary', null, t('e.arch.repr')), h('div', { class: 'card' }, h('pre', null, arch.repr))))
  return out
}

function nodePanel(d: VersionDetail, diff: ReturnType<typeof diffArchitectures>, collapsed: Set<string>): HTMLElement {
  const arch = d.architecture!
  const n = ui.node ? arch.nodes.find((x) => x.id === ui.node) : undefined
  if (!n) {
    return h('div', { class: 'side card' }, h('h3', null, t('e.node.title')), h('div', { class: 'muted' }, t('e.node.hint')))
  }
  const st = diff.status.get(n.id) ?? 'same'
  const prev = diff.previous.get(n.id)
  const row = (k: string, cur: string, was?: string) =>
    [h('dt', null, k), h('dd', null, cur || '—', was !== undefined && was !== cur ? h('div', { class: 'was' }, was || '—') : null)]
  return h(
    'div',
    { class: 'side card' },
    h('h3', null, st === 'added' ? t('e.node.added') : st === 'changed' ? t('e.node.changed') : t('e.node.title')),
    h(
      'dl',
      null,
      row(t('e.node.path'), n.label),
      row(t('e.node.type'), n.type, prev?.type),
      n.kind === 'module' ? row(t('e.node.params'), n.params.toLocaleString('en-US'), prev ? prev.params.toLocaleString('en-US') : undefined) : null,
      row(t('e.node.in'), fmtShape(n.inShape), prev ? fmtShape(prev.inShape) : undefined),
      row(t('e.node.out'), fmtShape(n.outShape), prev ? fmtShape(prev.outShape) : undefined),
      n.detail ? row(t('e.node.config'), n.detail, prev?.detail) : null
    ),
    n.group && !collapsed.has(n.group) && collapsibleGroups(arch).includes(n.group)
      ? h('button', { class: 'btn', style: 'margin-top: 10px', onclick: () => { collapsed.add(n.group); ui.node = null; render() } }, t('e.node.collapse', { group: n.group }))
      : null
  )
}

function flow(d: VersionDetail): HTMLElement {
  const steps = d.dataflow
  if (!steps.length) {
    return h('div', { class: 'empty' }, t('e.flow.none1'), h('br'), t('e.flow.none2'))
  }
  const prev = d.parentDataflow ?? []
  const key = (st: FlowStep) => st.label.trim().toLowerCase()
  const prevByKey = new Map(prev.map((p) => [key(p), p]))
  const curKeys = new Set(steps.map(key))
  const removed = d.parentDataflow ? prev.filter((p) => !curKeys.has(key(p))) : []
  const box = h('div', { class: 'flow' })
  steps.forEach((st, i) => {
    const p = prevByKey.get(key(st))
    const status = !d.parentDataflow ? '' : !p ? 'added' : p.detail !== st.detail ? 'changed' : ''
    if (i) box.appendChild(h('div', { class: 'arrowdown', 'aria-hidden': 'true' }, '↓'))
    box.appendChild(
      h(
        'div',
        { class: `step ${status}` },
        h('div', { class: 'num' }, String(i + 1)),
        h(
          'div',
          null,
          h('div', { class: 'lbl' }, st.label, st.kind ? h('span', { class: 'kind' }, st.kind) : null, status === 'added' ? h('span', { class: 'kind' }, t('e.flow.new')) : status === 'changed' ? h('span', { class: 'kind' }, t('e.flow.changed')) : null),
          st.detail ? h('div', { class: 'det' }, st.detail) : null,
          status === 'changed' && p?.detail ? h('div', { class: 'was' }, p.detail) : null,
          st.shape !== undefined ? h('div', { class: 'det mono' }, fmtShape(st.shape as Json) || fmtValue(st.shape as Json)) : null
        )
      )
    )
  })
  const out = h('div', null, box)
  if (removed.length) out.appendChild(h('div', { class: 'note', style: 'margin-top: 12px; max-width: 640px' }, t('e.flow.removed', { parent: d.version.parent ?? '', steps: removed.map((r) => r.label).join(', ') })))
  return out
}

function hparams(): HTMLElement {
  const table = ui.data?.table ?? []
  if (!table.length) return h('div', { class: 'empty' }, t('e.hp.none'))
  const keys = [...new Set(table.flatMap((row) => Object.keys(row.hparams)))].sort()
  const varies = (k: string) => new Set(table.map((row) => JSON.stringify(row.hparams[k] ?? null))).size > 1
  const shown = ui.hpChangedOnly ? keys.filter(varies) : keys
  const toolbar = h(
    'div',
    { class: 'toolbar' },
    h('button', { class: `btn ${ui.hpChangedOnly ? 'on' : ''}`, onclick: () => { ui.hpChangedOnly = true; render() } }, t('e.hp.changedOnly', { count: keys.filter(varies).length })),
    h('button', { class: `btn ${!ui.hpChangedOnly ? 'on' : ''}`, onclick: () => { ui.hpChangedOnly = false; render() } }, t('e.hp.all', { count: keys.length })),
    h('span', { class: 'legend' }, h('span', null, h('span', { class: 'sw chg' }), t('e.hp.legend')))
  )
  if (!shown.length) return h('div', null, toolbar, h('div', { class: 'empty' }, t('e.hp.noChanges')))
  const head = h(
    'tr',
    null,
    h('th', null, t('e.col.item')),
    table.map((row) =>
      h('th', { class: row.id === ui.selected ? 'selcol' : '' }, h('button', { onclick: () => select(row.id), title: row.title }, row.id, h('div', { style: 'font-weight: 400' }, statusLabel(row.status))))
    )
  )
  const body = shown.map((k) =>
    h(
      'tr',
      null,
      h('td', null, k),
      table.map((row, i) => {
        const has = k in row.hparams
        const changed = i > 0 && JSON.stringify(row.hparams[k] ?? null) !== JSON.stringify(table[i - 1].hparams[k] ?? null)
        return h('td', { class: [changed ? 'diff' : '', row.id === ui.selected ? 'selcol' : '', has ? '' : 'unset'].join(' ') }, has ? fmtValue(row.hparams[k]) : '—')
      })
    )
  )
  return h('div', null, toolbar, h('div', { class: 'tablewrap', dataset: { keep: 'hp' } }, h('table', { class: 't hp' }, h('thead', null, head), h('tbody', null, body))))
}

function metrics(d: VersionDetail): HTMLElement {
  const runs = d.runs.filter((r) => r.series.length)
  if (!runs.length) {
    return h('div', { class: 'empty' }, t('e.metrics.none1'), h('br'), t('e.metrics.none2'))
  }
  const ref = [...d.parentRuns].reverse().find((r) => r.series.length)
  const keys = [...new Set(runs.flatMap((r) => r.metricKeys))].filter((k) => k !== 'step' && k !== 'epoch')
  const xk = xKey(runs[0].series)
  const xLabel = xk === 'step' ? 'step' : xk === 'epoch' ? 'epoch' : t('e.metrics.order')
  const charts = h('div', { class: 'charts' })
  for (const k of keys) {
    const series: Series[] = runs.map((r, i) => ({ name: runs.length > 1 ? r.name + ' ' + r.id.slice(-6) : r.name, colorVar: SERIES_VARS[i % SERIES_VARS.length], points: seriesOf(r.series, k) }))
    if (runs.length > SERIES_VARS.length) series.splice(SERIES_VARS.length)
    if (ref && ref.metricKeys.includes(k)) series.push({ name: t('e.metrics.prev', { parent: d.version.parent ?? '' }), colorVar: '--ref', dashed: true, points: seriesOf(ref.series, k) })
    charts.appendChild(lineChart(k, series, xLabel))
  }
  const out = h('div')
  if (runs.length > SERIES_VARS.length) out.appendChild(h('div', { class: 'note' }, t('e.metrics.capped', { count: runs.length, max: SERIES_VARS.length })))
  out.appendChild(charts)
  return out
}

// ------------------------------------------------------------------ frame

function sidebar(): HTMLElement {
  const vs = [...versions()].reverse()
  return h(
    'aside',
    { class: 'versions', dataset: { keep: 'versions' } },
    h('h2', null, t('e.sidebar.versions', { count: vs.length })),
    vs.map((v) =>
      h(
        'button',
        { class: `vitem ${v.id === ui.selected ? 'sel' : ''}`, onclick: () => select(v.id) },
        h('div', { class: 't' }, h('span', { class: 'id' }, v.id), h('span', { class: 'title' }, v.title)),
        h('div', { class: 'm' }, `${v.running ? t('status.running') : statusLabel(v.status)}${fmtMetrics(v.metrics, 2) ? ' · ' + fmtMetrics(v.metrics, 2) : ''}`)
      )
    )
  )
}

function emptyPage(title: string, body: string): HTMLElement {
  return h('div', { class: 'content' }, h('div', { class: 'empty' }, h('div', { style: 'font-weight: 600; margin-bottom: 4px' }, title), body))
}

function page(): HTMLElement {
  if (ui.doc === 'loading') return emptyPage(t('e.loading'), '')
  if (ui.doc === 'empty' || !ui.data) {
    return emptyPage(
      t('e.noBundle.title'),
      t('e.noBundle.desc')
    )
  }
  const st = { versions: ui.data.summaries }
  if (!st.versions.length || !ui.detail) {
    return emptyPage(t('e.waiting.title'), t('e.waiting.desc'))
  }
  const d = ui.detail
  const v = d.version
  const summary = st.versions.find((x) => x.id === v.id)
  const head = h(
    'div',
    { class: 'head' },
    h(
      'select',
      { class: 'vselect', 'aria-label': t('e.version'), onchange: (e: Event) => select((e.target as HTMLSelectElement).value) },
      [...st.versions].reverse().map((x) => h('option', { value: x.id, selected: x.id === ui.selected }, `${x.id} · ${x.title}`))
    ),
    h('div', { class: 'row1' }, h('h1', null, `${v.id} · ${v.title}`), statusChip(v.status, summary?.running)),
    h(
      'div',
      { class: 'sub' },
      `${v.author} · ${fmtDate(v.createdAt)}`,
      v.parent ? [t('e.parent'), h('button', { onclick: () => select(v.parent) }, v.parent)] : t('e.first'),
      v.tags.length ? ` · ${v.tags.join(', ')}` : ''
    ),
    ui.error ? h('div', { class: 'note warn', style: 'margin-top: 8px' }, ui.error) : null
  )
  const tabs = h(
    'nav',
    { class: 'tabs', role: 'tablist' },
    TABS.map(([id, label]) => h('button', { class: ui.tab === id ? 'on' : '', role: 'tab', 'aria-selected': ui.tab === id ? 'true' : 'false', onclick: () => { ui.tab = id; render() } }, t(label)))
  )
  const body =
    ui.tab === 'overview' ? overview(d) : ui.tab === 'arch' ? architecture(d) : ui.tab === 'flow' ? flow(d) : ui.tab === 'hparams' ? hparams() : metrics(d)
  return h('main', { dataset: { keep: 'main' } }, head, tabs, h('div', { class: 'content' }, body))
}

let langChoice: Lang | null = null

function applyLang(stored: unknown): void {
  langChoice = stored === 'ko' || stored === 'en' ? stored : null
  setLang(resolveLang(langChoice, orca.locale))
  document.title = t('e.title')
}

/** Flips KO <-> EN for the panel, the worker and this dashboard (they share plugin storage). */
function toggleLang(): void {
  const next: Lang = resolveLang(langChoice, orca.locale) === 'ko' ? 'en' : 'ko'
  applyLang(next)
  render()
  orca.storage.set(LANG_KEY, next).catch(() => {})
}

function langButton(): HTMLElement {
  return h('button', { class: 'langbtn', title: t('lang.toggleHint'), 'aria-label': t('lang.toggleHint'), onclick: toggleLang }, t('lang.toggle'))
}

function render(): void {
  // keep scroll positions of the panes we rebuild
  const scroll = new Map<string, [number, number]>()
  app.querySelectorAll<HTMLElement>('[data-keep]').forEach((el) => scroll.set(el.dataset.keep!, [el.scrollLeft, el.scrollTop]))
  const showSidebar = ui.doc === 'ok' && versions().length > 0
  app.className = showSidebar ? 'app' : ''
  app.replaceChildren(...(showSidebar ? [sidebar(), page()] : [page()]), langButton())
  app.querySelectorAll<HTMLElement>('[data-keep]').forEach((el) => {
    const at = scroll.get(el.dataset.keep!)
    if (at) [el.scrollLeft, el.scrollTop] = at
  })
}

async function boot(): Promise<void> {
  document.head.appendChild(h('style', null, css))
  document.body.appendChild(app)
  try {
    applyLang(await orca.storage.get(LANG_KEY))
  } catch {
    applyLang(null)
  }
  render()
  orca.storage.onDidChange(({ key }) => {
    if (key !== LANG_KEY) return
    orca.storage.get(LANG_KEY).then((v) => {
      applyLang(v)
      render()
    }).catch(() => {})
  })
  try {
    ui.selected = (await orca.plugin.request('dashboard.selected')).id
  } catch {
    // no worker answer: start at the newest version
  }
  orca.plugin.on('dashboard.select', ({ id }) => select(id))
  if (!orca.document) {
    ui.error = t('e.notInOrca')
    ui.doc = 'empty'
    render()
    return
  }
  // replays the current file, then every change Orca sees on disk (local or remote)
  orca.document.onDidChange((doc) => applyDocument(doc.content.kind === 'text' ? doc.content.text : ''))
}

void boot()
