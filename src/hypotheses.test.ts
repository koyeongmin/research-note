// Hypotheses and the log check: what the note keeps of them, how two writers' edits merge, what
// every request tells the agent, and rnote.py for real: a trial run leaves what it logged, the
// check lands in the note, and `hypo` adds, judges and removes hypotheses.
import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { emptyHub, encodeHub, mergeHub, normalizeHub } from './hub'
import { HYPS_PER_VERSION_MAX, missingItems, normHypotheses, normLogCheck } from './hypotheses'
import { buildPrompt } from './prompts'
import { findTask } from './skill-tasks'
import { stageSkill } from './skills'
import { rnotePy, skillAnalysisEn, skillAnalysisKo, skillExperimentEn, skillExperimentKo } from './generated/assets'

test('hypotheses keep only valid versions, ids and verdicts, once each', () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ id: `H${i + 1}`, text: `h${i}` }))
  const hs = normHypotheses({
    v004: [
      { id: 'H1', text: ' SE helps ', predict: 'val_acc up', measure: 'val_acc, train_val_gap', verdict: 'supported', by: 'claude' },
      { id: 'H1', text: 'duplicate' },
      { id: 'X1', text: 'bad id' },
      { id: 'H2', text: '' },
      { id: 'H3', text: 'null', verdict: 'maybe' }
    ],
    v005: many,
    'not-a-version': [{ id: 'H1', text: 'x' }],
    v006: 'nope'
  })
  assert.deepEqual(Object.keys(hs), ['v004', 'v005'])
  assert.deepEqual(hs.v004.map((x) => [x.id, x.text, x.verdict]), [['H1', 'SE helps', 'supported'], ['H3', 'null', '']])
  assert.deepEqual(hs.v004[0].measure, ['val_acc', 'train_val_gap'])
  assert.equal(hs.v005.length, HYPS_PER_VERSION_MAX)
  // through the file and back
  const hub = emptyHub('t0')
  hub.hypotheses = hs
  const back = normalizeHub(encodeHub(hub))
  assert.deepEqual(back.hypotheses, hs)
})

test('the log check recomputes ok from the items and names what is missing', () => {
  const c = normLogCheck({
    at: 't', version: 'v004', source: 'trial', ok: true,
    items: [
      { key: 'loss', ok: true, must: true },
      { key: 'seed', ok: false, must: true },
      { key: 'media', ok: false, must: false },
      { key: 'hyp', ok: false, must: true, name: 'H1:train_val_gap' },
      { key: 'bogus', ok: true, must: true }
    ]
  })!
  assert.equal(c.ok, false)
  assert.deepEqual(c.items.map((i) => i.key), ['loss', 'seed', 'media', 'hyp'])
  assert.deepEqual(missingItems(c).map((i) => i.name || i.key), ['seed', 'H1:train_val_gap'])
  assert.equal(normLogCheck({ items: [] }), null)
  assert.equal(normLogCheck({ version: '../x', items: [{ key: 'loss', ok: true, must: true }] })!.version, '')
  const hub = emptyHub('t0')
  hub.logCheck = c
  assert.deepEqual(normalizeHub(encodeHub(hub)).logCheck, c)
})

test('hypotheses merge per version: the agent judges one while the person edits another', () => {
  const base = emptyHub('t0')
  base.hypotheses = normHypotheses({ v004: [{ id: 'H1', text: 'a' }, { id: 'H2', text: 'b' }] })
  const outside = normalizeHub(encodeHub(base))
  outside.hypotheses.v004[0] = { ...outside.hypotheses.v004[0], verdict: 'refuted', by: 'claude' }
  outside.logCheck = normLogCheck({ version: 'v004', items: [{ key: 'loss', ok: true, must: true }] })
  const mine = normalizeHub(encodeHub(base))
  mine.hypotheses.v004[1] = { ...mine.hypotheses.v004[1], note: 'my evidence' }
  const merged = mergeHub(base, outside, mine)
  assert.deepEqual(merged.hypotheses.v004.map((x) => [x.id, x.verdict, x.note]), [['H1', 'refuted', ''], ['H2', '', 'my evidence']])
  assert.equal(merged.logCheck?.version, 'v004')
})

test('requests, buttons and skills tell the agent about hypotheses and the log check', () => {
  const hub = emptyHub('t0')
  for (const lang of ['ko', 'en'] as const) {
    const p = buildPrompt({ kind: 'chat' }, hub, 'claude', lang)
    assert.ok(p.includes('rnote.py logcheck'), lang)
    assert.ok(p.includes('rnote.py hypo'), lang)
    for (const [stage, id] of [['experiment', 'train'], ['experiment', 'apply'], ['analysis', 'analyze']] as const) {
      const task = findTask(stageSkill({}, stage, lang), lang, id)
      assert.ok(task?.body.includes(id === 'analyze' ? 'rnote.py hypo' : 'rnote.py logcheck'), `${lang} ${id}`)
    }
  }
  for (const s of [skillExperimentKo, skillExperimentEn]) {
    assert.ok(s.includes('rnote.py hypo') && s.includes('logcheck') && s.includes('Ponytail') && s.includes('DietrichGebert'))
  }
  for (const s of [skillAnalysisKo, skillAnalysisEn]) assert.ok(s.includes('inconclusive') && s.includes('--add'))
})

const run = (root: string, args: string[], env: Record<string, string> = {}): Promise<{ out: string; code: number }> =>
  new Promise((resolve) => {
    execFile('python3', args, { cwd: root, timeout: 60000, env: { ...process.env, RNOTE_LANG: 'en', LANG: 'C', ...env } }, (err, stdout, stderr) => {
      resolve({ out: stdout + stderr, code: err ? ((err as { code?: number }).code ?? 1) : 0 })
    })
  })
const readHub = async (root: string) => normalizeHub(await fs.readFile(join(root, '.rnote/project.rnote'), 'utf8'))

test('rnote.py: a trial run leaves its log check in the note; hypo adds, judges and removes', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'rnote-hyp-'))
  await fs.mkdir(join(root, '.rnote'))
  await fs.writeFile(join(root, '.rnote/rnote.py'), rnotePy)
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(emptyHub('t0')))
  const py = (...a: string[]) => run(root, ['.rnote/rnote.py', ...a])
  assert.equal((await py('new', '--person', '--title', 'base')).code, 0)

  let r = await py('hypo', 'v001', '--add', '{"text": "SE helps", "predict": "val_acc up", "measure": ["val_acc", "train_val_gap"]}', '--add', '{"text": "no effect"}')
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /H1 \[not judged\] SE helps/)
  assert.match(r.out, /H2 \[not judged\] no effect/)
  assert.deepEqual((await readHub(root)).hypotheses.v001.map((x) => x.id), ['H1', 'H2'])

  // a trial: no record, only what it logged, and the check in the note
  await fs.writeFile(join(root, 'train.py'), [
    "import sys; sys.path.insert(0, '.rnote'); import rnote",
    "run = rnote.log(hparams={'lr': 0.001, 'seed': 1})",
    'for s in range(3): run.log(step=s, train_loss=1.0 / (s + 1))',
    'run.log(step=3, val_acc=0.5)',
    'run.finish(best_val_acc=0.5)',
    ''
  ].join('\n'))
  r = await run(root, ['train.py'], { RNOTE_TRIAL: '1' })
  assert.equal(r.code, 0, r.out)
  const probe = JSON.parse(await fs.readFile(join(root, '.rnote/trial.json'), 'utf8'))
  assert.deepEqual([probe.metrics.train_loss, probe.final], [3, ['best_val_acc']])
  assert.deepEqual(await fs.readdir(join(root, '.rnote/runs')).catch(() => []), [])
  const check = (await readHub(root)).logCheck!
  assert.equal(check.version, 'v001')
  const by = Object.fromEntries(check.items.map((i) => [i.name || i.key, i.ok]))
  assert.deepEqual([by.loss, by.val, by.lr, by.seed, by['H1:val_acc'], by['H1:train_val_gap']], [true, true, true, true, true, false])
  assert.equal(check.ok, false)

  r = await py('logcheck')
  assert.match(r.out, /✗ hypothesis diagnostic H1:train_val_gap/)
  assert.match(r.out, /required items are missing/)
  r = await py('prepare', '--title', 'x', '--', 'python3', 'train.py')
  assert.match(r.out, /Log check \(the trial run, v001\)/)

  // judging, a bad verdict, removing
  r = await py('hypo', 'v001', 'H1', '--verdict', 'refuted', '--note', 'val_acc 0.5')
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /H1 \[refuted/)
  assert.notEqual((await py('hypo', 'v001', 'H1', '--verdict', 'maybe')).code, 0)
  assert.notEqual((await py('hypo', 'v009', '--add', '{"text": "x"}')).code, 0)
  r = await py('hypo', 'H2', '--remove')
  assert.equal(r.code, 0, r.out)
  const after = (await readHub(root)).hypotheses.v001
  assert.deepEqual(after.map((x) => [x.id, x.verdict, x.note]), [['H1', 'refuted', 'val_acc 0.5']])
})
