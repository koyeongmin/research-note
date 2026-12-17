// Version lifecycle in rnote.py, run for real with python3 and git: the first run makes v001,
// "New version" opens a draft, starting training locks it (its code kept in refs/rnote/<id>),
// an older version's code comes back, and a locked version is never run with other code.
import { execFile, execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { emptyHub, encodeHub, normalizeHub } from './hub'
import { rnotePy } from './generated/assets'
import * as store from './store'

/** As the research note's buttons call it: run, draft and new are the person's (an agent's are refused). */
const asPerson = (args: string[]) => (['run', 'draft', 'new'].includes(args[0]) ? [args[0], '--person', ...args.slice(1)] : args)

const GIT_ENV = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' }

async function project(): Promise<string> {
  const root = await fs.mkdtemp(join(tmpdir(), 'rnote-ver-'))
  await fs.mkdir(join(root, '.rnote'))
  await fs.writeFile(join(root, '.rnote/rnote.py'), rnotePy)
  await fs.writeFile(join(root, '.rnote/.gitignore'), '*.tmp\n')
  const hub = emptyHub('t0')
  hub.design.flow = [{ ...normalizeHub(JSON.stringify({ design: { flow: [{ id: 'data', title: 'Dataset' }] } })).design.flow[0] }]
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))
  await fs.writeFile(join(root, '.gitignore'), 'data/\n')
  await fs.writeFile(join(root, 'train.py'), 'print("v1 code")\n')
  const git = (...a: string[]) => execFileSync('git', a, { cwd: root, env: { ...process.env, ...GIT_ENV } })
  git('init', '-q')
  git('add', '-A')
  git('commit', '-q', '-m', 'start')
  return root
}

function rnote(root: string, args: string[]): Promise<{ out: string; code: number }> {
  return new Promise((resolve) => {
    execFile('python3', ['.rnote/rnote.py', ...asPerson(args)], { cwd: root, timeout: 60000, env: { ...process.env, ...GIT_ENV, RNOTE_LANG: 'en', LANG: 'C' } }, (err, stdout, stderr) => {
      resolve({ out: stdout + stderr, code: err ? ((err as { code?: number }).code ?? 1) : 0 })
    })
  })
}

const jobIdOf = (out: string) => /j-\d{8}-\d{6}-[0-9a-f]{6}/.exec(out)?.[0] ?? ''
const readVersion = async (root: string, id: string) => JSON.parse(await fs.readFile(join(root, `.rnote/versions/${id}.json`), 'utf8'))
const readHub = async (root: string) => normalizeHub(await fs.readFile(join(root, '.rnote/project.rnote'), 'utf8'))

async function settled(root: string, id: string, want: (v: { status: string; locked?: boolean }) => boolean) {
  const deadline = Date.now() + 20000
  let v = await readVersion(root, id)
  while (!want(v) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 200))
    v = await readVersion(root, id)
  }
  return v
}

async function runToEnd(root: string, args: string[]): Promise<string> {
  const r = await rnote(root, ['run', ...args])
  assert.equal(r.code, 0, r.out)
  const id = jobIdOf(r.out)
  await rnote(root, ['wait', id, '--minutes', '0.5'])
  return id
}

test('first run makes and locks v001; a draft copies it, is locked by its run, and settles as trained', async () => {
  const root = await project()
  await runToEnd(root, ['--title', 'baseline', '--', 'python3', 'train.py'])
  let v1 = await settled(root, 'v001', (v) => v.status === 'done')
  assert.deepEqual([v1.locked, v1.status], [true, 'done'])
  assert.match(v1.snapshot?.commit ?? '', /^[0-9a-f]{40}$/)
  const ref = execFileSync('git', ['rev-parse', 'refs/rnote/v001'], { cwd: root }).toString().trim()
  assert.equal(ref, v1.snapshot.commit)
  // HEAD and branches are untouched
  assert.equal(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: root }).toString().trim(), '1')

  const d = await rnote(root, ['draft', '--json'])
  assert.equal(d.code, 0, d.out)
  const v2 = await readVersion(root, 'v002')
  assert.deepEqual([v2.status, v2.locked, v2.parent], ['draft', false, 'v001'])
  assert.equal((await rnote(root, ['draft', '--show'])).out.trim(), 'v002')
  // the draft gets its own copy of the design's graph, and the records reach the note
  const hub = await readHub(root)
  assert.deepEqual(hub.versionFlows.v002?.map((s) => s.id), ['data'])
  assert.ok(hub.records.includes('"v002"'))
  // only one draft at a time
  assert.notEqual((await rnote(root, ['draft'])).code, 0)

  await fs.writeFile(join(root, 'train.py'), 'print("v2 code")\n')
  await runToEnd(root, ['--', 'python3', 'train.py'])
  const v2done = await settled(root, 'v002', (v) => v.status === 'done')
  assert.deepEqual([v2done.locked, v2done.status], [true, 'done'])
  v1 = await readVersion(root, 'v001')
  assert.equal(v1.status, 'done', 'v001 is left alone')
})

test('a locked version never runs with other code, an older one never runs at all', async () => {
  const root = await project()
  await runToEnd(root, ['--', 'python3', 'train.py'])
  await settled(root, 'v001', (v) => v.status === 'done')
  // same code: the newest locked version runs again (another seed)
  await runToEnd(root, ['--', 'python3', 'train.py'])
  await settled(root, 'v001', (v) => v.status === 'done')
  // changed code: refused
  await fs.writeFile(join(root, 'train.py'), 'print("changed")\n')
  const r = await rnote(root, ['run', '--', 'python3', 'train.py'])
  assert.notEqual(r.code, 0)
  assert.match(r.out, /changed since v001/)
  // an older locked version: refused even with a draft open
  await rnote(root, ['draft', '--keep-code'])
  const old = await rnote(root, ['run', '--version', 'v001', '--', 'python3', 'train.py'])
  assert.notEqual(old.code, 0)
  // and a locked version can't be discarded
  assert.notEqual((await rnote(root, ['draft', '--discard', 'v001'])).code, 0)
})

test('copying an older version brings its code back and keeps what was there in a backup', async () => {
  const root = await project()
  await runToEnd(root, ['--', 'python3', 'train.py'])
  await settled(root, 'v001', (v) => v.status === 'done')
  await rnote(root, ['draft'])
  await fs.writeFile(join(root, 'train.py'), 'print("v2 code")\n')
  await fs.writeFile(join(root, 'extra.py'), 'x = 1\n')
  await fs.mkdir(join(root, 'data'))
  await fs.writeFile(join(root, 'data/big.bin'), 'ignored data stays')
  await runToEnd(root, ['--', 'python3', 'train.py'])
  await settled(root, 'v002', (v) => v.status === 'done')

  const d = await rnote(root, ['draft', '--from', 'v001'])
  assert.equal(d.code, 0, d.out)
  assert.equal(await fs.readFile(join(root, 'train.py'), 'utf8'), 'print("v1 code")\n')
  await assert.rejects(fs.access(join(root, 'extra.py'))) // a file v001 never had is removed
  assert.equal(await fs.readFile(join(root, 'data/big.bin'), 'utf8'), 'ignored data stays')
  const v3 = await readVersion(root, 'v003')
  assert.deepEqual([v3.parent, v3.status], ['v001', 'draft'])
  const backups = execFileSync('git', ['for-each-ref', '--format=%(refname)', 'refs/rnote/backup/'], { cwd: root }).toString().trim()
  assert.ok(backups, 'the code before is kept')
  assert.equal(execFileSync('git', ['show', `${backups.split('\n')[0]}:extra.py`], { cwd: root }).toString(), 'x = 1\n')
})

test('a draft whose runs all failed opens again; a draft that never ran is discarded', async () => {
  const root = await project()
  // a command that fails at once is reported as failed
  const bad = await rnote(root, ['run', '--', 'python3', '-c', 'raise SystemExit(3)'])
  assert.match(bad.out, /\[failed\] v001/)
  const v1 = await settled(root, 'v001', (v) => v.locked === false)
  assert.deepEqual([v1.locked, v1.status], [false, 'draft'])
  // fixed in place, then trained
  await runToEnd(root, ['--', 'python3', 'train.py'])
  assert.equal((await settled(root, 'v001', (v) => v.status === 'done')).status, 'done')

  await rnote(root, ['draft'])
  const gone = await rnote(root, ['draft', '--discard', 'v002'])
  assert.equal(gone.code, 0, gone.out)
  await assert.rejects(fs.access(join(root, '.rnote/versions/v002.json')))
})

test('the note asks for a draft through store.draftVersion', async () => {
  const root = await project()
  await runToEnd(root, ['--', 'python3', 'train.py'])
  await settled(root, 'v001', (v) => v.status === 'done')
  assert.equal(await store.draftVersion(root, { author: 'user' }), 'v002')
  await assert.rejects(store.draftVersion(root, {}), (e: unknown) => e instanceof store.DraftError)
  assert.equal(await store.draftVersion(root, { discard: 'v002' }), 'v002')
  await assert.rejects(fs.access(join(root, '.rnote/versions/v002.json')))
})

test('prepare fills the start form and starts nothing; the run that starts clears it', async () => {
  const root = await project()
  const p = await rnote(root, ['prepare', '--title', 'baseline', '--author', 'claude', '--gpu', '0', '--', 'python3', 'train.py'])
  assert.equal(p.code, 0, p.out)
  assert.match(p.out, /not started/)
  let hub = await readHub(root)
  assert.deepEqual(hub.nextRun && [hub.nextRun.command, hub.nextRun.title, hub.nextRun.gpu, hub.nextRun.version, hub.nextRun.by], ['python3 train.py', 'baseline', '0', 'v001', 'claude'])
  await assert.rejects(fs.access(join(root, '.rnote/versions/v001.json'))) // nothing was created
  assert.deepEqual(await fs.readdir(join(root, '.rnote/jobs')).catch(() => []), [])
  await runToEnd(root, ['--title', 'baseline', '--', 'python3', 'train.py'])
  hub = await readHub(root)
  assert.equal(hub.nextRun, null)
  await settled(root, 'v001', (v) => v.status === 'done')
  // a run that couldn't start is refused when prepared, too
  await fs.writeFile(join(root, 'train.py'), 'print("changed")\n')
  const bad = await rnote(root, ['prepare', '--', 'python3', 'train.py'])
  assert.notEqual(bad.code, 0)
  assert.match(bad.out, /changed since v001/)
})

test('a trial run belongs to no version, locks nothing and keeps no training record', async () => {
  const root = await project()
  await fs.writeFile(join(root, 'train.py'), [
    'import sys', 'sys.path.insert(0, ".rnote")', 'import rnote',
    'run = rnote.log(hparams={"lr": 0.1})', 'run.log(epoch=0, loss=1.0)', 'run.finish(best=0.5)', 'print("trained")', ''
  ].join('\n'))
  const id = await runToEnd(root, ['--trial', '--title', 'smoke', '--', 'python3', 'train.py'])
  const job = JSON.parse(await fs.readFile(join(root, `.rnote/jobs/${id}.json`), 'utf8'))
  assert.deepEqual([job.trial, job.version ?? null, job.status], [true, null, 'finished'])
  await assert.rejects(fs.access(join(root, '.rnote/versions/v001.json'))) // no version made
  assert.deepEqual((await fs.readdir(join(root, '.rnote/runs')).catch(() => [])).filter((f) => f.endsWith('.json')), [])
  const hub = await readHub(root)
  assert.equal(hub.jobs.find((j) => j.id === id)?.trial, true)
  assert.match((await rnote(root, ['jobs'])).out, /\(trial\) smoke/)
})

test("an agent's update of a draft's title and idea replaces what the note held for them", async () => {
  const root = await project()
  await runToEnd(root, ['--', 'python3', 'train.py'])
  await settled(root, 'v001', (v) => v.status === 'done')
  await rnote(root, ['draft'])
  const hub = await readHub(root)
  hub.versionNotes.v002 = { title: 'typed earlier', idea: 'typed idea' }
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))
  const u = await rnote(root, ['update', 'v002', '--title', 'Epochs 8 → 30', '--summary', 'longer training'])
  assert.equal(u.code, 0, u.out)
  assert.deepEqual((await readHub(root)).versionNotes.v002, { idea: 'typed idea' })
  assert.equal((await readVersion(root, 'v002')).title, 'Epochs 8 → 30')
})

function asAgent(root: string, args: string[], extraEnv: Record<string, string> = {}): Promise<{ out: string; code: number }> {
  return new Promise((resolve) => {
    execFile('python3', ['.rnote/rnote.py', ...args], { cwd: root, timeout: 60000, env: { ...process.env, ...GIT_ENV, RNOTE_LANG: 'en', LANG: 'C', CLAUDECODE: '1', ...extraEnv } }, (err, stdout, stderr) => {
      resolve({ out: stdout + stderr, code: err ? ((err as { code?: number }).code ?? 1) : 0 })
    })
  })
}

test('an agent opens a draft and starts training as itself, but never discards a draft', async () => {
  const root = await project()
  assert.match((await asAgent(root, ['draft'])).out, /no draft is needed/)
  assert.equal((await asAgent(root, ['prepare', '--', 'python3', 'train.py'])).code, 0)
  assert.equal((await asAgent(root, ['run', '--trial', '--', 'python3', 'train.py'])).code, 0)
  // training code an agent runs by hand records nothing
  await fs.writeFile(join(root, 'check.py'), 'import sys; sys.path.insert(0, ".rnote"); import rnote\nr = rnote.log(hparams={"a": 1}); r.log(step=0, loss=1); r.finish()\n')
  await new Promise<void>((resolve) => execFile('python3', ['check.py'], { cwd: root, env: { ...process.env, CLAUDECODE: '1' } }, () => resolve()))
  assert.deepEqual((await fs.readdir(join(root, '.rnote/runs')).catch(() => [])).filter((f) => f.endsWith('.json')), [])

  await fs.copyFile(join(root, 'check.py'), join(root, 'train.py'))
  // the run it starts makes v001 and is recorded like the button's, under its name
  const run = await asAgent(root, ['run', '--title', 'baseline', '--', 'python3', 'train.py'])
  assert.equal(run.code, 0, run.out)
  await settled(root, 'v001', (v) => v.status === 'done')
  assert.deepEqual((await readHub(root)).jobs.filter((j) => j.version === 'v001').map((j) => j.author), ['claude'])
  assert.equal((await fs.readdir(join(root, '.rnote/runs'))).filter((f) => f.endsWith('.json')).length, 1)

  // the next version: a draft it opens, which only the person throws away
  assert.match((await asAgent(root, ['new', '--title', 'x'])).out, /draft --title/)
  const draft = await asAgent(root, ['draft', '--title', 'lower lr'])
  assert.equal(draft.code, 0, draft.out)
  const v2 = JSON.parse(await fs.readFile(join(root, '.rnote/versions/v002.json'), 'utf8'))
  assert.deepEqual([v2.title, v2.author, v2.status, v2.parent], ['lower lr', 'claude', 'draft', 'v001'])
  const discard = await asAgent(root, ['draft', '--discard', 'v002'])
  assert.notEqual(discard.code, 0)
  assert.match(discard.out, /researcher's/)
  await fs.access(join(root, '.rnote/versions/v002.json'))
  assert.equal((await rnote(root, ['draft', '--discard', 'v002', '--person'])).code, 0)
  await assert.rejects(fs.access(join(root, '.rnote/versions/v002.json')))
})

test('draft --diff lists the graph nodes, hyperparameters and code changed since the version it came from', async () => {
  const root = await project()
  await fs.mkdir(join(root, 'configs'))
  await fs.writeFile(join(root, 'configs/train.yaml'), 'lr: 1.0e-3  # learning rate\nepochs: 8\n')
  execFileSync('git', ['add', '-A'], { cwd: root })
  execFileSync('git', ['commit', '-q', '-m', 'config'], { cwd: root, env: { ...process.env, ...GIT_ENV } })
  assert.equal((await rnote(root, ['config', 'configs/train.yaml'])).code, 0)
  await runToEnd(root, ['--', 'python3', 'train.py'])
  await settled(root, 'v001', (v) => v.status === 'done')
  await rnote(root, ['draft'])
  assert.match((await asAgent(root, ['draft', '--diff'])).out, /Nothing has changed/)

  const hub = await readHub(root)
  hub.versionFlows.v002 = [
    { ...hub.versionFlows.v002[0], summary: 'MNIST 5k' },
    { ...hub.versionFlows.v002[0], id: 'conv3', title: 'ConvBlock 3', kind: 'model', inputs: ['data'], summary: '3x3 conv, 16 ch' }
  ]
  hub.versionNotes.v002 = { title: 'One more conv block' }
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))
  await fs.writeFile(join(root, 'configs/train.yaml'), 'lr: 1.0e-3  # learning rate\nepochs: 30\n')
  await fs.writeFile(join(root, 'model.py'), 'x = 1\n')
  const out = (await asAgent(root, ['draft', '--diff'])).out
  assert.match(out, /Changes in draft v002 \(copied from v001\)/)
  assert.match(out, /title: One more conv block/)
  assert.match(out, /\+ added: ConvBlock 3 \[conv3\]/)
  assert.match(out, /summary: 3x3 conv, 16 ch/)
  assert.match(out, /~ changed: Dataset \[data\]\n {4}summary: -  →  MNIST 5k/)
  assert.match(out, /-epochs: 8\n\+epochs: 30/)
  assert.match(out, /model\.py/)
})

test("the person's graph edits stay pending until an agent writes the node as the code does it", async () => {
  const root = await project()
  await runToEnd(root, ['--', 'python3', 'train.py'])
  await settled(root, 'v001', (v) => v.status === 'done')
  await rnote(root, ['draft'])
  // the person rewrites the data node and adds a loss node in the note
  const hub = await readHub(root)
  hub.versionFlows.v002 = [
    { ...hub.versionFlows.v002[0], summary: 'use mnist' },
    { ...hub.versionFlows.v002[0], id: 'loss', title: 'Loss', kind: 'loss', inputs: ['data'], summary: 'use mse' }
  ]
  hub.versionNotes.v002 = { title: 'MSE', pending: ['data', 'loss'] }
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))
  assert.match((await asAgent(root, ['flow'])).out, /Loss \[loss\] {2}← pending/)
  assert.match((await asAgent(root, ['draft', '--diff'])).out, /## Pending[^\n]*\n- Dataset \[data\]\n- Loss \[loss\]/)

  // an agent writes the loss node as implemented: that one is no longer pending
  let r = await asAgent(root, ['flow', '--node', '{"id": "loss", "summary": "MSE of softmax vs one-hot (loss.name=mse)", "points": ["F.mse_loss"]}'])
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /Still pending: data/)
  let after = await readHub(root)
  const loss = after.versionFlows.v002.find((n) => n.id === 'loss')!
  assert.deepEqual([loss.title, loss.kind, loss.inputs, loss.summary, loss.points], ['Loss', 'loss', ['data'], 'MSE of softmax vs one-hot (loss.name=mse)', ['F.mse_loss']])
  assert.deepEqual(after.versionNotes.v002, { title: 'MSE', pending: ['data'] }, 'the title the person typed stays')
  r = await asAgent(root, ['flow', '--applied', 'all'])
  assert.match(r.out, /Nothing is pending/)
  assert.deepEqual((await readHub(root)).versionNotes.v002, { title: 'MSE' })

  // a new node, a removed one, and a bad one
  r = await asAgent(root, ['flow', '--node', '{"id": "aug", "title": "Flip", "inputs": ["data"]}', '--remove', 'loss'])
  assert.equal(r.code, 0, r.out)
  after = await readHub(root)
  assert.deepEqual(after.versionFlows.v002.map((n) => n.id), ['data', 'aug'])
  assert.notEqual((await asAgent(root, ['flow', '--node', '{"id": "../x"}'])).code, 0)

  // unapplied edits travel to the next draft; a locked version's graph can't change
  hub.versionNotes.v002 = { pending: ['aug'] }
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub({ ...(await readHub(root)), versionNotes: { v002: { pending: ['aug'] } } }))
  await runToEnd(root, ['--', 'python3', 'train.py'])
  await settled(root, 'v002', (v) => v.status === 'done')
  r = await asAgent(root, ['flow', '--node', '{"id": "aug", "summary": "x"}'])
  assert.notEqual(r.code, 0)
  assert.match(r.out, /No draft is open/)
  await rnote(root, ['draft'])
  after = await readHub(root)
  assert.deepEqual(after.versionNotes.v003?.pending, ['aug'])
  assert.deepEqual(after.versionFlows.v003.map((n) => n.id), ['data', 'aug'])
})
