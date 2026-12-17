// Several notes in one project, one per folder: the folder rules, making a note (here and through
// the server helper), what the prompt tells an agent about the folder, and rnote.py keeping each
// note's code apart (the top note leaves the other notes' folders out; snapshot refs don't clash).
import { execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { rnotePy } from './generated/assets'
import { helperPass, resetHelperState } from './helper'
import { emptyHub, encodeHub, HELPER_PROTOCOL, normalizeHub, type AgentRequest } from './hub'
import { cleanNoteDir, encodeNotes, noteDirProblem, noteHubPath, noteLabel, normNotes, suggestNoteDir } from './notes'
import { buildPrompt, waitCommand } from './prompts'
import * as store from './store'
import { PLUGIN_VERSION } from './version'
import * as main from './worker'

const NOW = Date.parse('2026-12-17T06:00:00Z')

test('a note folder is up to three plain names inside the project', () => {
  assert.equal(cleanNoteDir(''), '')
  assert.equal(cleanNoteDir('paper-b/'), 'paper-b')
  assert.equal(cleanNoteDir('./exp\\cifar'), 'exp/cifar')
  for (const bad of ['../x', 'a/../b', '/abs', '.hidden', 'a/.git', 'venv', 'a b', 'x.', 'a/b/c/d', 'a;rm', 42, null]) {
    assert.equal(cleanNoteDir(bad), null, String(bad))
  }
  assert.equal(noteHubPath(''), '.rnote/project.rnote')
  assert.equal(noteHubPath('exp/b'), 'exp/b/.rnote/project.rnote')
  assert.equal(noteDirProblem('b', ['', 'a']), '')
  assert.equal(noteDirProblem('a', ['', 'a']), 'taken')
  assert.equal(noteDirProblem('a/x', ['a']), 'nested')
  assert.equal(noteDirProblem('exp', ['exp/a']), 'nested')
  assert.equal(noteDirProblem('', []), 'bad')
  assert.equal(noteDirProblem('../up', []), 'bad')
})

test('a new note gets a folder name from its title, else note-2, note-3', () => {
  assert.equal(suggestNoteDir('Low-Res Classification: Part 2', []), 'low-res-classification-part-2')
  assert.equal(suggestNoteDir('저해상도 분류', []), 'note-2')
  assert.equal(suggestNoteDir('저해상도 분류', ['note-2']), 'note-3')
  assert.equal(suggestNoteDir('Second paper', ['second-paper']), 'second-paper-2')
  assert.equal(noteLabel({ dir: 'b', title: '' }, 'Project note'), 'b')
  assert.equal(noteLabel({ dir: '', title: '' }, 'Project note'), 'Project note')
})

test('the registry keeps valid folders once, and never lists the top note', () => {
  const notes = normNotes({ notes: [{ dir: 'a', title: ' A ' }, { dir: 'a', title: 'dup' }, { dir: '../x' }, { dir: '' }, 'junk'] })
  assert.deepEqual(notes, [{ dir: 'a', title: 'A', createdAt: '' }, { dir: '', title: '', createdAt: '' }])
  assert.deepEqual(JSON.parse(encodeNotes(notes)).notes, [{ dir: 'a', title: 'A', createdAt: '' }])
})

test("a note's folder, the project's notes and a note request survive the file", () => {
  const hub = emptyHub('t0')
  hub.dir = 'paper-b'
  hub.notes = [{ dir: '', title: 'Main', createdAt: 't0' }, { dir: 'paper-b', title: 'B', createdAt: 't1' }]
  hub.requests = [{ id: 'q-1', agent: 'note', prompt: 'c', status: 'pending', createdAt: 't', nonce: 'n', handledAt: '', error: '', kind: 'note', note: { dir: 'c', title: 'C' } }]
  const back = normalizeHub(encodeHub(hub))
  assert.equal(back.dir, 'paper-b')
  assert.deepEqual(back.notes, hub.notes)
  assert.deepEqual(back.requests[0].note, { dir: 'c', title: 'C' })
  // a hostile folder in the file is dropped
  const bad = normalizeHub(JSON.stringify({ dir: '../../etc', requests: [{ ...hub.requests[0], note: { dir: '../x', title: 'x' } }] }))
  assert.equal(bad.dir, '')
  assert.equal(bad.requests[0]?.note, undefined)
  // the top note writes neither
  assert.ok(!('dir' in JSON.parse(encodeHub(emptyHub('t0')))))
})

test('making a note writes its folder, file, helper and registry entry, and refuses clashes', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'rnote-notes-'))
  await store.setup(root, { agentFiles: false, lang: 'en' })
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(emptyHub('t0')))
  await fs.mkdir(join(root, 'existing'))
  await fs.writeFile(join(root, 'existing/model.py'), 'x = 1\n')
  const made = await store.createNote(root, { dir: 'existing', title: 'Second paper' }, 'en', new Date(NOW))
  assert.deepEqual(made, { dir: 'existing', title: 'Second paper', createdAt: new Date(NOW).toISOString() })
  const hub = (await store.readHub(join(root, 'existing')))!
  assert.deepEqual([hub.title, hub.dir, hub.createdAt], ['Second paper', 'existing', new Date(NOW).toISOString()])
  assert.ok(await store.isInitialized(join(root, 'existing')))
  assert.equal(await fs.readFile(join(root, 'existing/model.py'), 'utf8'), 'x = 1\n') // its code stays
  assert.ok((await fs.stat(join(root, 'existing/paper'))).isDirectory())
  assert.deepEqual((await store.listNotes(root)).map((n) => [n.dir, n.title]), [['', ''], ['existing', 'Second paper']])
  for (const [dir, code] of [['existing', 'taken'], ['existing/sub', 'nested'], ['../out', 'bad'], ['.rnote', 'bad']] as const) {
    await assert.rejects(store.createNote(root, { dir, title: '' }, 'en'), (e: unknown) => e instanceof store.NoteError && e.code === code)
  }
  // a link must not carry a note out of the project
  const outside = await fs.mkdtemp(join(tmpdir(), 'rnote-out-'))
  await fs.symlink(outside, join(root, 'link'))
  await assert.rejects(store.createNote(root, { dir: 'link', title: '' }, 'en'), (e: unknown) => e instanceof store.NoteError && e.code === 'bad')
  assert.deepEqual(await fs.readdir(outside), [])
})

test('the server helper stamps where a note is and makes one a PC queued', async () => {
  resetHelperState()
  const root = await fs.mkdtemp(join(tmpdir(), 'rnote-notes-'))
  await fs.mkdir(join(root, '.rnote'))
  const hub = emptyHub('t0')
  hub.helper = { protocol: HELPER_PROTOCOL, version: PLUGIN_VERSION, nonce: 'n1', seenAt: '' }
  const ask = (id: string, dir: string): AgentRequest => ({ id, agent: 'note', prompt: dir, status: 'pending', createdAt: new Date(NOW - 5000).toISOString(), nonce: 'n1', handledAt: '', error: '', kind: 'note', note: { dir, title: 'T' } })
  hub.requests = [ask('q-1', 'b'), ask('q-2', 'b')]
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))
  const made: string[] = []
  const notes = [{ dir: '', title: '', createdAt: 't0' }]
  const place = {
    dir: '',
    notes,
    create: async (n: { dir: string }) => {
      if (made.includes(n.dir)) throw new Error('taken')
      made.push(n.dir)
    }
  }
  const launch = async () => assert.fail('a note request never launches an agent')
  const r = await helperPass(root, launch, PLUGIN_VERSION, () => NOW, [], undefined, null, null, place)
  assert.deepEqual([r.launched, r.notes], [0, true])
  assert.deepEqual(made, ['b'])
  const after = (await store.readHub(root))!
  assert.deepEqual(after.requests.map((x) => [x.id, x.status]), [['q-1', 'sent'], ['q-2', 'failed']])
  assert.deepEqual([after.dir, after.notes], ['', notes])
  // without a way to make notes (an older helper), the request is not taken as an agent's
  resetHelperState()
  after.requests = [{ ...ask('q-3', 'c'), nonce: after.helper!.nonce }]
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(after))
  await helperPass(root, launch, PLUGIN_VERSION, () => NOW)
  assert.notEqual((await store.readHub(root))!.requests.find((x) => x.id === 'q-3')?.status, 'sent')
})

test("an agent asked from a folder's note works in that folder, and leaves the others alone", () => {
  const hub = emptyHub('2026-12-17T06:00:00.000Z')
  hub.design.chatId = 'c-abc123'
  hub.dir = 'paper-b'
  hub.notes = [{ dir: '', title: '', createdAt: '' }, { dir: 'paper-b', title: '', createdAt: '' }, { dir: 'exp/c', title: '', createdAt: '' }]
  const ko = buildPrompt({ kind: 'chat' }, hub, 'claude', 'ko')
  assert.ok(ko.includes('cd paper-b'))
  assert.ok(ko.includes('exp/c/'))
  const en = buildPrompt({ kind: 'chat' }, hub, 'codex', 'en')
  assert.ok(en.includes('First cd paper-b and run every command there'))
  assert.ok(waitCommand(hub, 'codex', 'en').startsWith('cd paper-b && python3 .rnote/agent/chat_wait.py'))
  // the top note names its sibling folders
  const top = { ...hub, dir: '' }
  const t = buildPrompt({ kind: 'chat' }, top, 'claude', 'en')
  assert.ok(t.includes('other research notes\' folders (paper-b/, exp/c/)'))
  assert.ok(!t.includes('cd paper-b'))
  assert.ok(waitCommand(top, 'codex', 'en').startsWith('python3 '))
  // a folder that isn't one never reaches a command line
  const bad = { ...hub, dir: 'x; rm -rf ~' }
  assert.ok(!buildPrompt({ kind: 'chat' }, bad, 'claude', 'en').includes('cd x'))
  assert.equal(normalizeHub(encodeHub(bad)).dir, '') // and the file never holds one
  assert.ok(!waitCommand(bad, 'codex', 'en').includes('rm'))
  // a single note says nothing about folders
  assert.ok(!buildPrompt({ kind: 'chat' }, emptyHub('t0'), 'claude', 'en').includes('cd '))
})

const GIT_ENV = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' }

test("rnote.py: the top note's code leaves the other notes out, and each note's snapshots keep their own refs", async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'rnote-notes-py-'))
  const git = (...a: string[]) => execFileSync('git', a, { cwd: root, env: { ...process.env, ...GIT_ENV } }).toString()
  git('init', '-q')
  await fs.mkdir(join(root, '.rnote'))
  await fs.writeFile(join(root, '.rnote/rnote.py'), rnotePy)
  await fs.writeFile(join(root, 'train.py'), 'print(1)\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'start')
  const py = (args: string[], cwd = root) => execFileSync('python3', [join(root, '.rnote/rnote.py'), ...args], { cwd, env: { ...process.env, ...GIT_ENV, RNOTE_LANG: 'en', LANG: 'C' } }).toString()
  py(['note', 'new', 'paper-b', '--title', 'B', '--lang', 'en'])
  assert.deepEqual(JSON.parse(await fs.readFile(join(root, '.rnote/notes.json'), 'utf8')).notes.map((n: { dir: string }) => n.dir), ['paper-b'])
  const hub = JSON.parse(await fs.readFile(join(root, 'paper-b/.rnote/project.rnote'), 'utf8'))
  assert.deepEqual([hub.dir, hub.title], ['paper-b', 'B'])
  await fs.writeFile(join(root, 'paper-b/model.py'), 'b = 1\n')
  await fs.writeFile(join(root, 'top.py'), 't = 1\n')
  assert.match(py(['note'], join(root, 'paper-b')), /\* paper-b\//)
  assert.throws(() => execFileSync('python3', [join(root, '.rnote/rnote.py'), 'note', 'new', 'paper-b/x'], { cwd: root, stdio: 'pipe' }))
  // each note's code, as its snapshot keeps it, and where the snapshot goes
  const script = [
    'import json, subprocess, sys',
    `sys.path.insert(0, ${JSON.stringify(join(root, '.rnote'))})`,
    'import rnote',
    'out = {}',
    `for name, r in (("top", ${JSON.stringify(root)}), ("b", ${JSON.stringify(join(root, 'paper-b'))})):`,
    '    snap = rnote.snapshot_code(r, "v001")',
    '    files = subprocess.run(["git", "ls-tree", "-r", "--full-tree", "--name-only", snap["commit"]], cwd=r, capture_output=True, text=True).stdout.split()',
    '    out[name] = {"ref": snap["ref"], "files": files}',
    'print(json.dumps(out))'
  ].join('\n')
  const out = JSON.parse(execFileSync('python3', ['-c', script], { cwd: root, env: { ...process.env, ...GIT_ENV } }).toString())
  assert.equal(out.top.ref, 'refs/rnote/v001')
  assert.equal(out.b.ref, 'refs/rnote/at/paper-b/v001')
  assert.deepEqual(out.top.files.filter((f: string) => !f.startsWith('.rnote/')).sort(), ['top.py', 'train.py'])
  assert.ok(out.b.files.includes('paper-b/model.py'))
  assert.ok(!out.b.files.includes('top.py'))
  // both refs stand: one note's v001 didn't overwrite the other's
  assert.notEqual(git('rev-parse', 'refs/rnote/v001').trim(), git('rev-parse', 'refs/rnote/at/paper-b/v001').trim())
})

test('the panel lists the notes, makes one here and opens the one picked', async () => {
  const root = await fs.mkdtemp(join(tmpdir(), 'rnote-notes-w-'))
  await store.setup(root, { agentFiles: false, lang: 'en' })
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub({ ...emptyHub('t0'), title: 'Main' }))
  const host = mockHost({
    storage: { lang: 'en' },
    results: {
      'workspace.readContext': { workspaceId: 'ctx-1', branch: 'main', displayName: 'demo', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'list-1', kind: 'folder', name: 'demo', path: root, branch: 'main', hostId: 'local' }], truncated: false },
      'statusBar.update': { ok: true },
      'editor.open': { opened: true }
    }
  })
  const worker = await mountWorker(main, { host })
  let state = await worker.request('project.state')
  assert.deepEqual(state.kind === 'ok' && [state.dir, state.notes.map((n) => n.title)], ['', ['Main']])
  assert.deepEqual(await worker.request('note.create', { dir: '../out', title: 'x' }), { ok: false, reason: '"../out" can\'t be a note folder. Use a folder inside the project made of letters, digits, _, - and . (up to 3 levels). Names like .git, .rnote or venv are not allowed.' })
  assert.deepEqual(await worker.request('note.create', { dir: 'paper-b', title: 'Second' }), { ok: true, dir: 'paper-b' })
  assert.deepEqual(host.callsOf('editor.open').at(-1), { workspaceId: 'list-1', path: 'paper-b/.rnote/project.rnote' })
  state = await worker.request('project.state')
  assert.ok(state.kind === 'ok')
  if (state.kind !== 'ok') return
  assert.equal(state.dir, 'paper-b')
  assert.equal(state.root, join(root, 'paper-b'))
  assert.deepEqual(state.notes.map((n) => [n.dir, n.title]), [['', 'Main'], ['paper-b', 'Second']])
  assert.deepEqual((await worker.request('note.create', { dir: 'paper-b', title: '' })).ok, false)
  // back to the project's note
  assert.deepEqual(await worker.request('note.open', { dir: '' }), { opened: true })
  assert.deepEqual(host.callsOf('editor.open').at(-1), { workspaceId: 'list-1', path: '.rnote/project.rnote' })
  state = await worker.request('project.state')
  assert.deepEqual(state.kind === 'ok' && [state.dir, state.root], ['', root])
  assert.deepEqual(await worker.request('note.open', { dir: 'nope' }), { opened: false, reason: "Couldn't find a research note in nope/. It may have been removed or not made yet." })
  await worker.deactivate()
})

test('rnote.py note move: the top note goes into a folder before any training, and its old place leads there', async () => {
  resetHelperState()
  const root = await fs.mkdtemp(join(tmpdir(), 'rnote-move-'))
  const hub = emptyHub('2026-12-17T00:00:00.000Z')
  hub.title = 'First paper'
  hub.design.question = 'why'
  hub.design.chatId = 'c-abc123'
  hub.helper = { protocol: HELPER_PROTOCOL, version: PLUGIN_VERSION, nonce: 'n1', seenAt: '' }
  await fs.mkdir(join(root, '.rnote/docs'), { recursive: true })
  await fs.writeFile(join(root, '.rnote/docs/spec.pdf'), 'pdf')
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))
  await store.prepareAgentDir(root)
  const tool = join(root, 'tool.py')
  await fs.writeFile(tool, rnotePy)
  const py = (file: string, ...args: string[]) => {
    try {
      return execFileSync('python3', [file, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, RNOTE_LANG: 'en' }, stdio: 'pipe' })
    } catch (e) {
      return `FAILED ${(e as { stderr: string }).stderr}`
    }
  }
  assert.match(py(tool, 'note', 'move', '../out'), /FAILED.*can't be a note folder/)
  assert.match(py(tool, 'note', 'move', 'paper-a'), /Moved the project's top note to paper-a/)
  const at = join(root, 'paper-a')
  const moved = (await store.readHub(at))!
  assert.deepEqual([moved.title, moved.design.question, moved.createdAt, moved.dir, moved.helper], ['First paper', 'why', hub.createdAt, 'paper-a', null])
  assert.equal(await fs.readFile(join(at, '.rnote/docs/spec.pdf'), 'utf8'), 'pdf')
  const left = (await store.readHub(root))!
  assert.equal(left.movedTo, 'paper-a')
  assert.equal(normalizeHub(encodeHub(left)).movedTo, 'paper-a')
  assert.equal(left.design.question, '')
  // the lists name it once, and an agent still waiting at the old place stops
  assert.deepEqual((await store.listNotes(root)).map((n) => [n.dir, n.title]), [['paper-a', 'First paper']])
  assert.ok(!py(tool, 'note').includes('project folder'))
  assert.match(py(join(root, '.rnote/agent/chat_wait.py'), '--chat', 'c-abc123', '--agent', 'claude', '--lang', 'en', '--minutes', '0.02', '--note', hub.createdAt), /STOP/)
  // the server helper stamps the moved note, and the panel opens it
  await helperPass(at, async () => assert.fail('no agent'), PLUGIN_VERSION, () => NOW, [], undefined, null, null, { dir: 'paper-a', notes: await store.listNotes(root) })
  assert.ok((await store.readHub(at))!.helper?.nonce)
  const host = mockHost({
    storage: { lang: 'en' },
    results: {
      'workspace.readContext': { workspaceId: 'ctx-1', branch: 'main', displayName: 'demo', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'list-1', kind: 'folder', name: 'demo', path: root, branch: 'main', hostId: 'local' }], truncated: false },
      'statusBar.update': { ok: true },
      'editor.open': { opened: true }
    }
  })
  const worker = await mountWorker(main, { host })
  assert.deepEqual(await worker.request('hub.open', {}), { opened: true })
  assert.equal((host.callsOf('editor.open')[0] as { path: string }).path, 'paper-a/.rnote/project.rnote')
  await worker.deactivate()
  // a second move has nothing to move; a note with records stays
  assert.match(py(tool, 'note', 'move', 'paper-b'), /FAILED.*no research note at the top/)
  const other = await fs.mkdtemp(join(tmpdir(), 'rnote-move-'))
  await fs.mkdir(join(other, '.rnote/versions'), { recursive: true })
  await fs.writeFile(join(other, '.rnote/project.rnote'), encodeHub(hub))
  await fs.writeFile(join(other, '.rnote/versions/v001.json'), '{}')
  assert.match(py(tool, '--root', other, 'note', 'move', 'a'), /FAILED.*versions or runs/)
  await fs.rm(root, { recursive: true, force: true })
  await fs.rm(other, { recursive: true, force: true })
})
