import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { assert, hostError, mockHost, mountWorker, test } from 'orca/testing'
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

test('a remote workspace lists what the note reported and opens the note there', async () => {
  const root = await makeProject()
  const host = hostFor(root, { hostId: 'runtime:gpu-server' })
  const worker = await mountWorker(main, { host })
  let state = await worker.request('project.state')
  assert.deepEqual(state, { kind: 'remote', name: 'demo', workspaceId: 'list-1', versions: null, reportedAt: null, overview: null, dir: '', notes: [] })
  // the worker never touches a remote disk
  await assert.rejects(worker.request('project.setup', { agentFiles: true }))
  const versions = summarize([version(1), version(2)], [])
  await worker.request('bundle.report', { versions })
  state = await worker.request('project.state')
  assert.deepEqual(state.kind === 'remote' && state.versions?.map((v) => v.id), ['v001', 'v002'])
  assert.deepEqual(await worker.request('dashboard.open', { id: 'v002' }), { opened: true })
  assert.deepEqual(host.callsOf('editor.open')[0], { workspaceId: 'list-1', path: '.rnote/project.rnote' })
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
    tooltip: '아직 기록된 버전이 없어요. 눌러서 연구노트 열기'
  })
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('dashboard.open opens the research note at that version', async () => {
  const root = await makeProject()
  const host = hostFor(root)
  const worker = await mountWorker(main, { host })
  assert.deepEqual(await worker.request('dashboard.open', { id: 'v001' }), { opened: true })
  assert.deepEqual(host.callsOf('editor.open')[0], { workspaceId: 'list-1', path: '.rnote/project.rnote' })
  assert.deepEqual(worker.posts[worker.posts.length - 1], { event: 'dashboard.select', payload: { id: 'v001', dir: '' } })
  assert.deepEqual(await worker.request('dashboard.selected'), { id: 'v001' })
  // opening refreshes the records the note carries
  const hub = JSON.parse(await fs.readFile(join(root, '.rnote/project.rnote'), 'utf8'))
  const bundle = parseBundle(hub.records)
  assert.deepEqual(bundle?.versions.map((v) => v.id), ['v001', 'v002'])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('media.open opens a run image in an Orca tab, and nothing outside .rnote/media/', async () => {
  const root = await makeProject()
  const host = hostFor(root)
  const worker = await mountWorker(main, { host })
  await fs.mkdir(join(root, '.rnote/media/r1/samples'), { recursive: true })
  await fs.writeFile(join(root, '.rnote/media/r1/samples/3.png'), 'png')
  await fs.writeFile(join(root, 'secret.txt'), 'secret')
  await fs.symlink(join(root, 'secret.txt'), join(root, '.rnote/media/r1/link.png'))
  assert.deepEqual(await worker.request('media.open', { path: '.rnote/media/r1/samples/3.png' }), { opened: true })
  assert.deepEqual(host.callsOf('editor.open'), [{ workspaceId: 'list-1', path: '.rnote/media/r1/samples/3.png' }])
  for (const path of ['.rnote/media/../../secret.txt', 'secret.txt', '/etc/passwd', '.rnote/media/r1/link.png', '.rnote/media/r1/none.png']) {
    const r = await worker.request('media.open', { path })
    assert.equal(r.opened, false, path)
    assert.ok(r.reason, path)
  }
  assert.equal(host.callsOf('editor.open').length, 1)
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
  assert.deepEqual(state, { kind: 'remote', name: 'far-away', workspaceId: 'ctx-remote', versions: null, reportedAt: null, overview: null, dir: '', notes: [] })
  assert.deepEqual(await worker.request('dashboard.open', { id: null }), { opened: true })
  assert.deepEqual(host.callsOf('editor.open')[0], { workspaceId: 'ctx-remote', path: '.rnote/project.rnote' })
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

test('opening the hub in a project with nothing creates .rnote/project.rnote and opens it', async () => {
  const root = await makeProject({ setup: false })
  const host = hostFor(root)
  const worker = await mountWorker(main, { host })
  assert.deepEqual(await worker.request('hub.open', {}), { opened: true })
  const text = await fs.readFile(join(root, '.rnote/project.rnote'), 'utf8')
  assert.equal(JSON.parse(text).schema, 'rnote.project/1')
  assert.deepEqual(host.callsOf('editor.open')[0], { workspaceId: 'list-1', path: '.rnote/project.rnote' })
  // the hub alone is not "recording": the panel still offers setup
  const state = await worker.request('project.state')
  assert.equal(state.kind === 'ok' && state.initialized, false)
  // a second open keeps what is there
  await fs.writeFile(join(root, '.rnote/project.rnote'), '{"schema":"rnote.project/1","title":"kept"}')
  await worker.request('hub.open', {})
  assert.ok((await fs.readFile(join(root, '.rnote/project.rnote'), 'utf8')).includes('kept'))
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('a remote hub is created through a short-lived terminal, once', async () => {
  const root = await makeProject({ setup: false })
  let reads = 0
  const host = mockHost({
    storage: { lang: 'ko' },
    results: {
      'workspace.readContext': { workspaceId: 'ctx-1', branch: 'main', displayName: 'demo', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'list-1', kind: 'folder', name: 'demo', path: '/srv/demo', branch: 'main', hostId: 'runtime:gpu' }], truncated: false },
      'statusBar.update': { ok: true },
      'editor.open': { opened: true },
      'terminal.create': { terminalId: 'term-1' },
      'terminal.read': () => ({ lines: ++reads < 2 ? ['$ mkdir -p .rnote && …'] : ['$ mkdir -p .rnote && …', 'RNOTE_HUB_READY'], truncated: false }),
      'terminal.close': { closed: true }
    }
  })
  const worker = await mountWorker(main, { host })
  assert.deepEqual(await worker.request('hub.open', {}), { opened: true })
  const created = host.callsOf('terminal.create') as { workspaceId: string; command: string }[]
  assert.equal(created.length, 1)
  assert.equal(created[0].workspaceId, 'list-1')
  assert.ok(created[0].command.includes('.rnote/project.rnote'))
  assert.deepEqual(host.callsOf('terminal.close'), [{ terminalId: 'term-1' }])
  assert.deepEqual(host.callsOf('editor.open')[0], { workspaceId: 'list-1', path: '.rnote/project.rnote' })
  await worker.request('hub.open', {})
  assert.equal(host.callsOf('terminal.create').length, 1) // remembered
  void root
  await worker.deactivate()
})

test('asking an agent launches it in the focused workspace with the prompt', async () => {
  const root = await makeProject()
  const host = mockHost({
    storage: { lang: 'en' },
    results: {
      'workspace.readContext': { workspaceId: 'ctx-1', branch: 'main', displayName: 'demo', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'list-1', kind: 'folder', name: 'demo', path: root, branch: 'main', hostId: 'local' }], truncated: false },
      'statusBar.update': { ok: true },
      'agent.launch': { terminalId: 't-9' }
    }
  })
  const worker = await mountWorker(main, { host })
  assert.deepEqual(await worker.request('agent.ask', { agent: 'codex', prompt: 'hello' }), { ok: true })
  assert.deepEqual(host.callsOf('agent.launch'), [{ workspaceId: 'list-1', agent: 'codex', prompt: 'hello' }])
  const bad = await worker.request('agent.ask', { agent: 'nobody' as 'codex', prompt: 'x' })
  assert.equal(bad.ok, false)
  await worker.deactivate()
})

test('when no terminal can be opened remotely, the hub offers a manual command and diagnostics', async () => {
  const host = mockHost({
    storage: { lang: 'en' },
    results: {
      'workspace.readContext': { workspaceId: 'ctx-1', branch: 'main', displayName: 'demo', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'list-1', kind: 'folder', name: 'demo', path: '/srv/demo', branch: 'main', hostId: 'runtime:gpu' }], truncated: false },
      'statusBar.update': { ok: true },
      'editor.open': { opened: true },
      'terminal.create': () => { throw hostError('invalid_params', 'no workspace has this id') },
      'agent.launch': () => { throw hostError('invalid_params', 'no workspace has this id') }
    }
  })
  const worker = await mountWorker(main, { host })
  const r = await worker.request('hub.open', {})
  assert.equal(r.opened, false)
  assert.ok(r.manual?.includes('.rnote/project.rnote'))
  const diag = JSON.parse(r.detail ?? '{}')
  assert.deepEqual(diag.attempts.map((a: { workspaceId: string }) => a.workspaceId), ['list-1', 'ctx-1'])
  assert.equal(diag.project.hostId, 'runtime:gpu')
  assert.equal(host.callsOf('editor.open').length, 0) // never opens a missing file
  // the person ran the command: open without creating
  assert.deepEqual(await worker.request('hub.open', { created: true }), { opened: true })
  assert.deepEqual(host.callsOf('editor.open')[0], { workspaceId: 'list-1', path: '.rnote/project.rnote' })
  const ask = await worker.request('agent.ask', { agent: 'claude', prompt: 'p' })
  assert.equal(ask.ok, false)
  assert.ok(ask.detail?.includes('agent.launch'))
  await worker.deactivate()
})

test('a server workspace this PC does not list opens the hub and keeps the one-time command as a hint', async () => {
  const host = mockHost({
    storage: { lang: 'ko' },
    results: {
      'workspace.readContext': { workspaceId: 'repo-1::/srv/proj', branch: 'main', displayName: 'proj', terminals: [] },
      'workspace.list': { workspaces: [], truncated: false },
      'statusBar.update': { ok: true },
      'editor.open': { opened: true },
      'terminal.create': { terminalId: 'never' },
      'agent.launch': () => { throw hostError('invalid_params', 'no workspace has this id') }
    }
  })
  const worker = await mountWorker(main, { host })
  // the file may already be there (made from another computer): open it, with the command as a hint
  const r = await worker.request('hub.open', {})
  assert.equal(r.opened, true)
  assert.ok(r.reason?.includes('서버에 있는 연구노트'))
  assert.ok(r.manual?.includes('[ -e .rnote/project.rnote ]'))
  assert.equal(host.callsOf('terminal.create').length, 0)
  assert.equal(host.callsOf('editor.open').length, 1)
  // once the hub shows a real file, the hint is gone
  assert.deepEqual(await worker.request('hub.seen'), { ok: true })
  assert.deepEqual(await worker.request('hub.open', {}), { opened: true })
  assert.deepEqual(await worker.request('hub.open', { created: true }), { opened: true })
  const ask = await worker.request('agent.ask', { agent: 'claude', prompt: 'p' })
  assert.equal(ask.reason, '서버 프로젝트라 이 PC에서 Claude를 직접 실행할 수 없어요.')
  await worker.deactivate()
})

test('diagnostics list what Orca reports, with hosts counted', async () => {
  const root = await makeProject()
  const host = hostFor(root, { hostId: 'runtime:gpu' })
  const worker = await mountWorker(main, { host })
  const { text } = await worker.request('diag.dump')
  const d = JSON.parse(text)
  assert.equal(d.context.workspaceId, 'ctx-1')
  assert.equal(d.matched, 'list-1')
  assert.deepEqual(d.workspaces.byHost, { local: 1, 'runtime:gpu': 1 })
  assert.equal(d.workspaces.rows.length, 2)
  await worker.deactivate()
})

test('a chosen model and effort reach only the launch this plugin started', async () => {
  const root = await makeProject()
  const event = (agent: string) => ({ agent, workspaceId: 'list-1', workspaceKind: 'folder' as const, command: agent, env: { KEEP: '1' } })
  let release: (() => void) | null = null
  const host = mockHost({
    storage: { lang: 'en' },
    results: {
      'workspace.readContext': { workspaceId: 'ctx-1', branch: 'main', displayName: 'demo', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'list-1', kind: 'folder', name: 'demo', path: root, branch: 'main', hostId: 'local' }], truncated: false },
      'statusBar.update': { ok: true },
      // held open so the test can run Orca's launch hook while agent.launch is in flight
      'agent.launch': () => new Promise((resolve) => { release = () => resolve({ terminalId: 't-1' }) })
    }
  })
  const worker = await mountWorker(main, { host })
  const launchWith = async (agent: 'claude' | 'codex', model: string, effort: string) => {
    release = null
    const asked = worker.request('agent.ask', { agent, prompt: 'p', model, effort })
    for (let i = 0; i < 200 && !release; i++) await new Promise((r) => setTimeout(r, 5))
    // the mock's fire() also waits for in-flight host calls, so let the hook run, then end the launch
    const fired = worker.hooks.fire('agent.launch.before', event(agent))
    await new Promise((r) => setTimeout(r, 50))
    ;(release as (() => void) | null)?.()
    const decision = await fired
    await asked
    assert.equal(decision.kind, 'continue')
    return decision.kind === 'continue' ? decision.event : null
  }
  const claude = await launchWith('claude', 'claude-opus-5-5[1m]', 'high')
  assert.deepEqual(claude?.env, { KEEP: '1', ANTHROPIC_MODEL: 'claude-opus-5-5[1m]', CLAUDE_CODE_EFFORT_LEVEL: 'high' })
  assert.equal(claude?.command, 'claude')
  assert.equal((await launchWith('codex', 'gpt-6.2-sol', 'xhigh'))?.command, 'codex -m gpt-6.2-sol -c model_reasoning_effort=xhigh')
  assert.equal((await launchWith('codex', 'x; rm -rf ~', 'loud'))?.command, 'codex') // dropped, never on the command line
  // a launch the person starts on their own is left alone
  const own = await worker.hooks.fire('agent.launch.before', event('claude'))
  assert.equal(own.kind, 'continue')
  if (own.kind === 'continue') assert.deepEqual(own.event.env, { KEEP: '1' })
  await worker.deactivate()
})

test("a conversation's agent is launched with chat_wait.py ready beside the note", async () => {
  const root = await makeProject()
  const host = mockHost({
    storage: { lang: 'ko' },
    results: {
      'workspace.readContext': { workspaceId: 'ctx-1', branch: 'main', displayName: 'demo', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'list-1', kind: 'folder', name: 'demo', path: root, branch: 'main', hostId: 'local' }], truncated: false },
      'statusBar.update': { ok: true },
      'agent.launch': { terminalId: 'term-1' }
    }
  })
  const worker = await mountWorker(main, { host })
  const input = { agent: 'claude' as const, chat: 'c-abc123', prompt: 'FULL PROMPT' }
  assert.deepEqual(await worker.request('chat.send', input), { ok: true, terminalId: 'term-1' })
  assert.equal((host.callsOf('agent.launch')[0] as { prompt: string }).prompt, 'FULL PROMPT')
  assert.ok((await fs.readFile(join(root, '.rnote/agent/chat_wait.py'), 'utf8')).startsWith('#!/usr/bin/env python3'))
  assert.equal(host.callsOf('terminal.sendText').length, 0) // nothing is ever typed into a terminal
  // malformed conversation ids never reach a launch
  assert.equal((await worker.request('chat.send', { ...input, chat: 'x; rm' })).ok, false)
  assert.equal(host.callsOf('agent.launch').length, 1)
  await worker.deactivate()
})

test('a prompt longer than agent.launch takes goes through a file in the project', async () => {
  const root = await makeProject()
  const host = mockHost({
    storage: { lang: 'ko' },
    results: {
      'workspace.readContext': { workspaceId: 'ctx-1', branch: 'main', displayName: 'demo', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'list-1', kind: 'folder', name: 'demo', path: root, branch: 'main', hostId: 'local' }], truncated: false },
      'statusBar.update': { ok: true },
      'agent.launch': { terminalId: 'term-1' }
    }
  })
  const worker = await mountWorker(main, { host })
  const long = `연구노트 대화 요청이에요.\n${'가'.repeat(9000)}`
  const r = await worker.request('chat.send', { agent: 'claude' as const, chat: 'c-long01', prompt: long })
  assert.equal(r.ok, true)
  const sent = (host.callsOf('agent.launch')[0] as { prompt: string }).prompt
  assert.ok(sent.length < 4096)
  const path = /(\.rnote\/agent\/p-\d+-[a-z0-9]+\.md)/.exec(sent)?.[1]
  assert.ok(path, sent)
  assert.equal(await fs.readFile(join(root, path), 'utf8'), long)
  assert.equal(await fs.readFile(join(root, '.rnote/agent/.gitignore'), 'utf8'), '*\n')
  await worker.deactivate()
})

test("a request from another project's note never starts an agent in the focused project", async () => {
  const root = await makeProject()
  await fs.mkdir(join(root, '.rnote'), { recursive: true })
  await fs.writeFile(join(root, '.rnote/project.rnote'), JSON.stringify({ schema: 'rnote.project/1', createdAt: '2026-12-15T06:40:01.132Z' }))
  const host = mockHost({
    storage: { lang: 'ko' },
    results: {
      'workspace.readContext': { workspaceId: 'ctx-1', branch: 'main', displayName: 'demo', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'list-1', kind: 'folder', name: 'demo', path: root, branch: 'main', hostId: 'local' }], truncated: false },
      'statusBar.update': { ok: true },
      'agent.launch': { terminalId: 'term-1' }
    }
  })
  const worker = await mountWorker(main, { host })
  const other = await worker.request('chat.send', { agent: 'claude' as const, chat: 'c-abc123', prompt: 'P', note: '2025-01-01T00:00:00.000Z' })
  assert.equal(other.ok, false)
  assert.ok(other.reason?.includes('demo'))
  assert.equal((await worker.request('agent.ask', { agent: 'claude' as const, prompt: 'P', note: '2025-01-01T00:00:00.000Z' })).ok, false)
  assert.equal(host.callsOf('agent.launch').length, 0)
  assert.equal((await worker.request('chat.send', { agent: 'claude' as const, chat: 'c-abc123', prompt: 'P', note: '2026-12-15T06:40:01.132Z' })).ok, true)
  assert.equal(host.callsOf('agent.launch').length, 1)
  await worker.deactivate()
})

test('a new project in an empty folder gets an empty note, once; nothing else does', async () => {
  const dir = await makeProject({ setup: false })
  const at = async (name: string, file?: string) => {
    await fs.mkdir(join(dir, name))
    if (file) await fs.writeFile(join(dir, name, file), '')
    return join(dir, name)
  }
  const paths = { old: await at('old'), fresh: await at('fresh'), code: await at('code', 'a.py'), hidden: await at('hidden', '.env'), tree: await at('tree'), remote: await at('remote') }
  const row = (id: keyof typeof paths, extra = {}) => ({ id, kind: 'folder' as const, name: id, path: paths[id], branch: null, hostId: 'local', ...extra })
  const host = (storage: Record<string, unknown>) =>
    mockHost({
      storage: { lang: 'ko', ...storage } as never,
      results: {
        'workspace.readContext': null,
        'workspace.list': { workspaces: [row('old'), row('fresh'), row('code'), row('hidden'), row('tree', { kind: 'worktree' }), row('remote', { hostId: 'runtime:gpu' })], truncated: false },
        'statusBar.update': { ok: true }
      }
    })
  const made = async () => {
    const out: string[] = []
    for (const [id, path] of Object.entries(paths)) if (await fs.access(join(path, '.rnote/project.rnote')).then(() => true, () => false)) out.push(id)
    return out
  }
  const pass = async (storage: Record<string, unknown>, done: () => Promise<boolean>) => {
    const worker = await mountWorker(main, { host: host(storage) })
    for (let i = 0; i < 100 && !(await done()); i++) await new Promise((r) => setTimeout(r, 20))
    await new Promise((r) => setTimeout(r, 200)) // room for a note that should not be made
    await worker.deactivate()
  }
  // the first pass ever only remembers what is there
  await pass({}, async () => false)
  assert.deepEqual(await made(), [])
  await pass({ knownProjects: ['old'] }, async () => (await made()).length > 0)
  assert.deepEqual(await made(), ['fresh'])
  // removed by the person: it stays removed
  await fs.rm(join(paths.fresh, '.rnote'), { recursive: true })
  await pass({ knownProjects: ['old', 'fresh', 'code', 'hidden'] }, async () => false)
  assert.deepEqual(await made(), [])
})
