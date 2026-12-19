// Evaluations of trained models (rnote.evaluate / rnote.py eval): the chosen metrics, the table
// across versions (mean ± std of several runs, the best marked), the result pictures, and that the
// worker and rnote.py carry the same evaluations into the note.
import { execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { evalColumns, evalHigher, evalPictures, evalTable, evalTableTsv, metricMatches, normEvalMetrics, pictureOf } from './evals'
import { makeProject, version } from './fixtures'
import { emptyHub, encodeHub, normalizeHub } from './hub'
import type { EvalRecord } from './model'
import * as store from './store'

const helper = new URL('../python/rnote.py', import.meta.url).pathname

function python(): string | null {
  for (const exe of ['python3', 'python']) {
    try {
      execFileSync(exe, ['--version'], { stdio: 'ignore' })
      return exe
    } catch {
      // try the next
    }
  }
  return null
}

const ev = (id: string, v: string, metrics: Record<string, number>, extra: Partial<EvalRecord> = {}): EvalRecord => ({ id, version: v, name: 'test', startedAt: `2026-12-0${id.slice(-1)}T00:00:00+09:00`, metrics, ...extra })

test('chosen metrics gather their keys, groups included; directions are guessed and kept', () => {
  assert.ok(metricMatches('abs_rel', 'depth/abs_rel'))
  assert.ok(metricMatches('ate_m', 'pose/09/val_ate_m'))
  assert.ok(!metricMatches('rmse', 'depth/rmse_log'))
  assert.ok(!metricMatches('09/ate_m', '10/ate_m'))
  assert.equal(evalHigher('d1'), true)
  assert.equal(evalHigher('abs_rel'), false)
  assert.equal(evalHigher('val_ate_m'), false)
  assert.equal(evalHigher('success_rate'), true)
  assert.equal(evalHigher('val_t_rel_pct'), false)
  assert.equal(evalHigher('accuracy'), true)
  assert.deepEqual(normEvalMetrics([{ key: 'abs_rel' }, { key: 'd1', better: 'lower' }, { key: 'bad key' }, { key: 'abs_rel' }, 'x']), [
    { key: 'abs_rel', better: 'lower' },
    { key: 'd1', better: 'lower' }
  ])
  const cols = evalColumns([ev('e1', 'v001', { 'depth/abs_rel': 0.2, 'pose/09/val_ate_m': 10, 'pose/10/val_ate_m': 12, n: 597 })], [
    { key: 'abs_rel', better: 'lower' },
    { key: 'ate_m', better: 'lower' },
    { key: 'd1', better: 'higher' }
  ])
  assert.deepEqual(cols.map((c) => [c.key, c.metric, c.sub]), [
    ['depth/abs_rel', 'abs_rel', 'depth'],
    ['pose/09/val_ate_m', 'ate_m', 'pose/09 · val'],
    ['pose/10/val_ate_m', 'ate_m', 'pose/10 · val'],
    ['d1', 'd1', '']
  ])
  // the chosen metrics survive the file
  const hub = emptyHub('t0')
  hub.evalMetrics = [{ key: 'abs_rel', better: 'lower' }, { key: 'd1', better: 'higher', by: 'claude' }]
  assert.deepEqual(normalizeHub(encodeHub(hub)).evalMetrics, hub.evalMetrics)
})

test('the table: each run\'s newest evaluation, a version\'s mean ± std, the best per column', () => {
  const versions = [version(1), version(2), version(3, { parent: 'v002' })]
  const evals = [
    ev('e1', 'v001', { acc: 0.80, loss: 0.5 }, { run: 'r1' }),
    ev('e2', 'v002', { acc: 0.84, loss: 0.40 }, { run: 'r2' }),
    ev('e3', 'v002', { acc: 0.86, loss: 0.30 }, { run: 'r3' }),
    // r1 evaluated again later: only the newest counts
    ev('e4', 'v001', { acc: 0.81, loss: 0.45 }, { run: 'r1' }),
    ev('e5', 'v003', { acc: 0.99 }, { run: 'r5', name: 'other' })
  ]
  const t = evalTable(versions, evals, 'test', [{ key: 'acc', better: 'higher' }, { key: 'loss', better: 'lower' }])
  assert.deepEqual(t.rows.map((r) => [r.version, r.eval?.id ?? `mean${r.n}`]), [['v001', 'e4'], ['v002', 'e2'], ['v002', 'e3'], ['v002', 'mean2']])
  const mean = t.rows[3]
  assert.ok(Math.abs(mean.values[0]! - 0.85) < 1e-9)
  assert.ok(Math.abs(mean.std![0]! - Math.sqrt(0.0002)) < 1e-9)
  assert.ok(Math.abs(t.best[0]! - 0.85) < 1e-9, 'the best of the versions (v002 by its mean)')
  assert.ok(Math.abs(t.best[1]! - 0.35) < 1e-9)
  assert.ok(evalTableTsv(t, (r) => r.version).split('\n')[4].startsWith('v002\t0.85 ± 0.0141421'))
  // only some versions
  assert.deepEqual(evalTable(versions, evals, 'test', [], new Set(['v001'])).rows.map((r) => r.eval?.id), ['e4'])
})

test('result pictures: per name its samples, and each version\'s picture of a sample', () => {
  const pic = (name: string, step: number, sample: string) => ({ name, step, sample, kind: 'image', path: `.rnote/media/r/eval-x-${name}/${sample}.png` })
  const evals = [ev('e1', 'v001', {}, { media: [pic('depth', 0, '000123'), pic('depth', 1, '000200')] }), ev('e2', 'v002', {}, { media: [pic('depth', 0, '000123'), pic('traj', 0, '09')] })]
  assert.deepEqual(evalPictures(evals, 'test').map((p) => [p.name, p.samples.map((s) => s.label)]), [['depth', ['000123', '000200']], ['traj', ['09']]])
  assert.equal(pictureOf(evals[1], 'depth', '000123')?.path, '.rnote/media/r/eval-x-depth/000123.png')
  assert.equal(pictureOf(evals[1], 'depth', '000200'), undefined)
})

test('rnote.evaluate finds the run from its checkpoint, and the worker and rnote.py carry the same evaluations', async () => {
  const py = python()
  if (!py) return
  const root = await makeProject()
  await store.ensureHub(root)
  const script = [
    'import sys, os, json',
    'sys.path.insert(0, sys.argv[1])',
    'import rnote',
    'root = sys.argv[2]',
    'run = rnote.log(hparams={"lr": 1}, version="v002", root=root)',
    'run.log(step=1, loss=1.0)',
    'ck = os.path.join(run.out_dir, "best.pt"); open(ck, "w").write("x")',
    'run.finish()',
    'png = os.path.join(root, "pred.png")',
    'import base64',
    'open(png, "wb").write(base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="))',
    'ev = rnote.evaluate(checkpoint=ck, name="KITTI", root=root)',
    'ev.log(depth={"abs_rel": 0.12, "d1": 0.86, "n": 597})',
    'ev.log(group="09", val_ate_m=15.9)',
    'ev.log_image("depth", png, sample="000123")',
    'ev.finish()',
    'other = rnote.evaluate(version="v001", name="KITTI", root=root)',
    'other.finish(**{"depth/abs_rel": 0.2})',
    'print(json.dumps([run.id, ev.record, other.record]))'
  ].join('\n')
  const out = execFileSync(py, ['-c', script, join(helper, '..'), root], { encoding: 'utf8' })
  const [runId, rec, other] = JSON.parse(out.trim().split('\n').pop()!) as [string, EvalRecord, EvalRecord]
  assert.equal(rec.run, runId)
  assert.equal(rec.version, 'v002')
  assert.equal(rec.checkpoint, `outputs/v002/${runId}/best.pt`)
  assert.deepEqual(rec.metrics, { 'depth/abs_rel': 0.12, 'depth/d1': 0.86, '09/val_ate_m': 15.9 })
  assert.equal(rec.media![0].sample, '000123')
  assert.ok(rec.media![0].path.startsWith(`.rnote/media/${runId}/`))
  assert.equal(other.run, undefined)
  assert.equal(other.version, 'v001')
  // the same records from the worker as from rnote.py, the picture's thumbnail embedded
  const [versions, runs, evals] = await Promise.all([store.readVersions(root), store.readRuns(root), store.readEvals(root)])
  assert.equal(evals.length, 2)
  const ts = store.recordsText(versions, runs, await store.thumbData(root, runs, evals), evals)
  const pyText = execFileSync(py, ['-c', 'import sys; sys.path.insert(0, sys.argv[1]); import rnote; sys.stdout.write(rnote.bundle_text(sys.argv[2]))', join(helper, '..'), root], { encoding: 'utf8', maxBuffer: 64 << 20 })
  assert.equal(JSON.stringify(JSON.parse(pyText)), ts)
  const shown = JSON.parse(ts).evals.find((e: EvalRecord) => e.id === rec.id).media[0]
  assert.ok(String(shown.thumbData).startsWith('data:image/'), 'the picture is shown on a PC too')
  assert.equal(shown.thumb, undefined)
})

test('rnote.py eval brings a results file in and sets the metrics the table shows', async () => {
  const py = python()
  if (!py) return
  const root = await makeProject()
  await store.ensureHub(root)
  await fs.writeFile(join(root, 'res.json'), JSON.stringify({ checkpoint: 'x', epoch: 3, depth: { abs_rel: 0.11, n: 597 }, pose: { '09': { val_ate_m: 14 }, '10': { val_ate_m: 16 } } }))
  let out = execFileSync(py, [helper, '--root', root, 'eval', '--version', 'v001', '--name', 'KITTI', '--json', join(root, 'res.json'), '--metric', 'fps=30'], { encoding: 'utf8', env: { ...process.env, RNOTE_LANG: 'en' } })
  assert.ok(out.includes('4 metrics'), out)
  const [e] = await store.readEvals(root)
  assert.deepEqual(e.metrics, { 'depth/abs_rel': 0.11, 'pose/09/val_ate_m': 14, 'pose/10/val_ate_m': 16, fps: 30 })
  out = execFileSync(py, [helper, '--root', root, 'eval', '--metrics', 'abs_rel:lower, ate_m, d1:higher'], { encoding: 'utf8', env: { ...process.env, RNOTE_LANG: 'en' } })
  assert.deepEqual((await store.readHub(root))!.evalMetrics.map((m) => [m.key, m.better]), [['abs_rel', 'lower'], ['ate_m', 'lower'], ['d1', 'higher']])
  out = execFileSync(py, [helper, '--root', root, 'eval'], { encoding: 'utf8', env: { ...process.env, RNOTE_LANG: 'en' } })
  assert.ok(out.includes('depth/abs_rel=0.11') && out.includes('pose/09/val_ate_m=14') && !out.includes('fps'), out)
  // a trial keeps nothing
  execFileSync(py, ['-c', 'import sys; sys.path.insert(0, sys.argv[1]); import rnote; e = rnote.evaluate(version="v001", root=sys.argv[2]); e.log(acc=1); e.finish()', join(helper, '..'), root], { env: { ...process.env, RNOTE_TRIAL: '1' } })
  assert.equal((await store.readEvals(root)).length, 1)
})
