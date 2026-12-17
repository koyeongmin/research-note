// A version's views in the research note's experiment tab (once the separate dashboard): overview,
// architecture (with what changed from its parent), the older step list of the data flow,
// hyperparameters across versions and metric charts. Drawn from the records the note carries.
import { fmtDate, fmtMetrics, fmtNumber, fmtParams, fmtShape, fmtValue, runStatusLabel, statusLabel } from '../src/format'
import { t } from '../src/i18n'
import type { hparamTableOf } from '../src/derive'
import type { FlowStep, Json, MediaEntry, VersionDetail, VersionStatus, VersionSummary } from '../src/model'
import { lineChart, seriesOf, xKey, type Series } from './charts'
import { h, type Child } from './dom'
import { blockInfo, buildView, chainOf, collapsibleGroups, defaultOpen, diffArchitectures, layout, renderGraph, type Placed } from './graph'

export type VCtx = {
  detail: VersionDetail
  summaries: VersionSummary[]
  table: ReturnType<typeof hparamTableOf>
  select: (id: string | null) => void
  rerender: () => void
  /** Opens a run's image or video file in an Orca tab; resolves to an error message or null. */
  openMedia?: (path: string) => Promise<string | null>
}

const SERIES_VARS = ['--s1', '--s2', '--s3', '--s4', '--s5', '--s6', '--s7', '--s8']
const AUTO_COLLAPSE_OVER = 40

/** What the views remember between renders (open blocks, the block in view, the picked layer, toggles). */
export const vs = {
  open: null as Set<string> | null,
  openFor: null as string | null,
  /** The block shown alone ('' = the whole model). */
  focus: '',
  node: null as string | null,
  /** The version shown (its column is marked in the hyperparameter table). */
  selected: null as string | null,
  hpChangedOnly: true,
  showDiff: true,
  /** The step picked per version and media name ("v003/samples"). */
  mediaStep: new Map<string, number>()
}

export function statusChip(status: VersionStatus, running = false): HTMLElement {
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


export function overviewTab(ctx: VCtx, extra: Child[] = []): HTMLElement {
  const d = ctx.detail
  const v = d.version
  const summary = ctx.summaries.find((x) => x.id === v.id)
  const parentSummary = ctx.summaries.find((x) => x.id === v.parent)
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
  if (extra.length) out.appendChild(h('div', { class: 'section' }, extra))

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

export function architectureTab(ctx: VCtx): HTMLElement {
  const d = ctx.detail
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
  const prev = vs.showDiff ? d.parentArchitecture : null
  const diff = diffArchitectures(arch, prev)
  const groups = collapsibleGroups(arch)
  if (vs.openFor !== d.version.id || !vs.open) {
    vs.open = defaultOpen(arch, AUTO_COLLAPSE_OVER)
    vs.openFor = d.version.id
    vs.focus = ''
  }
  if (vs.focus && !groups.includes(vs.focus)) vs.focus = ''
  const open = vs.open
  const focus = vs.focus
  const view = buildView(arch, diff, open, focus)
  const lay = layout(view)
  const models = arch.models ?? []

  const stats = h('div', { class: 'stats', style: 'margin-bottom: 12px' })
  if (focus) {
    const info = blockInfo(arch, focus)
    const was = d.parentArchitecture ? blockInfo(d.parentArchitecture, focus).params : undefined
    stats.appendChild(stat(t('e.arch.block'), focus, h('div', { class: 'd' }, info.type)))
    stats.appendChild(stat(t('e.arch.total'), fmtParams(info.params), delta(info.params, was, fmtParams)))
    if (info.trainable !== undefined && info.trainable !== info.params) stats.appendChild(stat(t('e.arch.trainable'), fmtParams(info.trainable)))
  } else {
    stats.appendChild(stat(t('e.arch.model'), models.length > 1 ? t('e.arch.models', { count: models.length }) : arch.modelClass ?? '—', models.length > 1 ? h('div', { class: 'd' }, arch.modelClass ?? '') : null))
    stats.appendChild(stat(t('e.arch.total'), fmtParams(arch.totalParams), delta(arch.totalParams, d.parentArchitecture?.totalParams, fmtParams)))
    if (arch.trainableParams !== undefined && arch.trainableParams !== arch.totalParams) stats.appendChild(stat(t('e.arch.trainable'), fmtParams(arch.trainableParams)))
    stats.appendChild(stat(t('e.arch.input'), fmtShape(arch.inputShape) || '—'))
  }
  if (prev) {
    const counts = { added: 0, changed: 0 }
    for (const [id, st] of diff.status) if (st !== 'same' && (!focus || view.nodes.some((v) => v.id === id || v.members?.some((m) => m.id === id)))) counts[st]++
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

  const goFocus = (path: string) => {
    vs.focus = path
    vs.node = null
    if (path) open.add(path)
    ctx.rerender()
  }
  // several models: one chip each; inside a block: the path back up
  if (models.length > 1 || focus) {
    const nav = h('div', { class: 'archnav' })
    nav.appendChild(h('button', { class: `btn ${!focus ? 'on' : ''}`, onclick: () => goFocus('') }, models.length > 1 ? t('e.arch.allModels') : t('e.arch.whole')))
    if (models.length > 1) {
      for (const m of models) {
        // a model drawn as one box (an external teacher) is picked, not opened
        const box = arch.nodes.find((n) => n.kind === 'module' && n.label === m.name)
        const can = groups.includes(m.name)
        nav.appendChild(
          h(
            'button',
            {
              class: `btn ${focus === m.name || focus.startsWith(m.name + '.') || (!can && box && vs.node === box.id) ? 'on' : ''}`,
              title: [m.modelClass, fmtParams(m.totalParams), box?.external ? t('g.external') : ''].filter(Boolean).join(' · '),
              onclick: () => {
                if (can) return goFocus(m.name)
                vs.focus = ''
                vs.node = box?.id ?? null
                ctx.rerender()
              }
            },
            m.name,
            h('span', { class: 'muted' }, ` ${m.modelClass ?? ''}`)
          )
        )
      }
    }
    if (focus) {
      const parts = focus.split('.')
      const crumbs = h('span', { class: 'crumbs' })
      parts.forEach((_, i) => {
        const p = parts.slice(0, i + 1).join('.')
        if (models.length > 1 && i === 0) return
        crumbs.append(' › ', groups.includes(p) && p !== focus ? h('a', { href: '#', onclick: (ev: Event) => { ev.preventDefault(); goFocus(p) } }, parts[i]) : h('b', null, parts[i]))
      })
      nav.appendChild(crumbs)
    }
    out.appendChild(nav)
  }

  const toolbar = h('div', { class: 'toolbar' })
  if (groups.length) {
    const inView = groups.filter((g) => !focus || g.startsWith(focus + '.'))
    const allOpen = inView.every((g) => open.has(g))
    const base = defaultOpen(arch, 0)
    const blocks = inView.every((g) => open.has(g) === base.has(g))
    toolbar.append(
      h('button', { class: `btn ${blocks && !allOpen ? 'on' : ''}`, onclick: () => { for (const g of inView) base.has(g) ? open.add(g) : open.delete(g); ctx.rerender() } }, t('e.arch.blocks')),
      h('button', { class: `btn ${allOpen ? 'on' : ''}`, onclick: () => { for (const g of inView) open.add(g); ctx.rerender() } }, t('e.arch.all'))
    )
  }
  if (d.parentArchitecture) {
    toolbar.appendChild(h('button', { class: `btn ${vs.showDiff ? 'on' : ''}`, onclick: () => { vs.showDiff = !vs.showDiff; ctx.rerender() } }, t('e.arch.compare', { parent: d.version.parent ?? '' })))
  }
  if (prev) {
    toolbar.appendChild(
      h('span', { class: 'legend' }, h('span', null, h('span', { class: 'sw add' }), t('e.legend.add')), h('span', null, h('span', { class: 'sw chg' }), t('e.legend.chg')), h('span', null, h('span', { class: 'sw del' }), t('e.legend.del')))
    )
  }
  if (view.nodes.some((n) => n.external)) toolbar.appendChild(h('span', { class: 'legend' }, h('span', null, h('span', { class: 'sw ext' }), t('e.arch.extLegend'))))
  if (view.nodes.some((n) => n.kind === 'group')) toolbar.appendChild(h('span', { class: 'muted', style: 'font-size: 12px' }, t('e.arch.expandHint')))
  out.appendChild(toolbar)

  if (diff.removed.length) {
    out.appendChild(
      h('div', { class: 'note', style: 'border: 1px dashed var(--del); background: var(--del-bg)' }, t('e.arch.removed', { count: diff.removed.length }), diff.removed.slice(0, 30).map((n) => h('span', { class: 'file' }, n.kind === 'op' ? t('e.arch.opIn', { scope: n.scope || n.group || t('e.arch.top'), op: n.type }) : `${n.label} (${n.type})`)))
    )
  }

  const onSelect = (n: Placed) => {
    if (n.id.startsWith('focus:')) vs.node = null
    else if (n.kind === 'group' && n.group && vs.node === n.id) {
      open.add(n.group) // a second click on a picked block opens it
      vs.node = null
    } else vs.node = n.id
    ctx.rerender()
  }
  const graph = h('div', { class: 'graph', dataset: { keep: 'graph' } })
  graph.appendChild(renderGraph(lay, { selected: vs.node, onSelect }))
  out.appendChild(h('div', { class: 'archwrap' }, graph, nodePanel(ctx, d, diff, groups, goFocus)))

  const notCalled = arch.nodes.filter((n) => n.notCalled)
  if (notCalled.length) out.appendChild(h('div', { class: 'note', style: 'margin-top: 10px' }, t('e.arch.notCalled', { layers: notCalled.map((n) => n.label).join(', ') })))
  if (arch.repr) out.appendChild(h('details', null, h('summary', null, t('e.arch.repr')), h('div', { class: 'card' }, h('pre', null, arch.repr))))
  return out
}

/** The modules directly inside a path, from the module tree ("block1 · BasicBlock · 74.0K"). */
function insideList(arch: NonNullable<VersionDetail['architecture']>, path: string): HTMLElement | null {
  const depth = path.split('.').length + 1
  const kids = (arch.modules ?? []).filter((m) => m.path.startsWith(path + '.') && m.path.split('.').length === depth)
  if (!kids.length) return null
  return h(
    'div',
    { class: 'inside' },
    h('div', { class: 'muted' }, t('e.block.inside')),
    h('ul', null, kids.slice(0, 14).map((m) => h('li', null, h('span', { class: 'mono' }, m.path.slice(path.length + 1)), ` · ${m.type}`, m.params ? ` · ${fmtParams(m.params)}` : ''))),
    kids.length > 14 ? h('div', { class: 'muted' }, t('e.block.more', { count: kids.length - 14 })) : null
  )
}

function trainingText(params: number | undefined, trainable: number | undefined, frozen?: boolean): string {
  if (frozen || (params && trainable === 0)) return t('e.node.frozen')
  if (params && trainable !== undefined && trainable < params) return t('e.node.partly', { count: fmtParams(trainable) })
  return t('e.node.trained')
}

function nodePanel(ctx: VCtx, d: VersionDetail, diff: ReturnType<typeof diffArchitectures>, groups: string[], goFocus: (path: string) => void): HTMLElement {
  const arch = d.architecture!
  const open = vs.open!
  const row = (k: string, cur: string, was?: string) =>
    [h('dt', null, k), h('dd', null, cur || '—', was !== undefined && was !== cur ? h('div', { class: 'was' }, was || '—') : null)]
  const btn = (label: string, fn: () => void) => h('button', { class: 'btn', style: 'margin: 10px 6px 0 0', onclick: fn }, label)

  if (vs.node?.startsWith('group:')) {
    const path = vs.node.slice(6)
    const info = blockInfo(arch, path)
    const was = d.parentArchitecture ? blockInfo(d.parentArchitecture, path) : null
    const members = arch.nodes.filter((n) => !n.notCalled && chainOf(n).includes(path))
    const sts = members.map((m) => diff.status.get(m.id) ?? 'same')
    const st = sts.length && sts.every((x) => x === 'added') ? 'added' : sts.some((x) => x !== 'same') ? 'changed' : 'same'
    return h(
      'div',
      { class: 'side card' },
      h('h3', null, st === 'added' ? t('e.block.added') : st === 'changed' ? t('e.block.changed') : t('e.block.title')),
      h(
        'dl',
        null,
        row(t('e.node.path'), path),
        row(t('e.node.type'), info.type, was?.type || undefined),
        info.params !== undefined ? row(t('e.node.params'), info.params.toLocaleString('en-US'), was?.params !== undefined ? was.params.toLocaleString('en-US') : undefined) : null,
        info.params ? row(t('e.node.training'), trainingText(info.params, info.trainable)) : null,
        row(t('e.block.layers'), String(members.length)),
        info.outShape ? row(t('e.node.out'), fmtShape(info.outShape)) : null
      ),
      insideList(arch, path),
      btn(t('e.block.expand'), () => { open.add(path); vs.node = null; ctx.rerender() }),
      btn(t('e.block.focus'), () => goFocus(path))
    )
  }

  const n = vs.node ? arch.nodes.find((x) => x.id === vs.node) : undefined
  if (!n) {
    return h('div', { class: 'side card' }, h('h3', null, t('e.node.title')), h('div', { class: 'muted' }, t('e.node.hint')))
  }
  const st = diff.status.get(n.id) ?? 'same'
  const prev = diff.previous.get(n.id)
  const ext = n.external
  // the innermost open block this layer is drawn in: it can fold back or be shown alone
  const chain = chainOf(n)
  const from = vs.focus ? chain.indexOf(vs.focus) + 1 : 0
  const parent = [...chain.slice(from)].reverse().find((p) => groups.includes(p) && open.has(p))
  return h(
    'div',
    { class: 'side card' },
    h('h3', null, st === 'added' ? t('e.node.added') : st === 'changed' ? t('e.node.changed') : ext ? t('e.node.external') : t('e.node.title')),
    h(
      'dl',
      null,
      row(t('e.node.path'), n.label),
      row(t('e.node.type'), n.type, prev?.type),
      ext ? row(t('e.node.lib'), ext.lib || t('e.node.libHand')) : null,
      ext?.source ? row(t('e.node.source'), ext.source) : null,
      n.kind === 'module' ? row(t('e.node.params'), n.params.toLocaleString('en-US'), prev ? prev.params.toLocaleString('en-US') : undefined) : null,
      ext && n.params ? row(t('e.node.training'), trainingText(n.params, ext.trainable ?? (ext.frozen ? 0 : n.params), ext.frozen)) : null,
      row(t('e.node.in'), fmtShape(n.inShape), prev ? fmtShape(prev.inShape) : undefined),
      row(t('e.node.out'), fmtShape(n.outShape), prev ? fmtShape(prev.outShape) : undefined),
      n.detail ? row(t('e.node.config'), n.detail, prev?.detail) : null
    ),
    ext ? h('div', { class: 'muted', style: 'margin-top: 8px; font-size: 12px' }, t('e.node.extNote')) : null,
    ext ? insideList(arch, n.label) : null,
    parent ? btn(t('e.node.collapse', { group: parent }), () => { open.delete(parent); vs.node = `group:${parent}`; ctx.rerender() }) : null,
    parent && parent !== vs.focus ? btn(t('e.node.focusBlock', { group: parent }), () => goFocus(parent)) : null
  )
}

export function stepsFlowTab(ctx: VCtx): HTMLElement {
  const d = ctx.detail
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

export function hparamsAcrossTab(ctx: VCtx): HTMLElement {
  const table = ctx.table
  if (!table.length) return h('div', { class: 'empty' }, t('e.hp.none'))
  const keys = [...new Set(table.flatMap((row) => Object.keys(row.hparams)))].sort()
  const varies = (k: string) => new Set(table.map((row) => JSON.stringify(row.hparams[k] ?? null))).size > 1
  const shown = vs.hpChangedOnly ? keys.filter(varies) : keys
  const toolbar = h(
    'div',
    { class: 'toolbar' },
    h('button', { class: `btn ${vs.hpChangedOnly ? 'on' : ''}`, onclick: () => { vs.hpChangedOnly = true; ctx.rerender() } }, t('e.hp.changedOnly', { count: keys.filter(varies).length })),
    h('button', { class: `btn ${!vs.hpChangedOnly ? 'on' : ''}`, onclick: () => { vs.hpChangedOnly = false; ctx.rerender() } }, t('e.hp.all', { count: keys.length })),
    h('span', { class: 'legend' }, h('span', null, h('span', { class: 'sw chg' }), t('e.hp.legend')))
  )
  if (!shown.length) return h('div', null, toolbar, h('div', { class: 'empty' }, t('e.hp.noChanges')))
  const head = h(
    'tr',
    null,
    h('th', null, t('e.col.item')),
    table.map((row) =>
      h('th', { class: row.id === vs.selected ? 'selcol' : '' }, h('button', { onclick: () => ctx.select(row.id), title: row.title }, row.id, h('div', { style: 'font-weight: 400' }, statusLabel(row.status))))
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
        return h('td', { class: [changed ? 'diff' : '', row.id === vs.selected ? 'selcol' : '', has ? '' : 'unset'].join(' ') }, has ? fmtValue(row.hparams[k]) : '—')
      })
    )
  )
  return h('div', null, toolbar, h('div', { class: 'tablewrap', dataset: { keep: 'hp' } }, h('table', { class: 't hp' }, h('thead', null, head), h('tbody', null, body))))
}

export function metricsTab(ctx: VCtx): HTMLElement {
  const d = ctx.detail
  const runs = d.runs.filter((r) => r.series.length)
  const media = mediaSection(ctx)
  if (!runs.length) {
    const empty = h('div', { class: 'empty' }, t('e.metrics.none1'), h('br'), t('e.metrics.none2'))
    return media ? h('div', null, media, empty) : empty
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
  if (media) out.appendChild(media)
  else out.appendChild(h('p', { class: 'muted small media-hint' }, t('e.media.hint')))
  return out
}

const MEDIA_RUNS = 6
const DATA_IMAGE = /^data:image\/(jpeg|png|gif|webp);base64,[A-Za-z0-9+/=]+$/

type MediaRun = VersionDetail['runs'][number]

/** The newest entry of `name` at or before `step` (runs log at their own steps). */
function entryAt(run: MediaRun, name: string, step: number): MediaEntry | undefined {
  let best: MediaEntry | undefined
  for (const m of run.media ?? []) {
    if (m.name !== name || typeof m.step !== 'number' || m.step > step) continue
    if (!best || m.step >= best.step) best = m
  }
  return best
}

function mediaCell(ctx: VCtx, run: MediaRun, label: string, e: MediaEntry | undefined, step: number): HTMLElement {
  if (!e) return h('div', { class: 'mcell none' }, h('div', { class: 'mhead' }, label), h('div', { class: 'mthumb' }, h('span', { class: 'muted small' }, t('e.media.none'))))
  const status = h('span', { class: 'muted small merr', role: 'status' })
  const open = async () => {
    if (!ctx.openMedia) return
    status.textContent = ''
    const err = await ctx.openMedia(e.path)
    if (err) status.textContent = t('e.media.failed', { error: err })
  }
  const video = e.kind === 'video'
  const pic = typeof e.thumbData === 'string' && DATA_IMAGE.test(e.thumbData)
    ? h('img', { src: e.thumbData, alt: `${e.name} ${e.step}`, loading: 'lazy' })
    : video ? null : h('span', { class: 'muted small' }, t('e.media.noThumb'))
  return h(
    'div',
    { class: `mcell ${video ? 'video' : ''}` },
    h('div', { class: 'mhead' }, label, e.step !== step ? h('span', { class: 'muted small' }, ` · ${t('e.media.step', { step: e.step })}`) : null),
    h('button', { class: 'mthumb', type: 'button', title: t('e.media.openTip'), onclick: () => void open(), disabled: !ctx.openMedia }, pic, video ? h('span', { class: 'play', 'aria-hidden': 'true' }, '▶') : null),
    e.caption ? h('div', { class: 'mcap small' }, e.caption) : null,
    h('div', { class: 'mrow' }, h('button', { class: 'btn small ghost', type: 'button', onclick: () => void open(), disabled: !ctx.openMedia }, t('e.media.open')), status)
  )
}

/** "Images & videos": one block per name, a step slider, the version's runs side by side. */
function mediaSection(ctx: VCtx): HTMLElement | null {
  const d = ctx.detail
  const all = d.runs.filter((r) => r.media?.length)
  if (!all.length) return null
  // the newest few, shown oldest first like the charts' legend
  const runs = [...all].sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0)).slice(0, MEDIA_RUNS).reverse()
  const names: string[] = []
  for (const r of runs) for (const m of r.media ?? []) if (!names.includes(m.name)) names.push(m.name)
  const label = (r: MediaRun) => (runs.length > 1 ? `${r.name} ${r.id.slice(-6)}` : r.name)
  const out = h('div', { class: 'media' }, h('h3', { class: 'subhead' }, t('e.media.title')))
  if (all.length > MEDIA_RUNS) out.appendChild(h('div', { class: 'note' }, t('e.media.capped', { count: all.length, max: MEDIA_RUNS })))
  for (const name of names) {
    const steps = [...new Set(runs.flatMap((r) => (r.media ?? []).filter((m) => m.name === name && typeof m.step === 'number').map((m) => m.step)))].sort((a, b) => a - b)
    if (!steps.length) continue
    const key = `${d.version.id}/${name}`
    const remembered = vs.mediaStep.get(key)
    let idx = remembered !== undefined && steps.includes(remembered) ? steps.indexOf(remembered) : steps.length - 1
    const grid = h('div', { class: 'mgrid' })
    const stepLabel = h('span', { class: 'mono small' })
    const fill = () => {
      const step = steps[idx]
      stepLabel.textContent = `${t('e.media.step', { step })} · ${t('e.media.stepOf', { i: idx + 1, n: steps.length })}`
      grid.replaceChildren(...runs.filter((r) => r.media?.some((m) => m.name === name)).map((r) => mediaCell(ctx, r, label(r), entryAt(r, name, step), step)))
    }
    const slider = steps.length > 1
      ? h('input', {
          type: 'range', min: '0', max: String(steps.length - 1), step: '1', value: String(idx), 'aria-label': `${name} step`,
          oninput: (ev: Event) => {
            idx = Number((ev.target as HTMLInputElement).value) || 0
            vs.mediaStep.set(key, steps[idx])
            fill()
          }
        })
      : null
    fill()
    // marks under the slider where previews are
    const shown = new Set(runs.flatMap((r) => (r.media ?? []).filter((m) => m.name === name && m.thumbData).map((m) => m.step)))
    const ticks = slider && shown.size
      ? h('div', { class: 'ticks', 'aria-hidden': 'true' }, steps.map((st, i) => (shown.has(st) ? h('i', { style: `left: ${(i / (steps.length - 1)) * 100}%` }) : null)))
      : null
    const slide = slider ? h('div', { class: 'mslide', title: t('e.media.ticks') }, slider, ticks) : null
    out.appendChild(h('div', { class: 'mblock' }, h('div', { class: 'mtop' }, h('h4', null, name), slide, stepLabel), grid))
  }
  out.appendChild(h('p', { class: 'muted small' }, t('e.media.note')))
  return out
}

