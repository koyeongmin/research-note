// The detached runner (rnote.py run), run for real with python3 against a project folder, and the
// job summaries it mirrors into project.rnote as the note reads and merges them.
import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { emptyHub, encodeHub, jobSilent, mergeHub, normalizeHub, type Hub, type Job } from './hub'
import { rnotePy } from './generated/assets'
import * as store from './store'

async function project(withHub = true): Promise<string> {
  const root = await fs.mkdtemp(join(tmpdir(), 'rnote-jobs-'))
  await fs.mkdir(join(root, '.rnote'))
  await fs.writeFile(join(root, '.rnote/rnote.py'), rnotePy)
  if (withHub) await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(emptyHub('t0')))
  await fs.writeFile(
    join(root, 'train.py'),
    [
      'import signal, sys, time',
      'sys.path.insert(0, ".rnote")',
      'import rnote',
      'run = rnote.log(hparams={"lr": 0.1})',
      'def bye(*a):',
      '    print("stopping cleanly", flush=True); run.finish(status="interrupted"); sys.exit(0)',
      'signal.signal(signal.SIGTERM, bye)',
      'n = int(sys.argv[1])',
      'for e in range(n):',
      '    run.log(epoch=e, loss=1.0 / (e + 1)); print("epoch", e, flush=True); time.sleep(0.2)',
      'if len(sys.argv) > 2: raise SystemExit(int(sys.argv[2]))',
      'run.finish(best=0.5)',
      ''
    ].join('\n')
  )
  return root
}

function rnote(root: string, args: string[]): Promise<{ out: string; code: number }> {
  return new Promise((resolve) => {
    execFile('python3', ['.rnote/rnote.py', ...args], { cwd: root, timeout: 60000, env: { ...process.env, RNOTE_LANG: 'en', LANG: 'C' } }, (err, stdout, stderr) => {
      resolve({ out: stdout + stderr, code: err ? ((err as { code?: number }).code ?? 1) : 0 })
    })
  })
}

const jobIdOf = (out: string) => /j-\d{8}-\d{6}-[0-9a-f]{6}/.exec(out)?.[0] ?? ''
const readHub = async (root: string) => normalizeHub(await fs.readFile(join(root, '.rnote/project.rnote'), 'utf8'))
const readJob = async (root: string, id: string) => JSON.parse(await fs.readFile(join(root, `.rnote/jobs/${id}.json`), 'utf8'))

test('rnote.py run: the command runs detached, its run and metrics are linked, the note sees it', async () => {
  const root = await project()
  const started = await rnote(root, ['run', '--version', 'v002', '--title', 'quick', '--author', 'claude', '--', 'python3', 'train.py', '3'])
  assert.equal(started.code, 0, started.out)
  const id = jobIdOf(started.out)
  assert.ok(id, started.out)

  const waited = await rnote(root, ['wait', id, '--minutes', '0.5'])
  assert.equal(waited.code, 0, waited.out)
  assert.ok(waited.out.includes('epoch 2'), waited.out)

  const job = await readJob(root, id)
  assert.equal(job.status, 'finished')
  assert.equal(job.exitCode, 0)
  assert.equal(job.version, 'v002')
  assert.equal(job.runs.length, 1)
  assert.equal(job.metrics.best, 0.5)
  const run = JSON.parse(await fs.readFile(join(root, `.rnote/runs/${job.runs[0]}.json`), 'utf8'))
  assert.equal(run.job, id)
  assert.equal(run.version, 'v002')

  const hub = await readHub(root)
  assert.equal(hub.jobs.length, 1)
  const seen = hub.jobs[0]
  assert.equal(seen.id, id)
  assert.equal(seen.status, 'finished')
  assert.equal(seen.title, 'quick')
  assert.equal(seen.command, 'python3 train.py 3')
  assert.equal(seen.metrics?.best, 0.5)
  assert.ok(seen.tail?.includes('epoch 2'))

  assert.equal(await fs.readFile(join(root, '.rnote/jobs/.gitignore'), 'utf8'), '*.log\n*.stop\n*.tmp\n')
  const list = await rnote(root, ['jobs'])
  assert.ok(list.out.includes(`${id} [finished] v002 quick`), list.out)
})

test('a failing command is recorded as failed with its exit code', async () => {
  const root = await project(false)
  const r = await rnote(root, ['run', '--', 'python3 train.py 1 7'])
  const id = jobIdOf(r.out)
  const waited = await rnote(root, ['wait', id, '--minutes', '0.5'])
  assert.equal(waited.code, 1, waited.out)
  const job = await readJob(root, id)
  assert.equal(job.status, 'failed')
  assert.equal(job.exitCode, 7)
  assert.equal(job.shell, true)
  // no project.rnote: nothing is created for it
  await assert.rejects(fs.access(join(root, '.rnote/project.rnote')))
})

test('a stop asked for in project.rnote ends the run cleanly; rnote.py stop works too', async () => {
  const root = await project()
  const r = await rnote(root, ['run', '--', 'python3', 'train.py', '500'])
  const id = jobIdOf(r.out)
  assert.ok(id, r.out)
  // the note asks, as the editor does: its own copy with `stop` set, merged with the runner's writes
  const base = await readHub(root)
  const mine = structuredClone(base)
  mine.jobs.find((j) => j.id === id)!.stop = new Date().toISOString()
  const merged = mergeHub(base, await readHub(root), mine)
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(merged))
  const waited = await rnote(root, ['wait', id, '--minutes', '0.5'])
  assert.equal(waited.code, 1, waited.out)
  assert.ok(waited.out.includes('stopping cleanly'), waited.out)
  const job = await readJob(root, id)
  assert.equal(job.status, 'stopped')
  assert.ok(job.stopRequestedAt)
  const run = JSON.parse(await fs.readFile(join(root, `.rnote/runs/${job.runs[0]}.json`), 'utf8'))
  assert.equal(run.status, 'interrupted')
  const hub = await readHub(root)
  assert.equal(hub.jobs[0].status, 'stopped')
  assert.ok(hub.jobs[0].stop, 'the request stays as the note wrote it')
  assert.ok(hub.jobs[0].stoppedAt)

  const r2 = await rnote(root, ['run', '--', 'python3', 'train.py', '500'])
  const id2 = jobIdOf(r2.out)
  const stopped = await rnote(root, ['stop', id2])
  assert.equal(stopped.code, 0, stopped.out)
  assert.equal((await rnote(root, ['wait', id2, '--minutes', '0.5'])).code, 1)
  assert.equal((await readJob(root, id2)).status, 'stopped')
  assert.deepEqual((await readHub(root)).jobs.map((j) => j.id), [id, id2])
})

test('a running job whose runner is gone is marked lost', async () => {
  const root = await project()
  await fs.mkdir(join(root, '.rnote/jobs'))
  const id = 'j-20250101-000000-abcdef'
  await fs.writeFile(
    join(root, `.rnote/jobs/${id}.json`),
    JSON.stringify({ schema: 'rnote.job/1', id, status: 'running', commandLine: 'python train.py', supervisorPid: 999999999, createdAt: '2025-01-01T00:00:00+00:00', heartbeatAt: '2025-01-01T00:00:00+00:00' })
  )
  const r = await rnote(root, ['jobs'])
  assert.ok(r.out.includes(`${id} [lost]`), r.out)
  assert.equal((await readHub(root)).jobs[0].status, 'lost')
  assert.equal((await rnote(root, ['job', 'not-a-job'])).code !== 0, true)
})

test('job summaries: normalised, merged field by field, and silent ones noticed', () => {
  const hub = normalizeHub({
    schema: 'rnote.project/1',
    createdAt: 't0',
    jobs: [
      { id: 'j-20250102-000000-bbbbbb', status: 'running', command: 'python b.py', heartbeatAt: new Date().toISOString(), metrics: { acc: 0.9, tag: 'x', bad: { a: 1 } } },
      { id: 'j-20250101-000000-aaaaaa', status: 'weird', command: 'python a.py' },
      { id: '../../etc', status: 'running' }
    ]
  })
  assert.deepEqual(hub.jobs.map((j) => j.id), ['j-20250101-000000-aaaaaa', 'j-20250102-000000-bbbbbb'])
  assert.equal(hub.jobs[0].status, 'lost')
  assert.deepEqual(hub.jobs[1].metrics, { acc: 0.9, tag: 'x' })
  assert.ok(encodeHub(hub).includes('"jobs"'))
  assert.equal(normalizeHub(encodeHub(hub)).jobs.length, 2)

  // the runner updates status and metrics while the note asks for a stop: both survive
  const base: Hub = hub
  const outside = structuredClone(base)
  Object.assign(outside.jobs[1], { status: 'running', metrics: { acc: 0.95 } } satisfies Partial<Job>)
  const mine = structuredClone(base)
  mine.jobs[1].stop = '2025-01-02T01:00:00Z'
  const merged = mergeHub(base, outside, mine)
  assert.equal(merged.jobs[1].stop, '2025-01-02T01:00:00Z')
  assert.deepEqual(merged.jobs[1].metrics, { acc: 0.95 })

  const now = Date.parse('2025-01-02T12:00:00Z')
  assert.equal(jobSilent({ id: 'x', status: 'running', command: '', heartbeatAt: '2025-01-02T11:50:00Z' }, now), false)
  assert.equal(jobSilent({ id: 'x', status: 'running', command: '', heartbeatAt: '2025-01-02T11:00:00Z' }, now), true)
  assert.equal(jobSilent({ id: 'x', status: 'finished', command: '', heartbeatAt: '2025-01-01T00:00:00Z' }, now), false)
})

test('refreshTools updates the helper, guide and marked rules of a set-up project only', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'rnote-refresh-'))
  assert.deepEqual(await store.refreshTools(root), [], 'not set up: nothing written')
  await store.setup(root, { agentFiles: true, lang: 'en' })
  await fs.writeFile(join(root, '.rnote/rnote.py'), '# old\n')
  await fs.writeFile(join(root, '.rnote/AGENT_GUIDE.md'), '# old guide\n')
  const claude = await fs.readFile(join(root, 'CLAUDE.md'), 'utf8')
  await fs.writeFile(join(root, 'CLAUDE.md'), `# Mine\n\n${claude.replace('rnote.py run', 'old')}`)
  const done = await store.refreshTools(root)
  assert.equal(done.length, 3, done.join(', '))
  assert.equal(await fs.readFile(join(root, '.rnote/rnote.py'), 'utf8'), rnotePy)
  assert.ok((await fs.readFile(join(root, '.rnote/AGENT_GUIDE.md'), 'utf8')).includes('rnote.py run'))
  const after = await fs.readFile(join(root, 'CLAUDE.md'), 'utf8')
  assert.ok(after.startsWith('# Mine\n'))
  assert.ok(after.includes('rnote.py run'))
  assert.deepEqual(await store.refreshTools(root), [], 'second pass: nothing to do')
})
