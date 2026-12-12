import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { parseBundle, summarize } from './derive'
import { makeProject, version } from './fixtures'
import * as main from './worker'
import { matchWorkspace } from './worker'

function hostFor(root: string, extra: { hostId?: string; noContext?: boolean; lang?: 'ko' | 'en' } = {}) {
  return mockHost({
    storage: { lang: extra.lang ?? 'ko' },
    results: {
      'workspace.readContext': extra.noContext ? null : { workspaceId: 'ctx-1', branch: 'main', displayName: 'demo', terminals: [] },
      'workspace.list': {
        workspaces: [
          { id: 'other', kind: 'folder', name: 'other', path: '/nowhere', branch: null, hostId: 'local' },
          { id: 'list-1', kind: 'folder', name: 'demo', path: root, branch: 'main', hostId: extra.hostId ?? 'local' }
        ],
        truncated: false
      },
      'statusBar.update': { ok: true },
      'editor.open': { opened: true }
    }
  })
}

test('resolves the focused workspace by name and branch when ids differ', async () => {
  const root = await makeProject()
  const worker = await mountWorker(main, { host: hostFor(root) })
  const state = await worker.request('project.state')
  assert.equal(state.kind, 'ok')
  if (state.kind === 'ok') {
    assert.equal(state.root, root)
    assert.equal(state.workspaceId, 'list-1')
    assert.equal(state.initialized, true)
    assert.deepEqual(state.versions.map((v) => v.id), ['v001', 'v002'])
  }
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('reports no workspace plainly', async () => {
  const root = await makeProject()
  const worker = await mountWorker(main, { host: hostFor(root, { noContext: true }) })
  assert.deepEqual(await worker.request('project.state'), { kind: 'no-workspace' })
  await worker.deactivate()
})

test('a remote workspace lists what the dashboard reported and opens the bundle there', async () => {
  const root = await makeProject()
  const host = hostFor(root, { hostId: 'runtime:gpu-server' })
  const worker = await mountWorker(main, { host })
  let state = await worker.request('project.state')
  assert.deepEqual(state, { kind: 'remote', name: 'demo', workspaceId: 'list-1', versions: null, reportedAt: null })
  // the worker never touches a remote disk
  await assert.rejects(worker.request('project.setup', { agentFiles: true }))
  const versions = summarize([version(1), version(2)], [])
  await worker.request('bundle.report', { versions })
  state = await worker.request('project.state')
  assert.deepEqual(state.kind === 'remote' && state.versions?.map((v) => v.id), ['v001', 'v002'])
  assert.deepEqual(await worker.request('dashboard.open', { id: 'v002' }), { opened: true })
  assert.deepEqual(host.callsOf('editor.open')[0], { workspaceId: 'list-1', path: '.rnote/dashboard.rnote' })
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('setup creates .rnote and the status bar shows the newest version', async () => {
  const root = await makeProject({ setup: false })
  const host = hostFor(root)
  const worker = await mountWorker(main, { host })
  const before = await worker.request('project.state')
  assert.equal(before.kind === 'ok' && before.initialized, false)
  const after = await worker.request('project.setup', { agentFiles: false })
  assert.equal(after.kind === 'ok' && after.initialized, true)
  await fs.access(join(root, '.rnote/rnote.py'))
  await assert.rejects(fs.access(join(root, 'CLAUDE.md')))
  const updates = host.callsOf('statusBar.update')
  assert.deepEqual(updates[updates.length - 1], {
    id: 'rnote',
    visible: true,
    text: '연구노트 · 버전 0',
    tone: 'neutral',
    tooltip: '아직 기록된 버전이 없어요. 눌러서 대시보드 열기'
  })
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('dashboard.open opens the dashboard file and remembers the version', async () => {
  const root = await makeProject()
  const host = hostFor(root)
  const worker = await mountWorker(main, { host })
  assert.deepEqual(await worker.request('dashboard.open', { id: 'v001' }), { opened: true })
  assert.deepEqual(host.callsOf('editor.open')[0], { workspaceId: 'list-1', path: '.rnote/dashboard.rnote' })
  assert.deepEqual(worker.posts[worker.posts.length - 1], { event: 'dashboard.select', payload: { id: 'v001' } })
  assert.deepEqual(await worker.request('dashboard.selected'), { id: 'v001' })
  // opening refreshes the bundle the editor reads
  const bundle = parseBundle(await fs.readFile(join(root, '.rnote/dashboard.rnote'), 'utf8'))
  assert.deepEqual(bundle?.versions.map((v) => v.id), ['v001', 'v002'])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('version.update writes status from the panel', async () => {
  const root = await makeProject()
  const worker = await mountWorker(main, { host: hostFor(root) })
  const state = await worker.request('version.update', { id: 'v002', status: 'failed', result: '나빠짐' })
  assert.equal(state.kind === 'ok' && state.versions[1].status, 'failed')
  const detail = await worker.request('version.detail', { id: 'v002' })
  assert.equal(detail?.version.result, '나빠짐')
  await worker.deactivate()
})

test('a write under .rnote is posted to open panels', async () => {
  const root = await makeProject()
  const worker = await mountWorker(main, { host: hostFor(root) })
  await worker.request('project.state') // starts the watch
  const before = worker.posts.length
  await fs.writeFile(join(root, '.rnote/versions/v003.json'), '{}')
  for (let i = 0; i < 40 && worker.posts.length === before; i++) await new Promise((r) => setTimeout(r, 50))
  assert.deepEqual(worker.posts[worker.posts.length - 1], { event: 'history.changed', payload: { root } })
  await worker.deactivate()
})

test('matchWorkspace tolerates ids and names that differ between context and list', () => {
  const rows = [
    { id: 'runtime:abc::/srv/proj-a', name: 'proj-a', path: '/srv/proj-a', branch: 'main', hostId: 'runtime:abc' },
    { id: 'runtime:abc::/srv/data/proj-b', name: 'Project B', path: '/srv/data/proj-b', branch: null, hostId: 'runtime:abc' }
  ]
  assert.equal(matchWorkspace({ workspaceId: '/srv/proj-a', displayName: 'x', branch: '' }, rows)?.name, 'proj-a') // contained id
  assert.equal(matchWorkspace({ workspaceId: 'zzz', displayName: 'proj-b', branch: '' }, rows)?.name, 'Project B') // folder name
  assert.equal(matchWorkspace({ workspaceId: 'zzz', displayName: 'nothing', branch: '' }, rows), undefined)
})

test('an unlisted workspace is treated as remote and opened by its context id', async () => {
  const host = mockHost({
    results: {
      'workspace.readContext': { workspaceId: 'ctx-remote', branch: 'main', displayName: 'far-away', terminals: [] },
      'workspace.list': { workspaces: [], truncated: false },
      'statusBar.update': { ok: true },
      'editor.open': { opened: true }
    }
  })
  const worker = await mountWorker(main, { host })
  const state = await worker.request('project.state')
  assert.deepEqual(state, { kind: 'remote', name: 'far-away', workspaceId: 'ctx-remote', versions: null, reportedAt: null })
  assert.deepEqual(await worker.request('dashboard.open', { id: null }), { opened: true })
  assert.deepEqual(host.callsOf('editor.open')[0], { workspaceId: 'ctx-remote', path: '.rnote/dashboard.rnote' })
  await worker.deactivate()
})

test('the worker writes the status bar and agent rules in the chosen language', async () => {
  const root = await makeProject({ setup: false })
  const host = hostFor(root, { lang: 'en' })
  const worker = await mountWorker(main, { host })
  await worker.request('project.setup', { agentFiles: true })
  const updates = host.callsOf('statusBar.update') as { text?: string }[]
  assert.equal(updates[updates.length - 1].text, 'Research Note · 0 versions')
  assert.ok((await fs.readFile(join(root, 'CLAUDE.md'), 'utf8')).includes('## Experiment version records (Research Note)'))
  assert.ok((await fs.readFile(join(root, '.rnote/AGENT_GUIDE.md'), 'utf8')).startsWith('# Experiment version rules'))
  await worker.deactivate()
})
