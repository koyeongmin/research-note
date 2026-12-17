// The detached runner (rnote.py run), run for real with python3 against a project folder, and the
// job summaries it mirrors into project.rnote as the note reads and merges them.
import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { cleanJobStart, emptyHub, encodeHub, HELPER_PROTOCOL, jobSilent, mergeHub, normalizeHub, type Hub, type Job } from './hub'
import { helperPass, resetHelperState } from './helper'
import { requestRunnable } from './hub'
import { buildPrompt, tabTag } from './prompts'
import { builtinSkill, type Skill } from './skills'
import { skillTasks } from './skill-tasks'
import { PLUGIN_VERSION } from './version'
import { DOCKER_SCRIPT, dockerScriptTemplate, normRunner, parseDockerImages, runnerProblem, runnerStart, type Runner } from './runner'
import { rnotePy } from './generated/assets'
import * as store from './store'

/** As the research note's buttons call it: run, draft and new are the person's (an agent's are refused). */
const asPerson = (args: string[]) => (['run', 'draft', 'new'].includes(args[0]) ? [args[0], '--person', ...args.slice(1)] : args)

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
    execFile('python3', ['.rnote/rnote.py', ...asPerson(args)], { cwd: root, timeout: 60000, env: { ...process.env, RNOTE_LANG: 'en', LANG: 'C' } }, (err, stdout, stderr) => {
      resolve({ out: stdout + stderr, code: err ? ((err as { code?: number }).code ?? 1) : 0 })
    })
  })
}

const jobIdOf = (out: string) => /j-\d{8}-\d{6}-[0-9a-f]{6}/.exec(out)?.[0] ?? ''
const readHub = async (root: string) => normalizeHub(await fs.readFile(join(root, '.rnote/project.rnote'), 'utf8'))
const readJob = async (root: string, id: string) => JSON.parse(await fs.readFile(join(root, `.rnote/jobs/${id}.json`), 'utf8'))

test('rnote.py run: the command runs detached, its run and metrics are linked, the note sees it', async () => {
  const root = await project()
  const started = await rnote(root, ['run', '--title', 'quick', '--author', 'claude', '--', 'python3', 'train.py', '3'])
  assert.equal(started.code, 0, started.out)
  const id = jobIdOf(started.out)
  assert.ok(id, started.out)

  const waited = await rnote(root, ['wait', id, '--minutes', '0.5'])
  assert.equal(waited.code, 0, waited.out)
  assert.ok(waited.out.includes('epoch 2'), waited.out)

  const job = await readJob(root, id)
  assert.equal(job.status, 'finished')
  assert.equal(job.exitCode, 0)
  assert.equal(job.version, 'v001', 'the first run makes v001')
  assert.equal(job.runs.length, 1)
  assert.equal(job.metrics.best, 0.5)
  const run = JSON.parse(await fs.readFile(join(root, `.rnote/runs/${job.runs[0]}.json`), 'utf8'))
  assert.equal(run.job, id)
  assert.equal(run.version, 'v001')
  // the runner settles the version once the run is over: locked, trained
  const deadline = Date.now() + 20000
  let ver = JSON.parse(await fs.readFile(join(root, '.rnote/versions/v001.json'), 'utf8'))
  while (ver.status !== 'done' && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 200))
    ver = JSON.parse(await fs.readFile(join(root, '.rnote/versions/v001.json'), 'utf8'))
  }
  assert.deepEqual([ver.locked, ver.status], [true, 'done'])

  const hub = await readHub(root)
  assert.equal(hub.jobs.length, 1)
  const seen = hub.jobs[0]
  assert.equal(seen.id, id)
  assert.equal(seen.status, 'finished')
  assert.equal(seen.title, 'quick')
  assert.equal(seen.command, 'python3 train.py 3')
  assert.equal(seen.metrics?.best, 0.5)
  assert.ok(seen.tail?.includes('epoch 2'))

  assert.equal(await fs.readFile(join(root, '.rnote/jobs/.gitignore'), 'utf8'), '*.log\n*.stop\n*.tmp\n*.sh\n')
  const list = await rnote(root, ['jobs'])
  assert.ok(list.out.includes(`${id} [finished] v001 quick`), list.out)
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
  await fs.rm(join(root, '.rnote/PAPER_GUIDE.md'))
  assert.match(await fs.readFile(join(root, '.rnote/skills/experiment.md'), 'utf8'), /^---\nname: experiment\ntitle: Running experiments/)
  await fs.rm(join(root, '.rnote/skills/analysis.md'))
  const claude = await fs.readFile(join(root, 'CLAUDE.md'), 'utf8')
  await fs.writeFile(join(root, 'CLAUDE.md'), `# Mine\n\n${claude.replace('rnote.py run', 'old')}`)
  const done = await store.refreshTools(root)
  assert.equal(done.length, 5, done.join(', '))
  assert.ok((await fs.readFile(join(root, '.rnote/skills/analysis.md'), 'utf8')).includes('name: analysis'), 'a missing built-in skill is added')
  assert.ok((await fs.readFile(join(root, '.rnote/PAPER_GUIDE.md'), 'utf8')).startsWith('# Paper writing guide'), 'a missing paper guide is added')
  assert.equal(await fs.readFile(join(root, '.rnote/rnote.py'), 'utf8'), rnotePy)
  assert.ok((await fs.readFile(join(root, '.rnote/AGENT_GUIDE.md'), 'utf8')).includes('rnote.py run'))
  const after = await fs.readFile(join(root, 'CLAUDE.md'), 'utf8')
  assert.ok(after.startsWith('# Mine\n'))
  assert.ok(after.includes('rnote.py run'))
  assert.deepEqual(await store.refreshTools(root), [], 'second pass: nothing to do')
})

test('store.startJob starts a run with the note\'s fields; bad fields never reach the command line', async () => {
  const root = await project()
  const id = await store.startJob(root, 'python3 train.py 2', { title: 'from the note', version: '', gpu: '0' })
  assert.match(id, /^j-\d{8}-\d{6}-[0-9a-f]{6}$/)
  const waited = await rnote(root, ['wait', id, '--minutes', '0.5'])
  assert.equal(waited.code, 0, waited.out)
  const job = await readJob(root, id)
  assert.deepEqual([job.title, job.version, job.gpu, job.author, job.shell, job.status], ['from the note', 'v001', '0', 'user', true, 'finished'])

  // a failing start reports the output
  await assert.rejects(store.startJob(root, 'python3 -c "import sys; print(\'boom\'); sys.exit(4)"', { title: '', version: '', gpu: '' }), /boom/)
  // not set up
  const bare = await fs.mkdtemp(join(tmpdir(), 'rnote-bare-'))
  await assert.rejects(store.startJob(bare, 'python3 train.py 1', { title: '', version: '', gpu: '' }), (e: unknown) => e instanceof store.JobStartError && e.code === 'not-set-up')

  assert.deepEqual(cleanJobStart({ title: '  a\n b ', version: 'v12', gpu: '0, 1' }), { title: 'a b', version: 'v12', gpu: '0,1' })
  assert.equal(cleanJobStart({ version: 'v1; rm -rf /' }), null)
  assert.equal(cleanJobStart({ gpu: '$(id)' }), null)
})

test('the server helper starts a queued run; one without its fields, or stale, never runs', async () => {
  resetHelperState()
  const now = Date.now()
  const hub = emptyHub('t0')
  hub.helper = { protocol: HELPER_PROTOCOL, version: PLUGIN_VERSION, nonce: 'n1', seenAt: '' }
  const base = { agent: 'job', status: 'pending' as const, createdAt: new Date(now - 5000).toISOString(), nonce: 'n1', handledAt: '', error: '', kind: 'job' as const }
  hub.requests = [
    { ...base, id: 'q-ok', prompt: 'python3 train.py 1', job: { title: 't', version: '', gpu: '' } },
    { ...base, id: 'q-nojob', prompt: 'python3 train.py 1' },
    { ...base, id: 'q-old', prompt: 'python3 train.py 1', job: { title: '', version: '', gpu: '' }, createdAt: new Date(now - 3600000).toISOString() },
    { ...base, id: 'q-fail', prompt: 'false', job: { title: '', version: '', gpu: '' } }
  ]
  const root = await fs.mkdtemp(join(tmpdir(), 'rnote-helper-job-'))
  await fs.mkdir(join(root, '.rnote'))
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(normalizeHub(JSON.parse(encodeHub(hub)))))
  const started: string[] = []
  const launched: string[] = []
  await helperPass(root, async (agent) => void launched.push(agent), PLUGIN_VERSION, () => now, [], async (command, job) => {
    if (command === 'false') throw new Error('it failed')
    started.push(`${command}|${job.title}`)
    return 'j-20260101-000000-abcdef'
  })
  assert.deepEqual(started, ['python3 train.py 1|t'])
  assert.deepEqual(launched, [], 'a job request never launches an agent')
  const after = (await store.readHub(root))!
  const by = (id: string) => after.requests.find((r) => r.id === id)!
  assert.deepEqual([by('q-ok').status, by('q-nojob').status, by('q-old').status, by('q-fail').status], ['sent', 'expired', 'expired', 'failed'])
  assert.equal(by('q-fail').error, 'it failed')
  assert.equal(by('q-ok').prompt, '', 'the command is emptied once handled')
  assert.notEqual(after.helper?.nonce, 'n1')
})

test('one conversation for every tab: messages keep their tab, and the agent is told', async () => {
  const hub = normalizeHub({
    schema: 'rnote.project/1',
    createdAt: 't0',
    design: { chatId: 'c-tabs01', chat: [{ id: 'm-1', role: 'me', text: 'design talk' }, { id: 'm-2', role: 'claude', text: 'ok' }, { id: 'm-3', role: 'me', text: 'how did the run go?', stage: 'experiment' }, { id: 'm-4', role: 'me', text: 'x', stage: 'nowhere' }] }
  })
  assert.equal(hub.design.chat[2].stage, 'experiment')
  assert.equal(hub.design.chat[3].stage, undefined)
  assert.equal(tabTag('experiment', 'ko'), '[실험 탭] ')
  assert.equal(tabTag('design', 'en'), '')
  hub.design.chat.pop()
  const prompt = buildPrompt({ kind: 'chat' }, hub, 'claude', 'en')
  assert.ok(prompt.includes("The person's new message: [Experiments tab] how did the run go?"), prompt.slice(-400))
  assert.ok(prompt.includes('Tabs: every tab'))

  // the waiting agent gets the tab and what to look at
  const root = await fs.mkdtemp(join(tmpdir(), 'rnote-tabs-'))
  await fs.mkdir(join(root, '.rnote'))
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))
  await store.prepareAgentDir(root)
  const out = await new Promise<string>((resolve) => {
    execFile('python3', ['.rnote/agent/chat_wait.py', '--chat', 'c-tabs01', '--agent', 'claude', '--lang', 'ko', '--after', 'm-1', '--minutes', '0.02'], { cwd: root, timeout: 20000 }, (_e, stdout, stderr) => resolve(stdout + stderr))
  })
  assert.ok(out.includes('[실험 탭] how did the run go?'), out)
  assert.ok(out.includes('rnote.py run --title') && out.includes('prepare'), out)
  assert.ok(out.includes('python .rnote/rnote.py skill experiment'), out)
})

test('the train button is built in, sits in the experiments tab and talks in the conversation', () => {
  const train = skillTasks(builtinSkill('design', 'ko') as Skill, 'ko').find((x) => x.id === 'train')!
  assert.deepEqual([train.mode, train.where, train.origin], ['chat', 'experiment', 'builtin'])
  assert.ok(train.body.includes('rnote.py run'))
  const en = skillTasks(builtinSkill('design', 'en') as Skill, 'en').find((x) => x.id === 'train')!
  assert.ok(en.body.includes('rnote.py run'))
})

test('docker: the note\'s run settings are used by rnote.py run (unless --host), with the run script\'s values', async () => {
  const root = await project()
  const hub = normalizeHub(await fs.readFile(join(root, '.rnote/project.rnote'), 'utf8'))
  // a stand-in for docker run: shows what the script gets, then runs the command here
  hub.runner = { docker: true, image: 'pytorch/pytorch:2.4.0', use: 'text', scriptFile: '', config: '', container: '', workdir: '', asUser: true, script: 'echo "IMG=$RNOTE_IMAGE GPUS=$RNOTE_GPUS NAME=$RNOTE_CONTAINER JOB=$RNOTE_JOB"\nexec bash -lc "$RNOTE_COMMAND"' }
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))
  assert.ok(encodeHub(hub).includes('"runner"'))

  const r = await rnote(root, ['run', '--gpu', '0,1', '--', 'python3', 'train.py', '1'])
  const id = jobIdOf(r.out)
  assert.ok(r.out.includes(`rnote-${id}`), r.out)
  const waited = await rnote(root, ['wait', id, '--minutes', '0.5', '--lines', '40'])
  assert.equal(waited.code, 0, waited.out)
  assert.ok(waited.out.includes(`IMG=pytorch/pytorch:2.4.0 GPUS="device=0,1" NAME=rnote-${id} JOB=${id}`), waited.out)
  const job = await readJob(root, id)
  assert.deepEqual(job.docker, { image: 'pytorch/pytorch:2.4.0', container: `rnote-${id}`, custom: true })
  assert.equal(job.runs.length, 1, 'the run is linked through RNOTE_JOB')
  assert.equal((await readHub(root)).jobs.find((j) => j.id === id)?.image, 'pytorch/pytorch:2.4.0')
  assert.ok((await fs.readFile(join(root, '.rnote/jobs/.gitignore'), 'utf8')).includes('*.sh'))

  const onHost = jobIdOf((await rnote(root, ['run', '--host', '--', 'python3', 'train.py', '1'])).out)
  await rnote(root, ['wait', onHost, '--minutes', '0.5'])
  assert.equal((await readJob(root, onHost)).docker, undefined)

  const bad = await rnote(root, ['run', '--docker-image', 'bad image; rm', '--', 'true'])
  assert.notEqual(bad.code, 0)

  // the start button passes the environment itself (never depending on an unsaved note)
  const viaStore = await store.startJob(root, 'python3 train.py 1', { title: '', version: '', gpu: '', docker: { image: 'img:2', script: 'echo "IMG=$RNOTE_IMAGE"\nexec bash -lc "$RNOTE_COMMAND"', scriptFile: '' } })
  await rnote(root, ['wait', viaStore, '--minutes', '0.5'])
  assert.ok((await fs.readFile(join(root, `.rnote/jobs/${viaStore}.log`), 'utf8')).includes('IMG=img:2'))
  const hostViaStore = await store.startJob(root, 'python3 train.py 1', { title: '', version: '', gpu: '' })
  assert.equal((await readJob(root, hostViaStore)).docker, undefined, 'no docker in the request: --host, whatever the note says')
  await rnote(root, ['wait', hostViaStore, '--minutes', '0.5'])
})

test('docker settings: normalised, validated, merged, and the default script matches rnote.py', () => {
  // a script written before `use` existed is still used
  assert.deepEqual(normRunner({ docker: true, image: ' img:1 ', script: 'x' }), { docker: true, image: 'img:1', use: 'text', script: 'x', scriptFile: '', config: '', container: '', workdir: '', asUser: true })
  assert.deepEqual(normRunner('nonsense'), { docker: false, image: '', use: 'default', script: '', scriptFile: '', config: '', container: '', workdir: '', asUser: true })
  const r = (x: Partial<Runner>): Runner => ({ docker: true, image: '', use: 'default', script: '', scriptFile: '', config: '', container: '', workdir: '', asUser: true, ...x })
  assert.equal(runnerProblem(r({ image: 'a b' })), 'image')
  assert.equal(runnerProblem(r({ use: 'text', script: ' ' })), 'missing')
  assert.equal(runnerProblem(r({})), 'missing')
  assert.equal(runnerProblem(r({ use: 'file' })), 'file')
  assert.equal(runnerProblem(r({ use: 'file', scriptFile: 'run.sh' })), '', 'a script file may name the image itself')
  assert.equal(runnerProblem(r({ docker: false })), '')
  assert.deepEqual(runnerStart(r({ image: 'i:1', use: 'file', scriptFile: ' run.sh ', script: 'old text' })), { image: 'i:1', script: '', scriptFile: 'run.sh' })
  assert.deepEqual(runnerStart(r({ image: 'i:1', use: 'default', scriptFile: 'run.sh', script: 'x' })), { image: 'i:1', script: '', scriptFile: '' })
  assert.equal(cleanJobStart({ docker: { image: 'bad image', script: '' } }), null)
  assert.equal(cleanJobStart({ docker: { image: '', script: '' } }), null)
  assert.deepEqual(cleanJobStart({ title: 't', docker: { image: 'img:1', script: '' } })?.docker, { image: 'img:1', script: '', scriptFile: '' })
  assert.deepEqual(cleanJobStart({ docker: { image: '', script: '', scriptFile: 'tools/run.sh' } })?.docker, { image: '', script: '', scriptFile: 'tools/run.sh' })
  assert.equal(cleanJobStart({ docker: { image: '', script: '', scriptFile: 'a\nb' } }), null)
  assert.ok(!encodeHub(emptyHub('t0')).includes('"runner"'), 'the default stays out of the file')

  const base = emptyHub('t0')
  const outside = structuredClone(base)
  outside.runner.image = 'img:from-pc'
  const mine = structuredClone(base)
  mine.runner.docker = true
  assert.deepEqual(mergeHub(base, outside, mine).runner, { docker: true, image: 'img:from-pc', use: 'default', script: '', scriptFile: '', config: '', container: '', workdir: '', asUser: true })

  const m = /DOCKER_SCRIPT = """([\s\S]*?)"""/.exec(rnotePy)
  assert.ok(m)
  assert.equal(m![1].replace(/\\\\/g, '\\'), DOCKER_SCRIPT)
  assert.ok(dockerScriptTemplate('ko').endsWith(DOCKER_SCRIPT) && dockerScriptTemplate('en').includes('$RNOTE_CONTAINER'))
})

test('a run script file on the server runs in place, with the command as its arguments (or none)', async () => {
  const root = await project()
  await fs.mkdir(join(root, 'tools'))
  // an existing team script: a stand-in for its docker run, taking the command as "$@"
  await fs.writeFile(join(root, 'tools/run.sh'), 'cd "$(dirname "$0")/.."\necho "ARGS=$* CMD=$RNOTE_COMMAND NAME=$RNOTE_CONTAINER"\nif [ $# -eq 0 ]; then set -- python3 train.py 1; fi\nexec "$@"\n')
  const hub = normalizeHub(await fs.readFile(join(root, '.rnote/project.rnote'), 'utf8'))
  hub.runner = { docker: true, image: '', use: 'file', script: 'ignored', scriptFile: 'tools/run.sh', config: '', container: '', workdir: '', asUser: true }
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))

  const id = jobIdOf((await rnote(root, ['run', '--', 'python3 train.py 2'])).out)
  const waited = await rnote(root, ['wait', id, '--minutes', '0.5', '--lines', '40'])
  assert.equal(waited.code, 0, waited.out)
  assert.ok(waited.out.includes(`ARGS=python3 train.py 2 CMD=python3 train.py 2 NAME=rnote-${id}`), waited.out)
  const job = await readJob(root, id)
  assert.equal(job.docker.scriptFile, join(root, 'tools/run.sh'))
  assert.equal(job.runs.length, 1)
  assert.equal((await readHub(root)).jobs.find((j) => j.id === id)?.script, join(root, 'tools/run.sh'))

  // the button with no command: the script runs on its own
  const bare = await store.startJob(root, '', { title: 'script only', version: '', gpu: '', docker: { image: '', script: '', scriptFile: 'tools/run.sh' } })
  assert.equal((await rnote(root, ['wait', bare, '--minutes', '0.5'])).code, 0)
  assert.equal((await readJob(root, bare)).commandLine, `bash ${join(root, 'tools/run.sh')}`)
  await assert.rejects(store.startJob(root, 'true', { title: '', version: '', gpu: '', docker: { image: '', script: '', scriptFile: 'tools/missing.sh' } }), /missing\.sh/)

  // a queued start of a script with no command may run; a plain one with no command may not
  const at = new Date().toISOString()
  const q = { id: 'q', agent: 'job', status: 'pending' as const, createdAt: at, nonce: 'n', handledAt: '', error: '', kind: 'job' as const, prompt: '' }
  assert.ok(requestRunnable({ ...q, job: { title: '', version: '', gpu: '', docker: { image: '', script: '', scriptFile: 'tools/run.sh' } } }, 'n'))
  assert.ok(!requestRunnable({ ...q, job: { title: '', version: '', gpu: '' } }, 'n'))
})

test('docker images: listed from `docker images`, stamped by the server helper for the PC', async () => {
  const list = parseDockerImages(['lab/train:v2\t8.1GB\t2 days ago', '<none>:<none>\t1GB\t3 weeks ago', 'lab/train:v2\t8.1GB\t2 days ago', 'bad name:x\t1MB\tnow', 'python:3.12-slim\t130MB\t5 weeks ago', ''].join('\n'))
  assert.deepEqual(list, [{ ref: 'lab/train:v2', size: '8.1GB', age: '2 days ago' }, { ref: 'python:3.12-slim', size: '130MB', age: '5 weeks ago' }])

  resetHelperState()
  const root = await fs.mkdtemp(join(tmpdir(), 'rnote-images-'))
  await fs.mkdir(join(root, '.rnote'))
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(emptyHub('t0')))
  const pass = (images: typeof list | null) => helperPass(root, async () => {}, PLUGIN_VERSION, () => Date.now(), [], undefined, images)
  assert.equal((await pass(list)).wrote, true)
  assert.deepEqual((await readHub(root)).helper?.dockerImages, list)
  assert.equal((await pass(list)).wrote, false, 'same list: no write')
  assert.equal((await pass(null)).wrote, false, 'unknown (docker not reachable): the stamp stays')
  assert.deepEqual((await readHub(root)).helper?.dockerImages, list)
  await pass([list[1]])
  assert.deepEqual((await readHub(root)).helper?.dockerImages, [list[1]])
})
