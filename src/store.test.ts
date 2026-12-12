import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { makeProject } from './fixtures'
import { rnotePy } from './generated/assets'
import * as store from './store'

test('summarizes versions with effective hparams and headline metrics', async () => {
  const root = await makeProject()
  const [versions, runs] = await Promise.all([store.readVersions(root), store.readRuns(root)])
  const sum = store.summarize(versions, runs)
  assert.deepEqual(sum.map((v) => v.id), ['v001', 'v002'])
  assert.deepEqual(sum[0].metrics, { val_acc: 0.6 }) // from the finished run's final
  assert.equal(sum[1].running, true)
  assert.deepEqual(
    sum[1].hparamChanges.map((c) => [c.key, c.from, c.to]),
    [
      ['lr', 0.001, 0.0003],
      ['optim.lr', 0.001, 0.0003]
    ]
  )
})

test('version detail picks the run architecture and the parent for diffs', async () => {
  const root = await makeProject()
  const d = await store.versionDetail(root, 'v002')
  assert.ok(d)
  assert.equal(d!.version.id, 'v002')
  assert.equal(d!.parent?.id, 'v001')
  assert.equal(d!.architectureSource, 'run')
  assert.equal(d!.architecture?.totalParams, 1300)
  assert.equal(d!.parentArchitecture?.totalParams, 1000)
  assert.deepEqual(d!.dataflow, [{ label: 'Dataset', detail: 'CIFAR10 + flip' }])
  assert.deepEqual(d!.parentDataflow, [{ label: 'Dataset', detail: 'CIFAR10' }]) // from v001's run
  assert.equal(d!.runs.length, 1)
  // newest version by default
  assert.equal((await store.versionDetail(root))!.version.id, 'v002')
})

test('a broken record is skipped, not fatal', async () => {
  const root = await makeProject()
  await fs.writeFile(join(root, '.rnote/versions/v003.json'), '{ half written')
  const versions = await store.readVersions(root)
  assert.deepEqual(versions.map((v) => v.id), ['v001', 'v002'])
})

test('setup writes the helper, guide and agent rules without clobbering', async () => {
  const root = await makeProject({ setup: false })
  await fs.writeFile(join(root, 'CLAUDE.md'), '# My project\n\nKeep this.\n')
  await store.setup(root, { agentFiles: true })
  assert.equal(await fs.readFile(join(root, '.rnote/rnote.py'), 'utf8'), rnotePy)
  const claude = await fs.readFile(join(root, 'CLAUDE.md'), 'utf8')
  assert.ok(claude.startsWith('# My project\n\nKeep this.\n'))
  assert.ok(claude.includes('<!-- rnote:start'))
  assert.ok((await fs.readFile(join(root, 'AGENTS.md'), 'utf8')).includes('python .rnote/rnote.py list'))
  // a second setup replaces the block instead of appending another
  await store.setup(root, { agentFiles: true })
  const again = await fs.readFile(join(root, 'CLAUDE.md'), 'utf8')
  assert.equal(again.split('<!-- rnote:start').length, 2)
  assert.equal(again, claude)
  assert.equal(await store.helperOutdated(root), false)
})

test('updateVersion changes status and result only', async () => {
  const root = await makeProject()
  await store.updateVersion(root, 'v002', { status: 'failed', result: 'val_acc 하락' })
  const v = JSON.parse(await fs.readFile(join(root, '.rnote/versions/v002.json'), 'utf8'))
  assert.equal(v.status, 'failed')
  assert.equal(v.result, 'val_acc 하락')
  assert.equal(v.title, 'SE 블록 추가')
  await assert.rejects(store.updateVersion(root, '../x', { status: 'failed' }))
})

test('thin keeps the ends and caps the length', () => {
  const series = Array.from({ length: 1000 }, (_, i) => ({ step: i }))
  const out = store.thin(series, 100)
  assert.equal(out.length, 100)
  assert.equal(out[0].step, 0)
  assert.equal(out[99].step, 999)
})

test('hparam changes stay JSON when a key is added or removed', () => {
  const changes = store.hparamChanges({ a: 1, gone: 2 }, { a: 1, added: 3 })
  assert.deepEqual(changes, [{ key: 'added', to: 3 }, { key: 'gone', from: 2 }])
  assert.deepEqual(JSON.parse(JSON.stringify(changes)), changes)
})

test('setup moves an old DL Version Tracker folder and replaces its rules block', async () => {
  const root = await makeProject({ setup: false })
  const old = 'dl' + 'vt'
  await fs.mkdir(join(root, `.${old}/versions`), { recursive: true })
  await fs.writeFile(join(root, `.${old}/versions/v001.json`), JSON.stringify({ id: 'v001', number: 1, title: '옛 기록' }))
  await fs.writeFile(join(root, `.${old}/${old}.py`), '# old helper')
  await fs.writeFile(join(root, 'AGENTS.md'), `# mine\n\n<!-- ${old}:start -->\nold rules\n<!-- ${old}:end -->\n`)
  await store.setup(root, { agentFiles: true })
  await assert.rejects(fs.access(join(root, `.${old}`)))
  await assert.rejects(fs.access(join(root, `.rnote/${old}.py`)))
  assert.deepEqual((await store.readVersions(root)).map((v) => v.title), ['옛 기록'])
  const agents = await fs.readFile(join(root, 'AGENTS.md'), 'utf8')
  assert.ok(agents.startsWith('# mine\n\n<!-- rnote:start'))
  assert.ok(!agents.includes('old rules'))
})
