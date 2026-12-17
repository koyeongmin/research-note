// A version's code read back from git, the only arguments a request for it can turn into, each
// run's own folder for checkpoints, and two notes in one project keeping all of it apart.
import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { cleanCodeAsk, codeArgs, fileLines, normCodeView, patchLines, type CodeAsk } from './code'
import { makeProject } from './fixtures'
import { helperPass, resetHelperState } from './helper'
import { emptyHub, encodeHub, HELPER_PROTOCOL, normalizeHub, type AgentRequest } from './hub'
import * as store from './store'
import { PLUGIN_VERSION } from './version'

const py = (root: string, args: string[]) =>
  new Promise<{ code: number; out: string }>((resolve) => {
    execFile('python3', ['.rnote/rnote.py', ...args], { cwd: root, timeout: 60000 }, (err, stdout, stderr) => resolve({ code: err ? 1 : 0, out: `${stdout}${stderr}` }))
  })
const exists = (file: string) => fs.access(file).then(() => true, () => false)

const TRAIN = (word: string) => `import sys; sys.path.insert(0, ".rnote"); import rnote
run = rnote.log(hparams={"seed": 0})
run.log(step=1, train_loss=1.0)
open(f"{run.out_dir}/best.pt", "w").write("${word}")
run.finish(best_val_acc=0.5)
`

async function project(): Promise<string> {
  const root = await makeProject({ setup: false })
  await fs.mkdir(join(root, '.rnote'), { recursive: true })
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(emptyHub('t0')))
  await store.prepareProject(root, root, 'en')
  return root
}

async function train(root: string): Promise<void> {
  const id = await store.startJob(root, 'python3 train.py', { title: 't' } as never)
  const r = await py(root, ['wait', id, '--minutes', '1'])
  assert.equal(r.code, 0, r.out)
}

test('a request for code becomes only these arguments', () => {
  assert.deepEqual(codeArgs({ version: 'v002' }), ['code', 'v002', '--note'])
  assert.deepEqual(codeArgs({ version: 'v002', base: 'v001' }), ['code', 'v002', '--note', '--base=v001'])
  assert.deepEqual(codeArgs({ version: 'v002', base: '' }), ['code', 'v002', '--note', '--base=none'])
  assert.deepEqual(codeArgs({ version: 'v002', export: true }), ['code', 'v002', '--export'])
  for (const bad of [null, {}, { version: '--export' }, { version: 'v2;ls' }, { version: '../v002' }, { version: 'v002', base: '--file=x' }]) assert.equal(cleanCodeAsk(bad), null)
})

test('a diff reads as numbered lines, and marks the new ones in the whole file', () => {
  const patch = '@@ -1,3 +1,3 @@ def f():\n a\n-b\n+B\n c\n\\ No newline at end of file'
  assert.deepEqual(patchLines(patch).map((l) => [l.kind, l.old, l.now, l.text]), [['gap', null, null, 'def f():'], ['same', 1, 1, 'a'], ['del', 2, null, 'b'], ['add', null, 2, 'B'], ['same', 3, 3, 'c']])
  assert.deepEqual(fileLines({ path: 'f', status: 'changed', size: 6, text: 'a\nB\nc\n', patch }).map((l) => l.kind), ['same', 'add', 'same'])
  const view = normCodeView({ version: 'v002', base: 'x', files: [{ path: 'a', status: 'same', size: 1, why: 'secret' }, { path: 'b', status: 'odd' }, { status: 'same' }] })
  assert.deepEqual(view, { version: 'v002', base: '', at: '', files: [{ path: 'a', status: 'same', size: 1, why: 'secret' }] })
  assert.equal(normCodeView({ version: '../x', files: [] }), null)
})

test('each version keeps its code and each run its checkpoints; old code is read and copied out', async () => {
  const root = await project()
  await fs.writeFile(join(root, 'train.py'), TRAIN('one'))
  await fs.writeFile(join(root, '.env'), 'TOKEN=hush\n')
  await fs.writeFile(join(root, '.gitignore'), '') // .env not ignored: still not shown
  await train(root)
  await store.draftVersion(root, {})
  await fs.writeFile(join(root, 'train.py'), TRAIN('two'))
  await fs.writeFile(join(root, 'extra.py'), 'x = 1\n')
  await train(root)
  // two runs, two folders, nothing overwritten, nothing of it in the kept code
  const runs = await store.readRuns(root)
  assert.deepEqual(runs.map((r) => r.version), ['v001', 'v002'])
  const kept = await Promise.all(runs.map((r) => fs.readFile(join(root, r.out!, 'best.pt'), 'utf8')))
  assert.deepEqual(kept, ['one', 'two'])
  assert.deepEqual(runs[0].outFiles, [{ name: 'best.pt', size: 3 }])
  assert.ok(runs[1].out!.startsWith('outputs/v002/'))

  await store.readCode(root, { version: 'v002' })
  const view = (await store.readHub(root))!.codeView!
  assert.equal(view.base, 'v001')
  const by = Object.fromEntries(view.files.map((f) => [f.path, f]))
  assert.equal(by['train.py'].status, 'changed')
  assert.deepEqual(patchLines(by['train.py'].patch!).filter((l) => l.kind === 'add').map((l) => l.text), ['open(f"{run.out_dir}/best.pt", "w").write("two")'])
  assert.equal(by['extra.py'].status, 'added')
  assert.equal(by['.env'].why, 'secret')
  assert.ok(!JSON.stringify(view).includes('hush'))
  assert.ok(!view.files.some((f) => f.path.startsWith('outputs/') || f.path.startsWith('.rnote/')), view.files.map((f) => f.path).join())
  assert.deepEqual(normalizeHub(encodeHub((await store.readHub(root))!)).codeView, view)

  await store.readCode(root, { version: 'v001', export: true })
  assert.equal(await fs.readFile(join(root, '.rnote/code/v001/train.py'), 'utf8'), TRAIN('one'))
  assert.equal(await fs.readFile(join(root, 'train.py'), 'utf8'), TRAIN('two'), 'the working file stays')
  assert.equal((await py(root, ['code', 'v001', '--file', 'train.py'])).out, TRAIN('one'))
})

test('two notes in one project keep their code, checkpoints and records apart', async () => {
  const root = await project()
  await fs.writeFile(join(root, 'train.py'), TRAIN('top'))
  await store.createNote(root, { dir: 'paper-b', title: 'B' }, 'en')
  const b = join(root, 'paper-b')
  await fs.writeFile(join(b, 'train.py'), TRAIN('b'))
  await train(root)
  await train(b)
  for (const [at, word] of [[root, 'top'], [b, 'b']] as const) {
    const runs = await store.readRuns(at)
    assert.equal(runs.length, 1)
    assert.equal(runs[0].version, 'v001')
    assert.equal(await fs.readFile(join(at, runs[0].out!, 'best.pt'), 'utf8'), word)
    await store.readCode(at, { version: 'v001' })
    const files = (await store.readHub(at))!.codeView!.files
    assert.equal(files.find((f) => f.path === 'train.py')?.text, TRAIN(word))
    assert.ok(!files.some((f) => f.path.includes('paper-b')), files.map((f) => f.path).join())
    await store.readCode(at, { version: 'v001', export: true })
    assert.equal(await fs.readFile(join(at, '.rnote/code/v001/train.py'), 'utf8'), TRAIN(word))
  }
})

test('the PC asks the server helper for code; one that trained without git says so', async () => {
  resetHelperState()
  const NOW = Date.now()
  const root = await project()
  await fs.writeFile(join(root, 'train.py'), TRAIN('one'))
  await train(root)
  // trained before the project had git: a locked version with no kept commit
  await fs.writeFile(join(root, '.rnote/versions/v002.json'), JSON.stringify({ id: 'v002', title: 'by hand', status: 'done', locked: true, createdAt: new Date(NOW - 60000).toISOString() }))
  const hub = (await store.readHub(root))!
  hub.helper = { protocol: HELPER_PROTOCOL, version: PLUGIN_VERSION, nonce: 'n1', seenAt: '' }
  const ask = (id: string, code: unknown, nonce = 'n1'): AgentRequest => ({ id, agent: 'code', prompt: 'v001', status: 'pending', createdAt: new Date(NOW - 5000).toISOString(), nonce, handledAt: '', error: '', kind: 'code', code: code as CodeAsk })
  hub.requests = [ask('q-ok', { version: 'v001' }), ask('q-none', { version: 'v002' }), ask('q-bad', { version: 'v1;ls' }), ask('q-old', { version: 'v001', export: true }, 'old')]
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))
  const r = await helperPass(root, async () => assert.fail('no agent'), PLUGIN_VERSION, () => NOW)
  assert.equal(r.launched, 0)
  const after = (await store.readHub(root))!
  assert.deepEqual(after.requests.map((x) => [x.id, x.status]), [['q-ok', 'sent'], ['q-none', 'failed'], ['q-bad', 'expired'], ['q-old', 'expired']])
  assert.match(after.requests[1].error, /no code kept|저장된 코드가 없어요/)
  assert.equal(after.codeView?.version, 'v001')
  assert.equal(await exists(join(root, '.rnote/code')), false)
})

test('a trial writes to outputs/trial, and the log check notes the checkpoint folder', async () => {
  const root = await project()
  await fs.writeFile(join(root, 'train.py'), TRAIN('try'))
  const r = await py(root, ['run', '--trial', '--', 'python3', 'train.py'])
  const id = /j-[0-9a-z-]+/.exec(r.out)?.[0] ?? ''
  await py(root, ['wait', id, '--minutes', '1'])
  assert.equal(await fs.readFile(join(root, 'outputs/trial/best.pt'), 'utf8'), 'try')
  const check = (await store.readHub(root))!.logCheck!
  assert.deepEqual(check.items.filter((i) => i.key === 'out').map((i) => [i.ok, i.must, i.found]), [[true, false, 'outputs/trial']])
  assert.equal((await store.readVersions(root)).length, 0)
})
