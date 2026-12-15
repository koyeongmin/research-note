// Hyperparameters: the config file read and changed in place, through the worker's store and the
// server helper, and what rnote.py keeps of a run's settings so the note can run it again.
import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { applyHparams, cleanHpPath, parseHparams } from './hparams'
import { helperPass, resetHelperState } from './helper'
import { cleanHpEdit, emptyHub, encodeHub, HELPER_PROTOCOL, JOB_CONFIG_MAX, normalizeHub } from './hub'
import { rnotePy } from './generated/assets'
import { skillTasks } from './skill-tasks'
import { builtinSkill, type Skill } from './skills'
import * as store from './store'
import { PLUGIN_VERSION } from './version'

/** As the research note's buttons call it: run, draft and new are the person's (an agent's are refused). */
const asPerson = (args: string[]) => (['run', 'draft', 'new'].includes(args[0]) ? [args[0], '--person', ...args.slice(1)] : args)


const YAML = `# training config
seed: 0            # random seed
model:
  hidden: 256      # width
  layers:
    - 64
    - 128
  act: "relu"
optim:
  lr: 3.0e-4  # learning rate
  name: adam
  betas: [0.9, 0.999]
note: |
  two
  lines
empty:
url: http://x#y
epochs: 100
`

test('YAML: values found with their paths and comments; lists and blocks shown, not edited', () => {
  const { entries, error } = parseHparams(YAML, 'yaml')
  assert.equal(error, undefined)
  const by = Object.fromEntries(entries.map((e) => [e.key, e]))
  assert.deepEqual(Object.keys(by), ['seed', 'model.hidden', 'model.layers', 'model.act', 'optim.lr', 'optim.name', 'optim.betas', 'note', 'empty', 'url', 'epochs'])
  assert.deepEqual([by.seed.value, by.seed.kind, by.seed.comment], ['0', 'number', 'random seed'])
  assert.deepEqual([by['model.act'].value, by['model.act'].kind], ['relu', 'string'])
  assert.deepEqual([by['model.layers'].value, by['model.layers'].editable], ['[64, 128]', false])
  assert.equal(by.note.editable, false)
  assert.equal(by['optim.betas'].kind, 'list')
  assert.equal(by.url.value, 'http://x#y', 'a # inside a value is not a comment')
  assert.equal(by.epochs.value, '100')
})

test('YAML: an edit changes only the value; comments, quotes and layout stay', () => {
  const r = applyHparams(YAML, 'yaml', { 'optim.lr': '1.0e-3', 'model.act': 'gelu', empty: '5', seed: 'a b: c', 'model.layers': '[1]', nope: '1', 'optim.betas': '[0.8, 0.99]' })
  assert.deepEqual(r.bad, ['model.layers', 'nope'])
  const lines = r.text.split('\n')
  assert.ok(lines.includes('  lr: 1.0e-3  # learning rate'), r.text)
  assert.ok(lines.includes('  act: "gelu"'), 'the old quotes are kept')
  assert.ok(lines.includes('seed: "a b: c"            # random seed'), 'a value YAML would misread is quoted')
  assert.ok(lines.includes('empty: 5'))
  assert.ok(lines.includes('  betas: [0.8, 0.99]'))
  assert.equal(lines.length, YAML.split('\n').length)
  assert.equal(r.text.replace(/lr: [^ ]+|act: [^\n]+|seed: [^#]+|empty:.*|betas: .*/g, ''), YAML.replace(/lr: [^ ]+|act: [^\n]+|seed: [^#]+|empty:.*|betas: .*/g, ''))
  // a line break can't be smuggled into the file
  assert.deepEqual(applyHparams(YAML, 'yaml', { seed: '1\nevil: 2' }).bad, ['seed'])
})

test('JSON: nested values, typed back as numbers, strings and lists, in its own indentation', () => {
  const text = '{\n    "lr": 0.1,\n    "model": {"hidden": 32, "act": "relu"},\n    "seeds": [0, 1]\n}\n'
  const { entries } = parseHparams(text, 'json')
  assert.deepEqual(entries.map((e) => `${e.key}=${e.value}`), ['lr=0.1', 'model.hidden=32', 'model.act=relu', 'seeds=[0, 1]'])
  const r = applyHparams(text, 'json', { lr: '.01', 'model.act': '64', seeds: '[0, 1, 2]', 'model.hidden': '64' })
  assert.deepEqual(r.bad, [])
  const data = JSON.parse(r.text)
  assert.deepEqual(data, { lr: 0.01, model: { hidden: 64, act: '64' }, seeds: [0, 1, 2] }, 'a string stays a string')
  assert.ok(r.text.includes('\n    "lr": 0.01,') && r.text.includes('"seeds": [0, 1, 2]') && r.text.endsWith('}\n'), r.text)
  assert.deepEqual(applyHparams(text, 'json', { seeds: '[0, 1' }).bad, ['seeds'])
  assert.ok(parseHparams('[1, 2]', 'json').error)
})

test('config paths: inside the project, YAML or JSON only; edits are checked before they travel', () => {
  assert.equal(cleanHpPath('./configs\\train.yaml'), 'configs/train.yaml')
  for (const bad of ['../x.yaml', '/etc/x.yaml', '~/x.yaml', 'C:/x.yaml', 'a/../../x.yml', 'train.py', 'a//b.json', '']) assert.equal(cleanHpPath(bad), '', bad)
  assert.deepEqual(cleanHpEdit({ file: 'c.yaml', mtime: 5, edits: { lr: '0.1' } }), { file: 'c.yaml', mtime: 5, edits: { lr: '0.1' } })
  assert.equal(cleanHpEdit({ file: '../c.yaml', mtime: 5, edits: { lr: '0.1' } }), null)
  assert.equal(cleanHpEdit({ file: 'c.yaml', mtime: 5, edits: { lr: '0.1\nx: 1' } }), null)
  assert.equal(cleanHpEdit({ file: 'c.yaml', mtime: 5, edits: {} }), null)
})

async function project(): Promise<string> {
  const root = await fs.mkdtemp(join(tmpdir(), 'rnote-hp-'))
  await fs.mkdir(join(root, '.rnote'))
  await fs.writeFile(join(root, '.rnote/rnote.py'), rnotePy)
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(emptyHub('t0')))
  await fs.mkdir(join(root, 'configs'))
  await fs.writeFile(join(root, 'configs/train.yaml'), 'lr: 0.1   # learning rate\nepochs: 2\n')
  return root
}

function rnote(root: string, args: string[]): Promise<{ out: string; code: number }> {
  return new Promise((resolve) => {
    execFile('python3', ['.rnote/rnote.py', ...asPerson(args)], { cwd: root, timeout: 60000, env: { ...process.env, RNOTE_LANG: 'en', LANG: 'C' } }, (err, stdout, stderr) => {
      resolve({ out: stdout + stderr, code: err ? ((err as { code?: number }).code ?? 1) : 0 })
    })
  })
}

test('store: a config is found, read, and written only if unchanged since it was read', async () => {
  const root = await project()
  const found = await store.readHparams(root)
  assert.deepEqual([found?.file, found?.auto], ['configs/train.yaml', true])
  const named = (await store.readHparams(root, 'configs/train.yaml'))!
  assert.equal(named.auto, false)
  const written = await store.writeHparams(root, named.file, { lr: '0.05' }, named.mtime)
  assert.equal(written.text, 'lr: 0.05   # learning rate\nepochs: 2\n')
  await assert.rejects(store.writeHparams(root, named.file, { lr: '0.01' }, named.mtime - 5000), (e: unknown) => e instanceof store.HparamsError && e.code === 'changed')
  await assert.rejects(store.writeHparams(root, named.file, { nope: '1' }, written.mtime), (e: unknown) => e instanceof store.HparamsError && e.code === 'bad-values')
  // nothing outside the project, even through a link
  const outside = await fs.mkdtemp(join(tmpdir(), 'rnote-hp-out-'))
  await fs.writeFile(join(outside, 'secret.yaml'), 'token: x\n')
  await fs.symlink(join(outside, 'secret.yaml'), join(root, 'configs/link.yaml'))
  await assert.rejects(store.readHparams(root, 'configs/link.yaml'), (e: unknown) => e instanceof store.HparamsError && e.code === 'bad-path')
  await assert.rejects(store.readHparams(root, '../x.yaml'), (e: unknown) => e instanceof store.HparamsError && e.code === 'bad-path')
  assert.equal(await store.readHparams(await fs.mkdtemp(join(tmpdir(), 'rnote-hp-none-'))), null)
})

test('server helper: stamps the config for the PC and writes values the PC queued', async () => {
  resetHelperState()
  const root = await project()
  const now = Date.now()
  const hub = emptyHub('t0')
  hub.runner.config = 'configs/train.yaml'
  hub.helper = { protocol: HELPER_PROTOCOL, version: PLUGIN_VERSION, nonce: 'n1', seenAt: '' }
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))
  await helperPass(root, async () => {}, PLUGIN_VERSION, () => now)
  const stamped = (await store.readHub(root))!.helper!.hparams!
  assert.equal(stamped.file, 'configs/train.yaml')
  assert.ok(stamped.text.startsWith('lr: 0.1'))

  const after = (await store.readHub(root))!
  const base = { agent: 'hparams', status: 'pending' as const, createdAt: new Date(now - 1000).toISOString(), nonce: after.helper!.nonce, handledAt: '', error: '', kind: 'hparams' as const, prompt: 'configs/train.yaml' }
  after.requests = [
    { ...base, id: 'q-hp', hparams: { file: 'configs/train.yaml', mtime: stamped.mtime, edits: { epochs: '50' } } },
    { ...base, id: 'q-stale', hparams: { file: 'configs/train.yaml', mtime: stamped.mtime - 9000, edits: { epochs: '7' } } }
  ]
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(after))
  await helperPass(root, async () => {}, PLUGIN_VERSION, () => now)
  const done = (await store.readHub(root))!
  const by = (id: string) => done.requests.find((r) => r.id === id)!
  assert.equal(by('q-hp').status, 'sent')
  assert.equal(by('q-stale').status, 'failed', 'a value for a file that changed since is not written')
  assert.ok(by('q-stale').error.startsWith('changed'))
  assert.equal(await fs.readFile(join(root, 'configs/train.yaml'), 'utf8'), 'lr: 0.1   # learning rate\nepochs: 50\n')
  assert.ok(done.helper!.hparams!.text.includes('epochs: 50'), 'the stamp follows the file')
})

test('rnote.py: config names the file; a run keeps its config and settings, and an environment said outright becomes the note’s', async () => {
  const root = await project()
  assert.equal((await rnote(root, ['config', '../x.yaml'])).code, 1)
  assert.equal((await rnote(root, ['config', 'configs/nope.yaml'])).code, 1)
  const set = await rnote(root, ['config', './configs/train.yaml'])
  assert.equal(set.code, 0, set.out)
  assert.equal((await store.readHub(root))!.runner.config, 'configs/train.yaml')

  // a stand-in run script for docker: the job runs the command here
  await fs.writeFile(join(root, 'run.sh'), 'exec bash -lc "$RNOTE_COMMAND"\n')
  const started = await rnote(root, ['run', '--title', 'by agent', '--author', 'claude', '--gpu', '1', '--docker-image', 'lab/train:v2', '--docker-script', 'run.sh', '--', 'python3 -c "print(1)"'])
  assert.equal(started.code, 0, started.out)
  const id = /j-\d{8}-\d{6}-[0-9a-f]{6}/.exec(started.out)![0]
  await rnote(root, ['wait', id, '--minutes', '0.5'])
  const job = JSON.parse(await fs.readFile(join(root, `.rnote/jobs/${id}.json`), 'utf8'))
  assert.deepEqual(job.config, { file: 'configs/train.yaml', text: 'lr: 0.1   # learning rate\nepochs: 2\n' })

  const hub = (await store.readHub(root))!
  assert.equal(hub.runner.docker, true)
  assert.equal(hub.runner.image, 'lab/train:v2')
  assert.equal(hub.runner.use, 'file')
  assert.ok(hub.runner.scriptFile.endsWith('run.sh'))
  assert.equal(hub.runner.config, 'configs/train.yaml', 'the config stays')
  const entry = hub.jobs.find((j) => j.id === id)!
  assert.deepEqual([entry.use, entry.image, entry.gpu, entry.config, entry.author], ['file', 'lab/train:v2', '1', 'configs/train.yaml', 'claude'])
  assert.equal(entry.command, 'python3 -c "print(1)"')
  assert.equal(entry.configText, 'lr: 0.1   # learning rate\nepochs: 2\n', 'the note can show the values it ran with')

  // --host goes back to the server; a run that follows the note changes nothing
  await rnote(root, ['run', '--host', '--', 'true'])
  assert.equal((await store.readHub(root))!.runner.docker, false)
  const before = await fs.readFile(join(root, '.rnote/project.rnote'), 'utf8')
  const plain = await rnote(root, ['run', '--', 'true'])
  const plainId = /j-\d{8}-\d{6}-[0-9a-f]{6}/.exec(plain.out)![0]
  assert.equal(JSON.parse(await fs.readFile(join(root, `.rnote/jobs/${plainId}.json`), 'utf8')).docker, undefined)
  assert.equal(normalizeHub(JSON.parse(before)).runner.docker, false)
  assert.equal((await rnote(root, ['config', '--clear'])).code, 0)
  assert.equal((await store.readHub(root))!.runner.config, '')
})

test('a job entry keeps its config text only with its config, and only when small', () => {
  const job = (o: Record<string, unknown>) => normalizeHub({ schema: 'rnote.project/1', jobs: [{ id: 'j-20261215-120000-abcdef', status: 'finished', command: 'python train.py', ...o }] }).jobs[0]
  assert.equal(job({ config: 'c.yaml', configText: 'lr: 1\n' }).configText, 'lr: 1\n')
  assert.equal(job({ configText: 'lr: 1\n' }).configText, undefined)
  assert.equal(job({ config: 'c.yaml', configText: 'x'.repeat(JOB_CONFIG_MAX + 1) }).configText, undefined)
  assert.equal(job({ config: 'c.yaml', configText: 7 }).configText, undefined)
})

test('rnote.py: only the newest runs keep their config text in the note', async () => {
  const root = await project()
  assert.equal((await rnote(root, ['config', 'configs/train.yaml'])).code, 0)
  const ids: string[] = []
  for (let i = 0; i < 7; i++) {
    const r = await rnote(root, ['run', '--', 'true'])
    assert.equal(r.code, 0, r.out)
    ids.push(/j-\d{8}-\d{6}-[0-9a-f]{6}/.exec(r.out)![0])
  }
  for (const id of ids) await rnote(root, ['wait', id, '--minutes', '0.5'])
  await rnote(root, ['jobs'])
  const jobs = (await store.readHub(root))!.jobs
  const kept = jobs.filter((j) => j.configText).map((j) => j.id)
  assert.equal(kept.length, 6)
  assert.deepEqual(kept, [...jobs].map((j) => j.id).slice(-6))
  assert.ok(jobs.every((j) => j.config === 'configs/train.yaml'))
})

test('the hparams task sits in the experiment tab, and skills can change it', () => {
  const tasks = skillTasks(builtinSkill('design', 'ko') as Skill, 'ko')
  const hp = tasks.find((x) => x.id === 'hparams')!
  assert.equal(hp.mode, 'chat')
  assert.equal(hp.where, 'experiment')
  assert.ok(hp.body.includes('rnote.py config'))
  assert.ok(tasks.find((x) => x.id === 'train')!.body.includes('rnote.py config'))
})

test('rnote.py runner: an environment settled in the conversation goes into the note before any run', async () => {
  const root = await project()
  assert.ok((await rnote(root, ['runner'])).out.includes('on the server itself'))
  assert.equal((await rnote(root, ['runner', '--docker-script', 'nope.sh'])).code, 1)
  await fs.writeFile(join(root, 'run.sh'), 'exec "$@"\n')
  const set = await rnote(root, ['runner', '--docker-image', 'lab/train:v2', '--docker-script', 'run.sh'])
  assert.equal(set.code, 0, set.out)
  assert.ok(set.out.includes('lab/train:v2') && set.out.includes('run.sh'), set.out)
  const r = (await store.readHub(root))!.runner
  assert.deepEqual([r.docker, r.image, r.use, r.scriptFile.endsWith('run.sh')], [true, 'lab/train:v2', 'file', true])
  await rnote(root, ['runner', '--docker-image', 'lab/train:v3'])
  assert.deepEqual([(await store.readHub(root))!.runner.use, (await store.readHub(root))!.runner.image], ['default', 'lab/train:v3'])
  await rnote(root, ['runner', '--host'])
  assert.equal((await store.readHub(root))!.runner.docker, false)
})

test('existing container: listed with whether it sees the project, validated, stamped without mount paths', async () => {
  const { parseDockerContainers, normRunner, runnerProblem, runnerStart } = await import('./runner')
  const { cleanJobStart } = await import('./hub')
  const ps = [
    'team_env\tlab/train:v2\texited\tExited (0) 3 weeks ago\t/dev,/srv/shared,code_data',
    'other\tlab/train:v2\trunning\tUp 2 hours\t/srv/elsewhere',
    'bad name!\tx\trunning\tUp\t/srv/shared'
  ].join('\n')
  const list = parseDockerContainers(ps, '/srv/shared/lab/proj')
  assert.deepEqual(list.map((c) => [c.name, c.running, c.sees]), [['team_env', false, true], ['other', true, false]])
  assert.ok(!JSON.stringify(list).includes('/srv'), 'mount paths are not kept')

  const r = normRunner({ docker: true, use: 'exec', container: ' team_env ', workdir: '' })
  assert.deepEqual([r.use, r.container, r.asUser], ['exec', 'team_env', true])
  assert.equal(runnerProblem(r), '')
  assert.equal(runnerProblem({ ...r, container: '' }), 'container')
  assert.equal(runnerProblem({ ...r, workdir: 'rel/path' }), 'workdir')
  assert.deepEqual(runnerStart({ ...r, asUser: false }), { image: '', script: '', scriptFile: '', container: 'team_env', workdir: '', asUser: false })
  assert.deepEqual(cleanJobStart({ gpu: '0', docker: { container: 'team_env', workdir: '/w/p' } })?.docker, { image: '', script: '', scriptFile: '', container: 'team_env', workdir: '/w/p', asUser: true })
  assert.equal(cleanJobStart({ docker: { container: 'x; rm -rf /' } }), null)
  assert.equal(cleanJobStart({ docker: { container: 'ok', workdir: 'relative' } }), null)

  resetHelperState()
  const root = await project()
  const hub = emptyHub('t0')
  hub.helper = { protocol: HELPER_PROTOCOL, version: PLUGIN_VERSION, nonce: 'n1', seenAt: '' }
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))
  const real = await fs.realpath(root)
  await helperPass(root, async () => {}, PLUGIN_VERSION, () => Date.now(), [], undefined, null, `team_env\timg\trunning\tUp\t${real}\nother\timg\texited\tExited\t/nowhere`)
  const stamped = (await store.readHub(root))!.helper!.dockerContainers!
  assert.deepEqual(stamped.map((c) => [c.name, c.sees]), [['team_env', true], ['other', false]])
  assert.ok(!(await fs.readFile(join(root, '.rnote/project.rnote'), 'utf8')).includes(real), 'the project path is not written')
})

test('rnote.py: an existing container is checked before anything starts, and remembered as the note’s', async () => {
  const root = await project()
  const bin = await fs.mkdtemp(join(tmpdir(), 'rnote-fakedocker-'))
  await fs.writeFile(join(bin, 'docker'), '#!/bin/sh\necho "Error: No such object: $5" >&2\nexit 1\n', { mode: 0o755 })
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, RNOTE_LANG: 'en', LANG: 'C' }
  const run = (args: string[]) =>
    new Promise<{ out: string; code: number }>((resolve) => {
      execFile('python3', ['.rnote/rnote.py', ...asPerson(args)], { cwd: root, timeout: 60000, env }, (err, stdout, stderr) => resolve({ out: stdout + stderr, code: err ? ((err as { code?: number }).code ?? 1) : 0 }))
    })
  const missing = await run(['run', '--docker-exec', 'team_env', '--', 'true'])
  assert.equal(missing.code, 1)
  assert.ok(missing.out.includes('No such container: team_env'), missing.out)
  assert.equal((await fs.readdir(join(root, '.rnote/jobs')).catch(() => [])).filter((f) => f.endsWith('.json')).length, 0, 'no job recorded')
  assert.equal((await run(['runner', '--docker-exec', 'bad name'])).code, 1)
  const set = await run(['runner', '--docker-exec', 'team_env', '--docker-workdir', '/w/proj', '--container-user'])
  assert.equal(set.code, 0, set.out)
  assert.ok(set.out.includes('team_env') && set.out.includes('/w/proj'), set.out)
  const r = (await store.readHub(root))!.runner
  assert.deepEqual([r.docker, r.use, r.container, r.workdir, r.asUser], [true, 'exec', 'team_env', '/w/proj', false])
})
