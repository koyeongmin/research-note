// The records the research note carries: TS (worker) and Python (rnote.py on a remote server) must write the same.
import { execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { detailOf, makeBundle, parseBundle, summarize } from './derive'
import { archV1, makeProject, run, version } from './fixtures'
import * as store from './store'

test('makeBundle thins series and keeps one architecture per version', () => {
  const metrics = Array.from({ length: 1000 }, (_, i) => ({ step: i, loss: 1 / (i + 1) }))
  const runs = [run('a', 'v001', { metrics }), run('b', 'v001', { architecture: archV1 }), run('c', 'v002', { architecture: null })]
  const b = makeBundle([version(1), version(2)], runs, 'now')
  assert.equal(b.runs[0].metrics.length, 400)
  assert.equal(b.runs[0].architecture, null) // b is newer and has one
  assert.ok(b.runs[1].architecture)
  const back = parseBundle(JSON.stringify(b))!
  assert.equal(detailOf(back.versions, back.runs, 'v001')?.architectureSource, 'run')
  assert.equal(parseBundle('Research Note dashboard.'), null)
  assert.equal(parseBundle('{"schema":"other"}'), null)
})

test('the records go into the research note file; the old dashboard file goes away', async () => {
  const root = await makeProject()
  await fs.writeFile(join(root, '.rnote/dashboard.rnote'), '{}')
  await store.setup(root, { agentFiles: false })
  await store.ensureHub(root)
  assert.equal(await store.writeBundle(root), true)
  const b = parseBundle((await store.readHub(root))!.records)!
  assert.deepEqual(summarize(b.versions, b.runs).map((v) => v.id), ['v001', 'v002'])
  await assert.rejects(fs.access(join(root, '.rnote/dashboard.rnote')))
  assert.equal(await store.writeBundle(root), false, 'unchanged records are not written again')
  assert.equal(await fs.readFile(join(root, '.rnote/.gitignore'), 'utf8'), '*.tmp\n')
})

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

test('rnote.py install and new write the same records into the note', async () => {
  const py = python()
  if (!py) return // no python on this machine
  const root = await makeProject({ setup: false })
  await fs.writeFile(join(root, 'CLAUDE.md'), '# mine\n')
  const helper = new URL('../python/rnote.py', import.meta.url).pathname
  const out = execFileSync(py, [helper, 'install', root], { encoding: 'utf8' })
  assert.ok(out.includes('CLAUDE.md'))
  assert.ok((await fs.readFile(join(root, 'CLAUDE.md'), 'utf8')).startsWith('# mine\n\n<!-- rnote:start'))
  await fs.access(join(root, '.rnote/AGENT_GUIDE.md'))
  await store.ensureHub(root)
  execFileSync(py, [join(root, '.rnote/rnote.py'), '--root', root, 'new', '--person', '--title', 'SE 추가', '--hparam', 'lr=0.0003', '--author', 'codex'])
  const text = (await store.readHub(root))!.records
  const b = parseBundle(text)
  assert.ok(b, 'python wrote the records')
  assert.equal(await store.writeBundle(root), false, 'the worker reads the same records')
  const s = summarize(b!.versions, b!.runs)
  assert.deepEqual(s.map((v) => [v.id, v.title, v.author]), [['v001', 'SE 추가', 'codex']])
  assert.deepEqual(detailOf(b!.versions, b!.runs)?.hparams, { lr: 0.0003 })
})
