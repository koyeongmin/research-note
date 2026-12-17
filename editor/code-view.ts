// The version's code tab: the files on the left (changed ones first), the picked one's lines on the
// right, added and removed lines coloured. Text only ever goes in as text nodes (dom.ts).
import { fileLines, fmtBytes, patchLines, type CodeFile, type CodeLine, type CodeView } from '../src/code'
import { t, type MessageKey } from '../src/i18n'
import { h, type Child } from './dom'

const MARK = { changed: 'M', added: 'A', removed: 'D', same: '' } as const
const ORDER = { changed: 0, added: 1, removed: 2, same: 3 } as const

export type CodePick = { file: string; whole: boolean; all: boolean }

function lineRow(l: CodeLine): HTMLElement {
  if (l.kind === 'gap') return h('div', { class: 'cl gap' }, h('span', { class: 'cn' }), h('span', { class: 'cn' }), h('code', null, `⋯ ${l.text}`))
  const sign = l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '
  return h('div', { class: `cl ${l.kind}` }, h('span', { class: 'cn' }, l.old ?? ''), h('span', { class: 'cn' }, l.now ?? ''), h('code', null, `${sign} ${l.text}`))
}

export function codeView(view: CodeView, pick: CodePick, onPick: (p: Partial<CodePick>) => void): HTMLElement {
  const sorted = [...view.files].sort((a, b) => ORDER[a.status] - ORDER[b.status] || (a.path < b.path ? -1 : 1))
  const changed = sorted.filter((f) => f.status !== 'same')
  // with changes to show, the rest stay folded until asked for
  const shown = changed.length && !pick.all ? changed : sorted
  const file: CodeFile | undefined = sorted.find((f) => f.path === pick.file) ?? shown[0]
  const list = h(
    'div',
    { class: 'cfiles', dataset: { scroll: 'cfiles' } },
    view.base && !changed.length ? h('p', { class: 'muted small' }, t('h.code.noChange', { base: view.base })) : null,
    shown.map((f) =>
      h(
        'button',
        { type: 'button', class: `cfile ${f === file ? 'on' : ''}`, title: f.path, onclick: () => onPick({ file: f.path }) },
        h('span', { class: `cmark ${f.status}`, title: f.status === 'same' ? '' : t(`h.code.${f.status}` as MessageKey) }, MARK[f.status]),
        h('span', { class: 'cpath' }, f.path)
      )
    ),
    changed.length && changed.length < sorted.length
      ? h('button', { type: 'button', class: 'btn small ghost', onclick: () => onPick({ all: !pick.all }) }, pick.all ? t('h.code.onlyChanged') : t('h.code.allFiles', { count: sorted.length }))
      : null,
    view.more ? h('p', { class: 'muted small' }, t('h.code.more', { count: view.more })) : null
  )
  let body: Child
  if (!file) body = h('p', { class: 'muted' }, t('h.code.empty'))
  else if (file.text === undefined) body = h('p', { class: 'muted cwhy' }, t(`h.code.why.${file.why ?? 'cut'}` as MessageKey, { size: fmtBytes(file.size) }))
  else {
    const part = file.status === 'changed' && !!file.patch && !pick.whole
    body = h('div', { class: 'clines', dataset: { scroll: 'clines' } }, h('div', { class: 'cbody' }, (part ? patchLines(file.patch!) : fileLines(file)).map(lineRow)))
  }
  return h(
    'div',
    { class: 'codeview' },
    list,
    h(
      'div',
      { class: 'cmain' },
      file
        ? h(
            'div',
            { class: 'chead' },
            h('span', { class: 'mono cname' }, file.path),
            h('span', { class: 'muted small' }, fmtBytes(file.size)),
            h('span', { class: 'grow' }),
            file.status === 'changed' && file.patch
              ? h(
                  'div',
                  { class: 'seg2' },
                  [false, true].map((w) => h('button', { type: 'button', class: pick.whole === w ? 'on' : '', 'aria-pressed': pick.whole === w ? 'true' : 'false', onclick: () => onPick({ whole: w }) }, t(w ? 'h.code.whole' : 'h.code.changes')))
                )
              : null
          )
        : null,
      body
    )
  )
}

export const codeCss = `
.codebar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
.codebar .grow { flex: 1; }
.codebar label { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--muted-fg); }
.codebar select { width: auto; max-width: 260px; }
.codebar + p { margin: 0 0 10px; }
.codeview { display: grid; grid-template-columns: minmax(150px, 220px) minmax(0, 1fr); gap: 12px; }
.codeview .cfiles { display: flex; flex-direction: column; gap: 2px; max-height: 560px; overflow: auto; }
.codeview .cfile { display: flex; gap: 6px; align-items: baseline; text-align: left; border: 0; background: none; color: inherit; font: inherit; font-size: 12px; padding: 4px 6px; border-radius: 6px; cursor: pointer; }
.codeview .cfile:hover { background: var(--muted); }
.codeview .cfile.on { background: var(--muted); font-weight: 600; }
.codeview .cpath { min-width: 0; overflow-wrap: anywhere; }
.codeview .cmark { flex: 0 0 12px; font-weight: 700; font-size: 11px; }
.codeview .cmark.changed { color: var(--chg); } .codeview .cmark.added { color: var(--add); } .codeview .cmark.removed { color: var(--del); }
.codeview .cmain { min-width: 0; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
.codeview .chead { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-bottom: 1px solid var(--border); }
.codeview .chead .grow { flex: 1; } .codeview .cname { font-size: 12px; overflow-wrap: anywhere; }
.codeview .cwhy { padding: 14px; }
.codeview .clines { max-height: 520px; overflow: auto; font: 12px/1.55 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.codeview .cbody { width: max-content; min-width: 100%; }
.codeview .cl { display: flex; }
.codeview .cl code { white-space: pre; tab-size: 4; padding-right: 12px; font: inherit; background: none; }
.codeview .cn { flex: 0 0 38px; text-align: right; padding-right: 8px; color: var(--muted-fg); opacity: .7; user-select: none; }
.codeview .cl.add { background: var(--add-bg); } .codeview .cl.del { background: var(--del-bg); }
.codeview .cl.gap { color: var(--muted-fg); background: var(--muted); }
.outs { margin: 6px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; }
.outs li { font-size: 12px; } .outs .ofiles { color: var(--muted-fg); overflow-wrap: anywhere; }
@media (max-width: 900px) { .codeview { grid-template-columns: 1fr; } .codeview .cfiles { max-height: 180px; } }
`
