// The analysis tab: verdicts from the numbers, the same in TS (the tab) and Python (`rnote.py
// analysis`, which agents read), and what agents and the person write about the results.
import { execFile, execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { analysisRows, metricBases, metricOf } from './analysis'
import { summarize } from './derive'
import { version, run } from './fixtures'
import { emptyHub, encodeHub, mergeHub, normalizeHub } from './hub'
import { rnotePy } from './generated/assets'
import type { RunRecord, VersionRecord } from './model'

// a lineage like a real project: a baseline, a regression, a recovery, a new task, seeds
function records(): { versions: VersionRecord[]; runs: RunRecord[] } {
  const versions = [
    version(1, { status: 'success', metrics: { best_val_acc: 0.95 } }),
    version(2, { status: 'failed', metrics: { best_val_acc: 0.85 } }),
    version(3, { status: 'failed', metrics: { best_val_acc: 0.853 } }), // within 0.5%: no effect
    version(4, { status: 'failed', metrics: {} }), // crashed
    version(5, { status: 'done', metrics: { best_val_acc_mean: 0.716, best_val_acc_std: 0.02 } }),
    version(6, { status: 'done', metrics: {} }), // ran nothing measured
    version(7, { status: 'success', metrics: { best_val_acc_mean: 0.9, best_val_acc_std: 0.007 } }),
    version(8, { status: 'failed', metrics: { best_val_acc_mean: 0.86, best_val_acc_std: 0.056 } }), // inside the spread
    version(9, { status: 'success', metrics: { best_val_acc_mean: 0.95, best_val_acc_std: 0.001, val_loss: 0.3 } }),
    version(10, { status: 'running', metrics: {} }),
    version(11, { status: 'draft' })
  ]
  const runs = [
    run('r6', 'v006', { status: 'finished', final: {}, metrics: [{ t: 1, step: 3, val_loss: 0.4 }] }),
    run('r10', 'v010', { status: 'running', final: {}, metrics: [] })
  ]
  return { versions, runs }
}

test('verdicts: better, worse and no effect against the nearest ancestor with the metric', () => {
  const { versions, runs } = records()
  const sums = summarize(versions, runs)
  assert.deepEqual(metricBases(sums), ['best_val_acc', 'val_loss'])
  assert.deepEqual(metricOf({ acc_mean: 0.5, acc_std: 0.1, acc: 0.4 }, 'acc'), { value: 0.5, std: 0.1 })
  const rows = analysisRows(sums, 'best_val_acc')
  const by = Object.fromEntries(rows.map((r) => [r.id, r]))
  assert.ok(!by.v011, 'drafts are left out')
  assert.equal(by.v001.auto, 'baseline')
  assert.equal(by.v002.auto, 'worse')
  assert.equal(by.v003.auto, 'neutral')
  assert.equal(by.v004.auto, 'error')
  assert.equal(by.v005.auto, 'worse')
  assert.equal(by.v005.ref, 'v003', 'skips the version without the metric')
  assert.equal(by.v006.auto, 'none')
  assert.equal(by.v007.ref, 'v005')
  assert.equal(by.v007.auto, 'improved')
  assert.equal(by.v008.auto, 'neutral')
  assert.equal(by.v009.ref, 'v008')
  assert.equal(by.v010.auto, 'running')
  // compared with a version picked for it
  const picked = Object.fromEntries(analysisRows(sums, 'best_val_acc', { v009: 'v007', v005: 'v011' }).map((r) => [r.id, r]))
  assert.equal(picked.v009.ref, 'v007')
  assert.ok(Math.abs(picked.v009.delta! - 0.05) < 1e-9)
  assert.equal(picked.v005.ref, 'v003', 'a pick without the metric falls back')
  // lower is better for a loss
  const loss = Object.fromEntries(analysisRows(sums, 'val_loss').map((r) => [r.id, r]))
  assert.equal(loss.v009.ref, 'v006')
  assert.equal(loss.v009.auto, 'improved')
})

test('rnote.py analysis gives the same verdicts as the tab', async () => {
  const { versions, runs } = records()
  const root = await fs.mkdtemp(join(tmpdir(), 'rnote-ana-'))
  await fs.mkdir(join(root, '.rnote/versions'), { recursive: true })
  await fs.mkdir(join(root, '.rnote/runs'), { recursive: true })
  for (const v of versions) await fs.writeFile(join(root, `.rnote/versions/${v.id}.json`), JSON.stringify(v))
  for (const r of runs) await fs.writeFile(join(root, `.rnote/runs/${r.id}.json`), JSON.stringify(r))
  await fs.writeFile(join(root, '.rnote/rnote.py'), rnotePy)
  const sums = summarize(versions, runs)
  for (const [metric, vs] of [['best_val_acc', {}], ['val_loss', {}], ['best_val_acc', { v009: 'v007' }]] as const) {
    const code = 'import sys, json; sys.path.insert(0, sys.argv[1]); import rnote; print(json.dumps(rnote.analysis_rows(rnote.list_versions(sys.argv[1] + "/.."), rnote.list_runs(sys.argv[1] + "/.."), sys.argv[2], json.loads(sys.argv[3]))))'
    const out = JSON.parse(execFileSync('python3', ['-c', code, join(root, '.rnote'), metric, JSON.stringify(vs)], { encoding: 'utf8' }))
    const ts = analysisRows(sums, metric, vs)
    assert.deepEqual(
      out.rows.map((r: { id: string; ref: string | null; auto: string }) => [r.id, r.ref, r.auto]),
      ts.map((r) => [r.id, r.ref, r.auto]),
      metric
    )
    for (const [i, r] of ts.entries()) assert.ok(r.delta === null ? out.rows[i].delta === null : Math.abs(r.delta - out.rows[i].delta) < 1e-12)
  }
})

function rnote(root: string, args: string[], env: Record<string, string> = {}): Promise<{ out: string; code: number }> {
  return new Promise((resolve) => {
    // an agent's call is told apart from the person's by its environment
    const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|CODEX)/.test(k)))
    execFile('python3', ['.rnote/rnote.py', ...args], { cwd: root, timeout: 30000, env: { ...base, RNOTE_LANG: 'en', LANG: 'C', ...env } }, (err, stdout, stderr) => {
      resolve({ out: stdout + stderr, code: err ? ((err as { code?: number }).code ?? 1) : 0 })
    })
  })
}

test('an agent writes verdicts, readings and the overall reading; the note reads them', async () => {
  const { versions, runs } = records()
  const root = await fs.mkdtemp(join(tmpdir(), 'rnote-ana2-'))
  await fs.mkdir(join(root, '.rnote/versions'), { recursive: true })
  await fs.mkdir(join(root, '.rnote/runs'), { recursive: true })
  for (const v of versions) await fs.writeFile(join(root, `.rnote/versions/${v.id}.json`), JSON.stringify(v))
  for (const r of runs) await fs.writeFile(join(root, `.rnote/runs/${r.id}.json`), JSON.stringify(r))
  await fs.writeFile(join(root, '.rnote/rnote.py'), rnotePy)
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(emptyHub('t0')))
  const agent = { CLAUDECODE: '1' }
  let r = await rnote(root, ['analysis'])
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /Main metric: best_val_acc \(higher is better\)/)
  assert.match(r.out, /v002 \[failed\][\s\S]*vs v001 0\.95 \(-0\.1\) \| auto: worse/)
  r = await rnote(root, ['analysis', '--version', 'v5', '--verdict', 'baseline', '--note', 'New task: MNIST 5k.'], agent)
  assert.equal(r.code, 0, r.out)
  r = await rnote(root, ['analysis', '--version', 'v009', '--vs', 'v007'], agent)
  assert.equal(r.code, 0, r.out)
  r = await rnote(root, ['analysis', '--summary', 'Capacity matters most.'], agent)
  assert.equal(r.code, 0, r.out)
  let hub = normalizeHub(await fs.readFile(join(root, '.rnote/project.rnote'), 'utf8'))
  assert.deepEqual(hub.analysis.versions.v005, { verdict: 'baseline', note: 'New task: MNIST 5k.', by: 'claude' })
  assert.deepEqual(hub.analysis.versions.v009, { vs: 'v007', by: 'claude' })
  assert.equal(hub.analysis.summary, 'Capacity matters most.')
  assert.equal(hub.analysis.summaryBy, 'claude')
  r = await rnote(root, ['analysis'])
  assert.match(r.out, /new baseline \(claude\) · auto: worse/)
  assert.match(r.out, /v009 \[success\][^\n]*\n    0\.95 ± 0\.001 \| vs v007 0\.9 ± 0\.007 \(\+0\.05\)/)
  // bad input is refused
  assert.notEqual((await rnote(root, ['analysis', '--version', 'v002', '--verdict', 'great'], agent)).code, 0)
  assert.notEqual((await rnote(root, ['analysis', '--verdict', 'worse'], agent)).code, 0)
  assert.notEqual((await rnote(root, ['analysis', '--version', 'v002', '--vs', 'v002'], agent)).code, 0)
  // the person's own (no agent around) carries no name; auto and '' clear
  r = await rnote(root, ['analysis', '--version', 'v005', '--verdict', 'auto', '--note', ''])
  assert.equal(r.code, 0, r.out)
  hub = normalizeHub(await fs.readFile(join(root, '.rnote/project.rnote'), 'utf8'))
  assert.equal(hub.analysis.versions.v005, undefined)
})

test('the analysis in the note: read, written back and merged field by field', () => {
  const hub = normalizeHub({ analysis: { metric: 'acc', summary: 'S', summaryBy: 'claude', versions: { v001: { verdict: 'improved', note: 'n', vs: 'v000', by: 'codex' }, v002: { verdict: 'great' }, x: { note: 'n' }, v003: { vs: 'v003' } } } })
  assert.deepEqual(hub.analysis.versions, { v001: { verdict: 'improved', note: 'n', vs: 'v000', by: 'codex' } })
  assert.deepEqual(normalizeHub(JSON.parse(encodeHub(hub))).analysis, hub.analysis)
  assert.ok(!('analysis' in JSON.parse(encodeHub(emptyHub('t')))))
  // an agent writing a reading and the person picking a verdict for the same version both stay
  const base = emptyHub('t')
  const agent = structuredClone(base)
  agent.analysis.versions.v002 = { note: 'why', by: 'claude' }
  agent.analysis.summary = 'all'
  const mine = structuredClone(base)
  mine.analysis.versions.v002 = { verdict: 'worse' }
  mine.analysis.metric = 'loss'
  const merged = mergeHub(base, agent, mine)
  assert.deepEqual(merged.analysis.versions.v002, { note: 'why', by: 'claude', verdict: 'worse' })
  assert.equal(merged.analysis.summary, 'all')
  assert.equal(merged.analysis.metric, 'loss')
})
