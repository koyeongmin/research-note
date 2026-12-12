// The dashboard: Orca opens .rnote/dashboard.rnote in this editor. The file's text is not used;
// everything comes from the plugin's worker, which reads the project's .rnote/ records and
// posts `history.changed` when an agent, the CLI or a training run writes.
import '../src/protocol'
import { fmtDate, fmtMetrics, fmtNumber, fmtParams, fmtShape, fmtValue, RUN_STATUS_LABEL, STATUS_LABEL } from '../src/format'
import { detailOf, hparamTableOf, parseBundle, summarize, type Bundle } from '../src/derive'
import type { FlowStep, Json, VersionDetail, VersionStatus, VersionSummary } from '../src/model'
import { lineChart, seriesOf, xKey, type Series } from './charts'
import { h, type Child } from './dom'
import { buildView, collapsibleGroups, diffArchitectures, layout, renderGraph, type Placed } from './graph'
import { css } from './style'

type Tab = 'overview' | 'arch' | 'flow' | 'hparams' | 'metrics'
const TABS: [Tab, string][] = [
  ['overview', '개요'],
  ['arch', '신경망 구조'],
  ['flow', '데이터 흐름'],
  ['hparams', '하이퍼파라미터'],
  ['metrics', '학습 지표']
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
  return h('span', { class: `status ${st}` }, STATUS_LABEL[st])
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
  return h('div', { class: `d ${cls}` }, `${d > 0 ? '+' : '−'}${fmt(Math.abs(d))} vs 이전`)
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
      stat('파라미터', fmtParams(d.architecture.totalParams), delta(d.architecture.totalParams, d.parentArchitecture?.totalParams, fmtParams))
    )
  }
  for (const [k, val] of Object.entries(summary?.metrics ?? {}).slice(0, 4)) {
    if (typeof val !== 'number') continue
    const prev = parentSummary?.metrics[k]
    stats.appendChild(stat(k, fmtNumber(val), delta(val, typeof prev === 'number' ? prev : undefined, fmtNumber, higherIsBetter(k))))
  }
  stats.appendChild(stat('바뀐 하이퍼파라미터', String(summary?.hparamChanges.length ?? 0)))
  stats.appendChild(stat('학습 실행', String(d.runs.length)))
  out.appendChild(stats)

  const notes = h('div', { class: 'grid', style: 'margin-top: 12px' })
  if (v.idea) notes.appendChild(card('아이디어 · 가설', h('p', null, v.idea)))
  if (v.summary) notes.appendChild(card('변경 요약', h('p', null, v.summary)))
  notes.appendChild(card('결과 · 다음 단계', v.result ? h('p', null, v.result) : h('p', { class: 'muted' }, '아직 적힌 결과가 없어요.')))
  out.appendChild(notes)

  if (v.changes.length) {
    out.appendChild(
      section(
        `변경 내용 (${v.changes.length})`,
        h('div', { class: 'card' }, h('ul', { class: 'changes' }, v.changes.map((c) => h('li', null, c.file ? h('span', { class: 'file' }, c.file) : null, c.what))))
      )
    )
  }

  if (summary?.hparamChanges.length) {
    out.appendChild(
      section(
        `하이퍼파라미터 변화 (${v.parent} → ${v.id})`,
        h(
          'div',
          { class: 'tablewrap' },
          h(
            'table',
            { class: 't' },
            h('thead', null, h('tr', null, h('th', null, '항목'), h('th', null, '이전'), h('th', null, '지금'))),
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
        '학습 실행',
        h(
          'div',
          { class: 'tablewrap' },
          h(
            'table',
            { class: 't' },
            h('thead', null, h('tr', null, h('th', null, '실행'), h('th', null, '상태'), h('th', null, '시작'), h('th', null, '결과'))),
            h(
              'tbody',
              null,
              d.runs.map((r) =>
                h(
                  'tr',
                  null,
                  h('td', { class: 'mono' }, r.name, h('div', { class: 'muted', style: 'font-size: 11px' }, r.id)),
                  h('td', null, h('span', { class: `status ${r.status === 'finished' ? 'success' : r.status === 'failed' ? 'failed' : r.status === 'running' ? 'running' : ''}` }, RUN_STATUS_LABEL[r.status] ?? r.status)),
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
        '코드 변경 (git)',
        h(
          'div',
          { class: 'card' },
          h(
            'div',
            { class: 'muted', style: 'margin-bottom: 6px' },
            git.branch ? `${git.branch} · ` : '',
            git.commit ? `commit ${git.commit.slice(0, 8)}` : '',
            git.dirty ? ' · 커밋 안 된 변경 있음' : ''
          ),
          git.diffStat ? h('pre', null, git.diffStat) : h('div', { class: 'muted' }, '이전 버전과 코드 차이가 없어요.'),
          git.untrackedFiles?.length ? h('div', { class: 'muted', style: 'margin-top: 6px' }, `새 파일: ${git.untrackedFiles.join(', ')}`) : null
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
        '이 버전에는 신경망 구조가 기록되지 않았어요.',
        h('br'),
        '학습 코드에서 rnote.log(model, example_input=x, ...)를 부르면 실제 구조가 자동으로 기록돼요.'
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
  stats.appendChild(stat('모델', arch.modelClass ?? '—'))
  stats.appendChild(stat('전체 파라미터', fmtParams(arch.totalParams), delta(arch.totalParams, d.parentArchitecture?.totalParams, fmtParams)))
  if (arch.trainableParams !== undefined && arch.trainableParams !== arch.totalParams) stats.appendChild(stat('학습 파라미터', fmtParams(arch.trainableParams)))
  stats.appendChild(stat('입력', fmtShape(arch.inputShape) || '—'))
  if (prev) {
    const counts = { added: 0, changed: 0 }
    for (const st of diff.status.values()) if (st !== 'same') counts[st]++
    stats.appendChild(stat(`${d.version.parent} 대비`, `+${counts.added} ~${counts.changed} −${diff.removed.length}`))
  }
  out.appendChild(stats)

  if (d.architectureSource === 'version') out.appendChild(h('div', { class: 'note' }, '에이전트가 적은 구조예요. 학습 코드의 rnote.log()로 기록하면 실제 모델에서 추출한 구조로 바뀌어요.'))
  if (arch.approximate) {
    out.appendChild(
      h('div', { class: 'note warn' }, '이 모델은 torch.fx로 추적되지 않아 층을 실행 순서대로 이었어요. 분기·잔차 연결은 표시되지 않을 수 있어요.', arch.traceError ? h('div', { class: 'muted mono' }, arch.traceError) : null)
    )
  }
  if (arch.truncated) out.appendChild(h('div', { class: 'note warn' }, `노드가 ${arch.truncated}개라 앞의 ${arch.nodes.length}개만 저장됐어요.`))

  const toolbar = h('div', { class: 'toolbar' })
  if (groups.length) {
    toolbar.append(
      h('button', { class: `btn ${collapsed.size === groups.length ? 'on' : ''}`, onclick: () => { ui.collapsed = new Set(groups); render() } }, '블록 단위'),
      h('button', { class: `btn ${collapsed.size === 0 ? 'on' : ''}`, onclick: () => { ui.collapsed = new Set(); render() } }, '전체 층')
    )
  }
  if (d.parentArchitecture) {
    toolbar.appendChild(h('button', { class: `btn ${ui.showDiff ? 'on' : ''}`, onclick: () => { ui.showDiff = !ui.showDiff; render() } }, `${d.version.parent}와 비교`))
  }
  if (prev) {
    toolbar.appendChild(
      h('span', { class: 'legend' }, h('span', null, h('span', { class: 'sw add' }), '추가'), h('span', null, h('span', { class: 'sw chg' }), '변경'), h('span', null, h('span', { class: 'sw del' }), '제거'))
    )
  }
  if (groups.length) toolbar.appendChild(h('span', { class: 'muted', style: 'font-size: 12px' }, '▸ 블록을 누르면 펼쳐져요'))
  out.appendChild(toolbar)

  if (diff.removed.length) {
    out.appendChild(
      h('div', { class: 'note', style: 'border: 1px dashed var(--del); background: var(--del-bg)' }, `제거된 층 (${diff.removed.length}): `, diff.removed.slice(0, 30).map((n) => h('span', { class: 'file' }, n.kind === 'op' ? `${n.scope || n.group || '최상위'} 안의 ${n.type}` : `${n.label} (${n.type})`)))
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
  if (notCalled.length) out.appendChild(h('div', { class: 'note', style: 'margin-top: 10px' }, `정의됐지만 예시 입력에서 실행되지 않은 층: ${notCalled.map((n) => n.label).join(', ')}`))
  if (arch.repr) out.appendChild(h('details', null, h('summary', null, 'PyTorch print(model) 보기'), h('div', { class: 'card' }, h('pre', null, arch.repr))))
  return out
}

function nodePanel(d: VersionDetail, diff: ReturnType<typeof diffArchitectures>, collapsed: Set<string>): HTMLElement {
  const arch = d.architecture!
  const n = ui.node ? arch.nodes.find((x) => x.id === ui.node) : undefined
  if (!n) {
    return h('div', { class: 'side card' }, h('h3', null, '층 정보'), h('div', { class: 'muted' }, '구조도에서 층을 누르면 자세한 정보가 여기에 나와요.'))
  }
  const st = diff.status.get(n.id) ?? 'same'
  const prev = diff.previous.get(n.id)
  const row = (k: string, cur: string, was?: string) =>
    [h('dt', null, k), h('dd', null, cur || '—', was !== undefined && was !== cur ? h('div', { class: 'was' }, was || '—') : null)]
  return h(
    'div',
    { class: 'side card' },
    h('h3', null, st === 'added' ? '층 정보 · 새로 추가' : st === 'changed' ? '층 정보 · 변경됨' : '층 정보'),
    h(
      'dl',
      null,
      row('경로', n.label),
      row('종류', n.type, prev?.type),
      n.kind === 'module' ? row('파라미터', n.params.toLocaleString('en-US'), prev ? prev.params.toLocaleString('en-US') : undefined) : null,
      row('입력 모양', fmtShape(n.inShape), prev ? fmtShape(prev.inShape) : undefined),
      row('출력 모양', fmtShape(n.outShape), prev ? fmtShape(prev.outShape) : undefined),
      n.detail ? row('설정', n.detail, prev?.detail) : null
    ),
    n.group && !collapsed.has(n.group) && collapsibleGroups(arch).includes(n.group)
      ? h('button', { class: 'btn', style: 'margin-top: 10px', onclick: () => { collapsed.add(n.group); ui.node = null; render() } }, `${n.group} 블록 접기`)
      : null
  )
}

function flow(d: VersionDetail): HTMLElement {
  const steps = d.dataflow
  if (!steps.length) {
    return h('div', { class: 'empty' }, '데이터 흐름이 기록되지 않았어요.', h('br'), '에이전트가 rnote.py new --flow "단계: 설명"으로 적거나, rnote.log(dataloader=...)에서 자동으로 채워져요.')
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
          h('div', { class: 'lbl' }, st.label, st.kind ? h('span', { class: 'kind' }, st.kind) : null, status === 'added' ? h('span', { class: 'kind' }, '· 새 단계') : status === 'changed' ? h('span', { class: 'kind' }, '· 바뀜') : null),
          st.detail ? h('div', { class: 'det' }, st.detail) : null,
          status === 'changed' && p?.detail ? h('div', { class: 'was' }, p.detail) : null,
          st.shape !== undefined ? h('div', { class: 'det mono' }, fmtShape(st.shape as Json) || fmtValue(st.shape as Json)) : null
        )
      )
    )
  })
  const out = h('div', null, box)
  if (removed.length) out.appendChild(h('div', { class: 'note', style: 'margin-top: 12px; max-width: 640px' }, `${d.version.parent}에서 빠진 단계: ${removed.map((r) => r.label).join(', ')}`))
  return out
}

function hparams(): HTMLElement {
  const table = ui.data?.table ?? []
  if (!table.length) return h('div', { class: 'empty' }, '버전이 없어요.')
  const keys = [...new Set(table.flatMap((t) => Object.keys(t.hparams)))].sort()
  const varies = (k: string) => new Set(table.map((t) => JSON.stringify(t.hparams[k] ?? null))).size > 1
  const shown = ui.hpChangedOnly ? keys.filter(varies) : keys
  const toolbar = h(
    'div',
    { class: 'toolbar' },
    h('button', { class: `btn ${ui.hpChangedOnly ? 'on' : ''}`, onclick: () => { ui.hpChangedOnly = true; render() } }, `바뀐 항목만 (${keys.filter(varies).length})`),
    h('button', { class: `btn ${!ui.hpChangedOnly ? 'on' : ''}`, onclick: () => { ui.hpChangedOnly = false; render() } }, `전체 (${keys.length})`),
    h('span', { class: 'legend' }, h('span', null, h('span', { class: 'sw chg' }), '바로 앞 버전과 다른 값'))
  )
  if (!shown.length) return h('div', null, toolbar, h('div', { class: 'empty' }, '버전 사이에 바뀐 하이퍼파라미터가 없어요.'))
  const head = h(
    'tr',
    null,
    h('th', null, '항목'),
    table.map((t) =>
      h('th', { class: t.id === ui.selected ? 'selcol' : '' }, h('button', { onclick: () => select(t.id), title: t.title }, t.id, h('div', { style: 'font-weight: 400' }, STATUS_LABEL[t.status])))
    )
  )
  const body = shown.map((k) =>
    h(
      'tr',
      null,
      h('td', null, k),
      table.map((t, i) => {
        const has = k in t.hparams
        const changed = i > 0 && JSON.stringify(t.hparams[k] ?? null) !== JSON.stringify(table[i - 1].hparams[k] ?? null)
        return h('td', { class: [changed ? 'diff' : '', t.id === ui.selected ? 'selcol' : '', has ? '' : 'unset'].join(' ') }, has ? fmtValue(t.hparams[k]) : '—')
      })
    )
  )
  return h('div', null, toolbar, h('div', { class: 'tablewrap', dataset: { keep: 'hp' } }, h('table', { class: 't hp' }, h('thead', null, head), h('tbody', null, body))))
}

function metrics(d: VersionDetail): HTMLElement {
  const runs = d.runs.filter((r) => r.series.length)
  if (!runs.length) {
    return h('div', { class: 'empty' }, '이 버전에는 기록된 학습 지표가 없어요.', h('br'), '학습 루프에서 run.log(epoch=..., loss=..., val_acc=...)를 부르면 곡선이 그려져요.')
  }
  const ref = [...d.parentRuns].reverse().find((r) => r.series.length)
  const keys = [...new Set(runs.flatMap((r) => r.metricKeys))].filter((k) => k !== 'step' && k !== 'epoch')
  const xk = xKey(runs[0].series)
  const xLabel = xk === 'step' ? 'step' : xk === 'epoch' ? 'epoch' : '기록 순서'
  const charts = h('div', { class: 'charts' })
  for (const k of keys) {
    const series: Series[] = runs.map((r, i) => ({ name: runs.length > 1 ? r.name + ' ' + r.id.slice(-6) : r.name, colorVar: SERIES_VARS[i % SERIES_VARS.length], points: seriesOf(r.series, k) }))
    if (runs.length > SERIES_VARS.length) series.splice(SERIES_VARS.length)
    if (ref && ref.metricKeys.includes(k)) series.push({ name: `${d.version.parent} (이전 버전)`, colorVar: '--ref', dashed: true, points: seriesOf(ref.series, k) })
    charts.appendChild(lineChart(k, series, xLabel))
  }
  const out = h('div')
  if (runs.length > SERIES_VARS.length) out.appendChild(h('div', { class: 'note' }, `실행이 ${runs.length}개라 처음 ${SERIES_VARS.length}개만 그렸어요.`))
  out.appendChild(charts)
  return out
}

// ------------------------------------------------------------------ frame

function sidebar(): HTMLElement {
  const vs = [...versions()].reverse()
  return h(
    'aside',
    { class: 'versions', dataset: { keep: 'versions' } },
    h('h2', null, `버전 ${vs.length}`),
    vs.map((v) =>
      h(
        'button',
        { class: `vitem ${v.id === ui.selected ? 'sel' : ''}`, onclick: () => select(v.id) },
        h('div', { class: 't' }, h('span', { class: 'id' }, v.id), h('span', { class: 'title' }, v.title)),
        h('div', { class: 'm' }, `${v.running ? '학습 중' : STATUS_LABEL[v.status]}${fmtMetrics(v.metrics, 2) ? ' · ' + fmtMetrics(v.metrics, 2) : ''}`)
      )
    )
  )
}

function emptyPage(title: string, body: string): HTMLElement {
  return h('div', { class: 'content' }, h('div', { class: 'empty' }, h('div', { style: 'font-weight: 600; margin-bottom: 4px' }, title), body))
}

function page(): HTMLElement {
  if (ui.doc === 'loading') return emptyPage('불러오는 중…', '')
  if (ui.doc === 'empty' || !ui.data) {
    return emptyPage(
      '이 파일에 아직 기록 묶음이 없어요',
      '프로젝트 폴더에서 python .rnote/rnote.py bundle 을 실행하거나, 사이드바 "연구노트" 패널에서 기록을 시작해 주세요.'
    )
  }
  const st = { versions: ui.data.summaries }
  if (!st.versions.length || !ui.detail) {
    return emptyPage('첫 버전을 기다리는 중', '에이전트가 python .rnote/rnote.py new ...로 기록하거나 학습 코드에서 rnote.log(...)를 부르면 여기에 나타나요.')
  }
  const d = ui.detail
  const v = d.version
  const summary = st.versions.find((x) => x.id === v.id)
  const head = h(
    'div',
    { class: 'head' },
    h(
      'select',
      { class: 'vselect', 'aria-label': '버전', onchange: (e: Event) => select((e.target as HTMLSelectElement).value) },
      [...st.versions].reverse().map((x) => h('option', { value: x.id, selected: x.id === ui.selected }, `${x.id} · ${x.title}`))
    ),
    h('div', { class: 'row1' }, h('h1', null, `${v.id} · ${v.title}`), statusChip(v.status, summary?.running)),
    h(
      'div',
      { class: 'sub' },
      `${v.author} · ${fmtDate(v.createdAt)}`,
      v.parent ? [' · 이전 버전 ', h('button', { onclick: () => select(v.parent) }, v.parent)] : ' · 첫 버전',
      v.tags.length ? ` · ${v.tags.join(', ')}` : ''
    ),
    ui.error ? h('div', { class: 'note warn', style: 'margin-top: 8px' }, ui.error) : null
  )
  const tabs = h(
    'nav',
    { class: 'tabs', role: 'tablist' },
    TABS.map(([id, label]) => h('button', { class: ui.tab === id ? 'on' : '', role: 'tab', 'aria-selected': ui.tab === id ? 'true' : 'false', onclick: () => { ui.tab = id; render() } }, label))
  )
  const body =
    ui.tab === 'overview' ? overview(d) : ui.tab === 'arch' ? architecture(d) : ui.tab === 'flow' ? flow(d) : ui.tab === 'hparams' ? hparams() : metrics(d)
  return h('main', { dataset: { keep: 'main' } }, head, tabs, h('div', { class: 'content' }, body))
}

function render(): void {
  // keep scroll positions of the panes we rebuild
  const scroll = new Map<string, [number, number]>()
  app.querySelectorAll<HTMLElement>('[data-keep]').forEach((el) => scroll.set(el.dataset.keep!, [el.scrollLeft, el.scrollTop]))
  const showSidebar = ui.doc === 'ok' && versions().length > 0
  app.className = showSidebar ? 'app' : ''
  app.replaceChildren(...(showSidebar ? [sidebar(), page()] : [page()]))
  app.querySelectorAll<HTMLElement>('[data-keep]').forEach((el) => {
    const at = scroll.get(el.dataset.keep!)
    if (at) [el.scrollLeft, el.scrollTop] = at
  })
}

async function boot(): Promise<void> {
  document.head.appendChild(h('style', null, css))
  document.title = '연구노트 대시보드'
  document.body.appendChild(app)
  render()
  try {
    ui.selected = (await orca.plugin.request('dashboard.selected')).id
  } catch {
    // no worker answer: start at the newest version
  }
  orca.plugin.on('dashboard.select', ({ id }) => select(id))
  if (!orca.document) {
    ui.error = '이 화면은 Orca 에디터 안에서만 열 수 있어요.'
    ui.doc = 'empty'
    render()
    return
  }
  // replays the current file, then every change Orca sees on disk (local or remote)
  orca.document.onDidChange((doc) => applyDocument(doc.content.kind === 'text' ? doc.content.text : ''))
}

void boot()
