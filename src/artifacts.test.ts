// Figures and tables made from the records: what the note keeps of them, the only arguments a
// request can turn into, when one is out of date, the PC asking the server helper for one, and
// rnote.py making tables (and refusing figures without matplotlib) into the paper folder.
import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { artifactArgs, artifactStale, artifactUse, cleanSpec, normArtifacts, type Artifact } from './artifacts'
import { makeProject } from './fixtures'
import { helperPass, resetHelperState } from './helper'
import { emptyHub, encodeHub, HELPER_PROTOCOL, mergeHub, normalizeHub } from './hub'
import { buildPrompt } from './prompts'
import { findTask } from './skill-tasks'
import { stageSkill } from './skills'
import * as store from './store'
import { PLUGIN_VERSION } from './version'

const art = (id: string, extra: Partial<Artifact> = {}): Record<string, unknown> => ({
  id,
  kind: id.startsWith('f') ? 'curves' : 'results',
  file: `paper/${id.startsWith('f') ? 'figures' : 'tables'}/auto/${id}.${id.startsWith('f') ? 'pdf' : 'tex'}`,
  versions: ['v001'],
  basis: ['r1'],
  ...extra
})

test('the note keeps artifacts with a valid id, kind and file, once each', () => {
  const list = normArtifacts([
    art('f-abc123', { title: 'curves', thumb: 'iVBORw0KGgo=', metrics: ['val_acc', 'bad metric!'] }),
    art('f-abc123'),
    art('t-000001', { rows: [['Version', 'acc'], ['v001', '0.9']], thumb: 'iVBORw0KGgo=' }),
    { ...art('t-000002'), kind: 'curves' }, // a table id for a figure
    { ...art('f-000003'), file: 'paper/figures/auto/../../.ssh/f-000003.pdf' },
    { ...art('f-000004'), file: '.rnote/figures/auto/f-000004.pdf' },
    { ...art('f-000005'), thumb: 'not base64 <script>' },
    { id: 'x-1', kind: 'curves' }
  ])
  assert.deepEqual(list.map((a) => a.id), ['f-abc123', 't-000001', 'f-000003', 'f-000004', 'f-000005'])
  assert.deepEqual(list[0].metrics, ['val_acc'])
  assert.equal(list[0].thumb, 'iVBORw0KGgo=')
  assert.equal(list[1].thumb, '', 'a table keeps no picture')
  assert.deepEqual(list[1].rows, [['Version', 'acc'], ['v001', '0.9']])
  assert.equal(list[2].file, '', 'a path climbing out is dropped')
  assert.equal(list[3].file, '')
  assert.equal(list[4].thumb, '')
  // through the file and back, and a paper section's figs
  const hub = emptyHub('t0')
  hub.artifacts = list
  hub.paper.sections = [{ id: 'exp', title: 'Experiments', status: 'todo', note: '', points: [], refs: [], figs: ['f-abc123', 'bad', 'f-abc123'] }]
  const back = normalizeHub(encodeHub(hub))
  assert.deepEqual(back.artifacts, list)
  assert.deepEqual(back.paper.sections[0].figs, ['f-abc123'])
})

test('a request becomes only these rnote.py arguments', () => {
  assert.deepEqual(artifactArgs({ kind: 'curves', versions: ['v001', 'v002'], metrics: ['val_acc', 'train_loss'], title: '-rf; rm\nx' }), [
    'figure', 'curves', '--versions=v001,v002', '--metric=val_acc', '--metric=train_loss', '--title=-rf; rm x'
  ])
  assert.deepEqual(artifactArgs({ kind: 'hparams', versions: [], metrics: [], id: 't-00aa11' }), ['table', 'hparams', '--id=t-00aa11'])
  for (const bad of [
    { kind: 'shell', versions: [], metrics: [] },
    { kind: 'curves', versions: ['v1; ls'], metrics: [] },
    { kind: 'curves', versions: [], metrics: ['--id'] },
    { kind: 'samples', versions: [], metrics: [] }, // which pictures?
    { kind: 'samples', versions: [], metrics: [], name: '../x' },
    { kind: 'results', versions: [], metrics: [], id: '../../x' },
    { kind: 'results', versions: Array.from({ length: 13 }, (_, i) => `v${i + 1}`), metrics: [] }
  ]) assert.equal(cleanSpec(bad), null, JSON.stringify(bad))
  assert.throws(() => artifactArgs({ kind: 'samples', versions: [], metrics: [] }))
})

test('an artifact is out of date when its versions gain or lose a finished run', () => {
  const a = normArtifacts([art('f-abc123', { versions: ['v001', 'v002'], basis: ['r1', 'r2'] })])[0]
  const runs = [
    { id: 'r1', version: 'v001', status: 'finished' },
    { id: 'r2', version: 'v002', status: 'finished' },
    { id: 'r3', version: 'v003', status: 'finished' },
    { id: 'r4', version: 'v002', status: 'running' }
  ]
  assert.equal(artifactStale(a, runs), false)
  assert.equal(artifactStale(a, [...runs, { id: 'r5', version: 'v001', status: 'finished' }]), true)
  assert.equal(artifactStale(a, runs.slice(1)), true)
  assert.equal(artifactUse(a), '\\includegraphics[width=\\linewidth]{figures/auto/f-abc123.pdf}')
  assert.equal(artifactUse({ id: 't-abc123', kind: 'results' }), '\\input{tables/auto/t-abc123.tex}')
})

test('artifacts merge by id: the agent remakes one while the person takes another out', () => {
  const base = emptyHub('t0')
  base.artifacts = normArtifacts([art('f-000001'), art('t-000002')])
  const outside = normalizeHub(encodeHub(base))
  outside.artifacts[0] = { ...outside.artifacts[0], basis: ['r1', 'r9'] }
  const mine = normalizeHub(encodeHub(base))
  mine.artifacts = mine.artifacts.filter((a) => a.id !== 't-000002')
  const merged = mergeHub(base, outside, mine)
  assert.deepEqual(merged.artifacts.map((a) => [a.id, a.basis.join(',')]), [['f-000001', 'r1,r9']])
})

test('requests and buttons tell the agent to make figures from the records and use them', () => {
  const hub = emptyHub('t0')
  for (const lang of ['ko', 'en'] as const) {
    const p = buildPrompt({ kind: 'chat' }, hub, 'claude', lang)
    assert.ok(p.includes('rnote.py figure') && p.includes('artifacts --refresh') && p.includes('\\includegraphics'), lang)
    const figs = findTask(stageSkill({}, 'analysis', lang), lang, 'figures')
    assert.equal(figs?.mode, 'chat')
    assert.ok(figs?.body.includes('table results') && figs.body.includes('"figs"'))
    assert.ok(findTask(stageSkill({}, 'paper', lang), lang, 'paper-draft')?.body.includes('artifacts --refresh'))
  }
})

const py = (root: string, ...args: string[]): Promise<{ out: string; code: number }> =>
  new Promise((resolve) => {
    // the system python: tables need nothing; figures need matplotlib, which it may lack
    execFile('python3', ['.rnote/rnote.py', ...args], { cwd: root, timeout: 60000, env: { ...process.env, RNOTE_LANG: 'en', LANG: 'C' } }, (err, stdout, stderr) => {
      resolve({ out: stdout + stderr, code: err ? ((err as { code?: number }).code ?? 1) : 0 })
    })
  })

async function trainedProject(): Promise<string> {
  const root = await makeProject()
  await store.setup(root, { agentFiles: false })
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(emptyHub('t0')))
  // v002's run finished too, with two seeds
  const r2 = JSON.parse(await fs.readFile(join(root, '.rnote/runs/r2.json'), 'utf8'))
  for (const [id, acc] of [['r2', 0.7], ['r3', 0.72]] as const) {
    await fs.writeFile(join(root, `.rnote/runs/${id}.json`), JSON.stringify({ ...r2, id, status: 'finished', final: { val_acc: acc }, hparams: { 'optim.lr': 0.0003, epochs: 3, seed: id === 'r2' ? 0 : 1 }, metrics: [{ t: 1, step: 0, val_acc: 0.55 }, { t: 2, step: 1, val_acc: acc }] }))
  }
  return root
}

test('rnote.py makes tables into the paper folder, lists them, and puts them in sections', async () => {
  const root = await trainedProject()
  let r = await py(root, 'table', 'results', '--versions', 'v001,v002', '--metric', 'val_acc', '--title', 'Main results')
  assert.equal(r.code, 0, r.out)
  const id = /t-[0-9a-f]{6}/.exec(r.out)![0]
  const tex = await fs.readFile(join(root, `paper/tables/auto/${id}.tex`), 'utf8')
  assert.match(tex, /\\begin\{tabular\}\{lcc\}/)
  assert.match(tex, /v002 & \\textbf\{0\.710 \$\\pm\$ 0\.014\} & 2 \\\\/)
  assert.ok(!/기준/.test(tex), 'the LaTeX keeps to version ids')
  let hub = (await store.readHub(root))!
  const a = hub.artifacts.find((x) => x.id === id)!
  assert.deepEqual([a.kind, a.title, a.versions, a.basis], ['results', 'Main results', ['v001', 'v002'], ['r1', 'r2', 'r3']])
  assert.deepEqual(a.rows[0], ['Version', 'val_acc', 'n'])
  assert.match(a.rows[2][0], /^v002 SE/)

  r = await py(root, 'table', 'hparams', '--versions', 'v001,v002')
  assert.equal(r.code, 0, r.out)
  // figures without matplotlib say what to install; with it, a PDF and a preview
  r = await py(root, 'figure', 'curves', '--metric', 'val_acc')
  if (r.code !== 0) assert.match(r.out, /pip install matplotlib/)
  else assert.ok((await store.readHub(root))!.artifacts.some((x) => x.kind === 'curves' && x.thumb && x.file.endsWith('.pdf')))

  // sections take only artifacts that exist
  assert.notEqual((await py(root, 'paper', '--section', '{"id": "exp", "title": "Experiments", "figs": ["t-ffffff"]}')).code, 0)
  r = await py(root, 'paper', '--section', JSON.stringify({ id: 'exp', title: 'Experiments', figs: [id] }))
  assert.equal(r.code, 0, r.out)
  r = await py(root, 'paper')
  assert.ok(r.out.includes(`[artifact] ${id}`) && r.out.includes(`\\input{tables/auto/${id}.tex}`), r.out)

  // a new finished run makes it out of date; --refresh remakes it
  const r1 = JSON.parse(await fs.readFile(join(root, '.rnote/runs/r1.json'), 'utf8'))
  await fs.writeFile(join(root, '.rnote/runs/r9.json'), JSON.stringify({ ...r1, id: 'r9', final: { val_acc: 0.62 } }))
  assert.match((await py(root, 'artifacts')).out, new RegExp(`${id}.*new runs`))
  r = await py(root, 'artifacts', '--refresh')
  assert.match(r.out, new RegExp(`Remade ${id}`))
  hub = (await store.readHub(root))!
  assert.deepEqual(hub.artifacts.find((x) => x.id === id)!.basis, ['r1', 'r2', 'r3', 'r9'])

  // taken out: from the note and its sections; the file stays
  r = await py(root, 'artifacts', '--remove', id)
  assert.equal(r.code, 0, r.out)
  hub = (await store.readHub(root))!
  assert.ok(!hub.artifacts.some((x) => x.id === id))
  assert.deepEqual(hub.paper.sections[0].figs ?? [], [])
  await fs.access(join(root, `paper/tables/auto/${id}.tex`))
})

test('the PC asks the server helper for a table; a bad spec never runs', async () => {
  resetHelperState()
  const root = await trainedProject()
  const NOW = Date.now()
  const hub = (await store.readHub(root)) ?? emptyHub('t0')
  hub.helper = { protocol: HELPER_PROTOCOL, version: PLUGIN_VERSION, nonce: 'n1', seenAt: '' }
  const base = { status: 'pending' as const, createdAt: new Date(NOW - 5000).toISOString(), nonce: 'n1', handledAt: '', error: '' }
  hub.requests = [
    { ...base, id: 'q-art', agent: 'artifact', prompt: 'results', kind: 'artifact', artifact: { kind: 'results', versions: ['v001', 'v002'], metrics: ['val_acc'] } },
    { ...base, id: 'q-bad', agent: 'artifact', prompt: 'results', kind: 'artifact', artifact: { kind: 'results', versions: ['v1;ls'], metrics: [] } as never }
  ]
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))
  const r = await helperPass(root, async () => assert.fail('no agent'), PLUGIN_VERSION, () => NOW)
  assert.equal(r.launched, 0)
  const after = (await store.readHub(root))!
  assert.deepEqual(after.requests.map((x) => [x.id, x.status]), [['q-art', 'sent'], ['q-bad', 'expired']])
  assert.equal(after.artifacts.length, 1)
  assert.notEqual(after.helper?.nonce, 'n1', 'the nonce was used')
})
