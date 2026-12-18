// chat_wait.py, run for real with python3 against a project folder.
import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { emptyHub, encodeHub, liveListener, normalizeHub, pendingTurn, PENDING_TURN_MS, type ChatMessage, type Hub } from './hub'
import * as store from './store'

const msg = (id: string, role: string, text: string, createdAt = new Date().toISOString()): ChatMessage => ({ id, role, text, createdAt })

async function project(hub: Hub): Promise<string> {
  const root = await fs.mkdtemp(join(tmpdir(), 'rnote-wait-'))
  await fs.mkdir(join(root, '.rnote'))
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))
  await store.prepareAgentDir(root)
  return root
}

function run(root: string, args: string[], env: Record<string, string> = {}): Promise<{ out: string; code: number }> {
  return new Promise((resolve) => {
    execFile('python3', ['.rnote/agent/chat_wait.py', ...args], { cwd: root, timeout: 20000, env: { ...process.env, ...env } }, (err, stdout, stderr) => {
      resolve({ out: stdout + stderr, code: err ? ((err as { code?: number }).code ?? 1) : 0 })
    })
  })
}

const read = async (root: string) => normalizeHub(await fs.readFile(join(root, '.rnote/project.rnote'), 'utf8'))
const tokenOf = (out: string) => /--token ([0-9a-f]+)/.exec(out)?.[1] ?? ''

test('chat_wait.py hands over new messages, waits, and stops when taken over or cleared', async () => {
  const hub = emptyHub('t0')
  hub.design.chatId = 'c-abc123'
  hub.design.chat = [msg('m-1', 'me', 'first'), msg('m-2', 'claude', 'answer'), msg('m-3', 'me', 'sent while it answered')]
  const root = await project(hub)
  const base = ['--chat', 'c-abc123', '--agent', 'claude', '--lang', 'en', '--minutes', '0.02']

  // first wait after answering m-1: m-3 came in meanwhile and is handed over at once
  let r = await run(root, [...base, '--after', 'm-1'])
  assert.equal(r.code, 0, r.out)
  assert.ok(r.out.includes('sent while it answered'), r.out)
  assert.ok(!r.out.includes('first'), r.out)
  const token = tokenOf(r.out)
  assert.ok(token, r.out)
  assert.ok(r.out.includes('--after m-3'), r.out)
  let h = await read(root)
  assert.equal(h.listener?.busy, true)
  assert.equal(h.listener?.seen, 'm-3')
  assert.ok(liveListener(h, 'claude'))

  // nothing new: WAIT, and the listener stays live for the hub
  r = await run(root, [...base, '--token', token, '--after', 'm-3'])
  assert.ok(r.out.includes('No new message yet'), r.out)
  h = await read(root)
  assert.equal(h.listener?.busy, false)
  assert.ok(liveListener(h, 'claude'))

  // a message the screen saved over an older listener copy is still handed over once
  h.design.chat.push(msg('m-4', 'claude', 'answer 2'), msg('m-5', 'me', 'next question'))
  h.listener = { ...h.listener!, seen: 'm-1' }
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(h))
  r = await run(root, [...base, '--token', token, '--after', 'm-3'])
  assert.ok(r.out.includes('next question'), r.out)
  assert.ok(!r.out.includes('sent while it answered'), r.out)

  // another agent took over: the old one is told to stop
  r = await run(root, [...base, '--agent', 'codex', '--after', 'm-5'])
  assert.ok(r.out.includes('No new message yet'), r.out)
  r = await run(root, [...base, '--token', token])
  assert.ok(r.out.includes('STOP'), r.out)

  // the conversation was cleared: stop
  h = await read(root)
  h.design.chatId = 'c-new999'
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(h))
  r = await run(root, [...base, '--token', tokenOf(r.out) || token])
  assert.ok(r.out.includes('STOP') && r.out.includes('cleared'), r.out)

  // arguments end up in a printed command line: anything odd is refused
  r = await run(root, ['--chat', 'c-abc; rm -rf ~', '--agent', 'claude'])
  assert.notEqual(r.code, 0)
  await fs.rm(root, { recursive: true, force: true })
})

test('chat_wait.py has no idle limit and keeps its heartbeat while it waits', async () => {
  const hub = emptyHub('t0')
  hub.design.chatId = 'c-abc123'
  const old = new Date(Date.now() - 6 * 3600 * 1000).toISOString()
  hub.design.chat = [msg('m-1', 'me', 'training started, back in a few hours', old), msg('m-2', 'claude', 'ok', old)]
  const root = await project(hub)
  let first = ''
  const watch = setInterval(() => {
    void read(root).then((h) => { if (!first && h.listener) first = h.listener.until }).catch(() => {})
  }, 200)
  const r = await run(root, ['--chat', 'c-abc123', '--agent', 'claude', '--lang', 'ko', '--minutes', '0.06'], { RNOTE_HEARTBEAT_S: '1' })
  clearInterval(watch)
  assert.ok(!r.out.includes('STOP'), r.out)
  assert.ok(r.out.includes('--minutes 0.06'), r.out) // the next run keeps the same length
  const h = await read(root)
  assert.ok(first && h.listener && Date.parse(h.listener.until) > Date.parse(first), `${first} -> ${h.listener?.until}`)
  assert.ok(liveListener(h, 'claude'))
  await fs.rm(root, { recursive: true, force: true })
})

test("chat_wait.py stops in another project's note and waits for a first message not saved yet", async () => {
  const hub = emptyHub('2026-12-15T06:40:01.132Z')
  hub.design.chatId = '' // the screen's first message isn't saved yet
  const root = await project(hub)
  const base = ['--chat', 'c-abc123', '--agent', 'codex', '--lang', 'en', '--minutes', '0.02']
  let r = await run(root, [...base, '--note', '2026-12-15T06:40:01.132Z'])
  assert.ok(r.out.includes('No new message yet'), r.out)
  r = await run(root, [...base, '--note', '2025-01-01T00:00:00.000Z'])
  assert.ok(r.out.includes('STOP') && r.out.includes('another project'), r.out)
  await fs.rm(root, { recursive: true, force: true })
})

test("chat_wait.py names the skill of the tab a message came from, so the agent reads it again after an edit", async () => {
  const hub = emptyHub('t0')
  hub.design.chatId = 'c-abc123'
  hub.design.chat = [msg('m-1', 'me', 'first'), { ...msg('m-2', 'me', 'compare v2 and v3'), stage: 'analysis' }]
  const root = await project(hub)
  await fs.mkdir(join(root, '.rnote/skills'), { recursive: true })
  await fs.writeFile(join(root, '.rnote/skills/analysis.md'), '---\nname: analysis\ntitle: Analysing results\n---\nbody\n')
  const base = ['--chat', 'c-abc123', '--agent', 'claude', '--lang', 'en', '--minutes', '0.02']
  let r = await run(root, [...base, '--after', 'm-1'])
  assert.equal(r.code, 0, r.out)
  assert.ok(r.out.includes('[Analysis tab] compare v2 and v3'), r.out)
  assert.ok(r.out.includes('This tab\'s skill: "Analysing results" (built-in)') && r.out.includes('rnote.py skill analysis'), r.out)
  // the researcher edits it in the note: the line says so, with the time
  const h = await read(root)
  h.skills = { analysis: { name: 'analysis', title: 'Analysing results', description: '', source: 'custom', body: 'three seeds', sections: [], files: [], addedAt: '', edited: '2026-01-03T00:00:00Z' } }
  h.design.chat.push({ ...msg('m-3', 'me', 'and v4?'), stage: 'analysis' })
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(h))
  r = await run(root, [...base, '--token', tokenOf(r.out), '--after', 'm-2'])
  assert.ok(r.out.includes('"Analysing results" (edited by the researcher, 2026-01-03T00:00:00Z)'), r.out)
  await fs.rm(root, { recursive: true, force: true })
})

test('chat_wait.py hands over idea cards the person decided on, once, together', async () => {
  const hub = emptyHub('t0')
  hub.design.chatId = 'c-abc123'
  hub.design.chat = [msg('m-1', 'me', 'hi'), msg('m-2', 'claude', 'hello')]
  hub.design.ideas = normalizeHub({ design: { ideas: [
    { id: 'i-1', text: 'Mixup', detail: 'blend pairs', how: 'alpha 0.2', stage: 'preprocess', status: 'adopted' },
    { id: 'i-2', text: 'Bigger model', status: 'dropped' },
    { id: 'i-3', text: 'Done before', status: 'hold', applied: 'hold' },
    { id: 'i-4', text: 'Untouched' }
  ] } }).design.ideas
  const root = await project(hub)
  const base = ['--chat', 'c-abc123', '--agent', 'claude', '--lang', 'en', '--minutes', '0.03']
  const env = { RNOTE_SETTLE_S: '0.2' }
  let r = await run(root, [...base, '--after', 'm-1'], env)
  assert.ok(r.out.includes('adopted -> put into the design: Mixup (id i-1, step preprocess)'), r.out)
  assert.ok(r.out.includes('how: alpha 0.2'), r.out)
  // never in the design, so nothing to take out: not handed over
  assert.ok(!r.out.includes('Bigger model') && !r.out.includes('Done before') && !r.out.includes('Untouched'), r.out)
  assert.ok(r.out.includes('When done, wait again'), r.out)
  const token = tokenOf(r.out)
  // the agent forgot to mark them: they are not handed over again (no loop of turns)
  r = await run(root, [...base, '--token', token], env)
  assert.ok(r.out.includes('No new message yet'), r.out)
  // the agent marks i-1 handled; the person then drops it: handed over again
  const h = await read(root)
  h.design.ideas[0].applied = 'adopted'
  h.design.ideas[0].status = 'dropped'
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(h))
  r = await run(root, [...base, '--token', token], env)
  assert.ok(r.out.includes('dropped -> take out of the design: Mixup'), r.out)
  assert.ok(!r.out.includes('Bigger model'), r.out)
  await fs.rm(root, { recursive: true, force: true })
})

test('a waiting chat_wait.py hands over to a newer copy of itself after a plugin update', async () => {
  const hub = emptyHub('t0')
  hub.design.chatId = 'c-abc123'
  hub.design.chat = [msg('m-1', 'me', 'hi'), msg('m-2', 'claude', 'hello')]
  const root = await project(hub)
  const script = join(root, '.rnote/agent/chat_wait.py')
  // an older copy is waiting
  await fs.writeFile(script, `${await fs.readFile(script, 'utf8')}\n# old\n`)
  const waiting = run(root, ['--chat', 'c-abc123', '--agent', 'claude', '--lang', 'en', '--minutes', '0.5'])
  await new Promise((r) => setTimeout(r, 1500))
  assert.equal(await store.refreshChatWait(root), true)
  const r = await waiting
  assert.ok(r.out.includes('was updated') && r.out.includes('--token'), r.out)
  assert.equal(await store.refreshChatWait(root), false)
  await fs.rm(root, { recursive: true, force: true })
})

test('an unanswered message still shows as being answered when the screen opens again', () => {
  const now = Date.parse('2026-12-18T10:00:00Z')
  const ago = (ms: number) => new Date(now - ms).toISOString()
  const h = emptyHub()
  h.design.chatId = 'c-1'
  assert.equal(pendingTurn(h, 'claude', now), null)
  h.design.chat.push(msg('m-1', 'me', 'question', ago(60000)))
  // a new agent was started for it (nothing waits in the file yet)
  assert.deepEqual(pendingTurn(h, 'claude', now), { agent: 'claude', at: now - 60000, relay: false, msgId: 'm-1' })
  // the agent waiting in this conversation takes it
  h.listener = { chat: 'c-1', agent: 'codex', token: 't', until: ago(-60000), busy: true, seen: 'm-1', ideas: {} }
  assert.deepEqual(pendingTurn(h, 'claude', now), { agent: 'codex', at: now - 60000, relay: true, msgId: 'm-1' })
  // answered: nothing to wait for
  h.design.chat.push(msg('m-2', 'codex', 'answer', ago(1000)))
  assert.equal(pendingTurn(h, 'claude', now), null)
  // a message left unanswered for long isn't shown as being worked on
  h.design.chat.push(msg('m-3', 'me', 'old question', ago(PENDING_TURN_MS + 1000)))
  assert.equal(pendingTurn(h, 'claude', now), null)
})

test('chat_wait.py left behind by a closed agent frees the conversation and takes nothing', async () => {
  const hub = emptyHub('t0')
  hub.design.chatId = 'c-abc123'
  hub.design.chat = [msg('m-1', 'me', 'first'), msg('m-2', 'claude', 'answer')]
  const root = await project(hub)
  // a stand-in for the agent: starts the wait in the background, then its terminal closes
  const bin = join(root, 'bin')
  await fs.mkdir(bin)
  await fs.writeFile(join(bin, 'claude'), '#!/bin/sh\npython3 .rnote/agent/chat_wait.py --chat c-abc123 --agent claude --lang en --after m-1 --minutes 0.5 >/dev/null 2>&1 &\nsleep 3\n', { mode: 0o755 })
  const agent = new Promise<void>((resolve) => execFile(join(bin, 'claude'), [], { cwd: root, timeout: 20000 }, () => resolve()))
  let h = await read(root)
  for (let i = 0; i < 20 && !h.listener; i++) {
    await new Promise((r) => setTimeout(r, 200))
    h = await read(root)
  }
  assert.ok(h.listener, 'the wait started')
  assert.ok(h.listener!.pid && h.listener!.pid > 1, JSON.stringify(h.listener))
  assert.ok(h.listener!.host)
  await agent
  for (let i = 0; i < 40 && h.listener; i++) {
    await new Promise((r) => setTimeout(r, 250))
    h = await read(root)
  }
  assert.equal(h.listener, null)
  // a message sent now is left for a new agent
  h.design.chat.push(msg('m-3', 'me', 'what are you doing?'))
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(h))
  await new Promise((r) => setTimeout(r, 2500))
  assert.equal((await read(root)).listener, null)
})
