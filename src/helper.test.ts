import { promises as fs, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { helperPass, resetHelperState, type Launch } from './helper'
import { emptyHub, encodeHub, HELPER_PROTOCOL, mergeHub, normalizeHub, requestRunnable, type AgentRequest, type Hub } from './hub'
import { makeProject } from './fixtures'
import * as store from './store'
import { PLUGIN_VERSION } from './version'

const NOW = Date.parse('2026-12-14T06:00:00Z')
const iso = (ms: number) => new Date(ms).toISOString()

function req(id: string, extra: Partial<AgentRequest> = {}): AgentRequest {
  return { id, agent: 'claude', prompt: 'do it', status: 'pending', createdAt: iso(NOW - 5000), nonce: 'n1', handledAt: '', error: '', ...extra }
}

async function projectWith(hub: Hub): Promise<string> {
  const root = await makeProject({ setup: false })
  await fs.mkdir(join(root, '.rnote'))
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))
  return root
}

function recorder(): { launch: Launch; calls: [string, string][] } {
  const calls: [string, string][] = []
  return { calls, launch: async (agent, prompt) => void calls.push([agent, prompt]) }
}

test('the plugin version constant matches the manifest', () => {
  const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
  assert.equal(PLUGIN_VERSION, manifest.version)
})

test('only fresh requests carrying the current nonce may run', () => {
  assert.ok(requestRunnable(req('a'), 'n1', NOW))
  assert.ok(!requestRunnable(req('a'), 'n2', NOW)) // replayed after the nonce rotated
  assert.ok(!requestRunnable(req('a', { createdAt: iso(NOW - 11 * 60 * 1000) }), 'n1', NOW)) // old, e.g. pulled by git
  assert.ok(!requestRunnable(req('a', { createdAt: iso(NOW + 5 * 60 * 1000) }), 'n1', NOW)) // from the future
  assert.ok(!requestRunnable(req('a', { status: 'sent' }), 'n1', NOW))
  assert.ok(!requestRunnable(req('a', { prompt: '' }), 'n1', NOW))
  assert.ok(!requestRunnable(req('a', { nonce: '' }), '', NOW))
})

test('a first look stamps the helper without launching anything', async () => {
  resetHelperState()
  const root = await projectWith(emptyHub('t0'))
  const { launch, calls } = recorder()
  const r = await helperPass(root, launch, PLUGIN_VERSION, () => NOW)
  assert.deepEqual(r, { launched: 0, wrote: true })
  const hub = (await store.readHub(root))!
  assert.equal(hub.helper?.protocol, HELPER_PROTOCOL)
  assert.equal(hub.helper?.version, PLUGIN_VERSION)
  assert.ok((hub.helper?.nonce ?? '').length >= 12)
  assert.equal(calls.length, 0)
  // nothing to do on the next pass: no write, so no watch loop
  assert.deepEqual(await helperPass(root, launch, PLUGIN_VERSION, () => NOW), { launched: 0, wrote: false })
})

test('a fresh request is launched once, marked, emptied and the nonce rotated', async () => {
  resetHelperState()
  const hub = emptyHub('t0')
  hub.helper = { protocol: HELPER_PROTOCOL, version: PLUGIN_VERSION, nonce: 'n1', seenAt: '' }
  hub.design.question = 'kept'
  hub.requests = [req('q-1'), req('q-old', { createdAt: iso(NOW - 60 * 60 * 1000) }), req('q-bad', { agent: 'rm -rf' })]
  const root = await projectWith(hub)
  const { launch, calls } = recorder()
  const r = await helperPass(root, launch, PLUGIN_VERSION, () => NOW)
  assert.equal(r.launched, 1)
  assert.deepEqual(calls, [['claude', 'do it']])
  const after = (await store.readHub(root))!
  assert.deepEqual(after.requests.map((x) => [x.id, x.status, x.prompt]), [['q-1', 'sent', ''], ['q-old', 'expired', ''], ['q-bad', 'expired', '']])
  assert.notEqual(after.helper?.nonce, 'n1')
  assert.equal(after.design.question, 'kept')
  // a copy of the old request (old nonce) written back is not run again
  const replay = structuredClone(after)
  replay.requests.push(req('q-replay'))
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(replay))
  await helperPass(root, launch, PLUGIN_VERSION, () => NOW)
  assert.equal(calls.length, 1)
  assert.equal((await store.readHub(root))!.requests.find((x) => x.id === 'q-replay')?.status, 'expired')
})

test('a launch failure is recorded on the request', async () => {
  resetHelperState()
  const hub = emptyHub('t0')
  hub.helper = { protocol: HELPER_PROTOCOL, version: PLUGIN_VERSION, nonce: 'n1', seenAt: '' }
  hub.requests = [req('q-1', { agent: 'codex' })]
  const root = await projectWith(hub)
  await helperPass(root, async () => { throw new Error('codex is not installed') }, PLUGIN_VERSION, () => NOW)
  const r = (await store.readHub(root))!.requests[0]
  assert.equal(r.status, 'failed')
  assert.equal(r.error, 'codex is not installed')
})

test('the helper marking a request merges with a new one queued on the screen', () => {
  const base = emptyHub('t0')
  base.requests = [req('q-1')]
  const outside = structuredClone(base) // the helper handled q-1
  outside.requests[0] = { ...outside.requests[0], status: 'sent', prompt: '' }
  outside.helper = { protocol: 1, version: 'x', nonce: 'n2', seenAt: '' }
  const mine = structuredClone(base) // meanwhile the screen queued q-2
  mine.requests.push(req('q-2', { nonce: 'n1' }))
  const m = mergeHub(base, outside, mine)
  assert.deepEqual(m.requests.map((x) => [x.id, x.status]), [['q-1', 'sent'], ['q-2', 'pending']])
  assert.equal(m.helper?.nonce, 'n2')
  // and it round-trips through the file format
  assert.deepEqual(normalizeHub(JSON.parse(encodeHub(m))).requests.map((x) => x.id), ['q-1', 'q-2'])
})

test('the helper launches with the requested model and stamps the server\'s Codex models', async () => {
  resetHelperState()
  const hub = emptyHub('t0')
  hub.helper = { protocol: HELPER_PROTOCOL, version: PLUGIN_VERSION, nonce: 'n1', seenAt: '' }
  hub.requests = [req('q-m', { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }), req('q-bad', { model: '$(boom)', effort: 'high', nonce: 'n1' })]
  const root = await projectWith(hub)
  const choices: unknown[] = []
  const models = [{ id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol', efforts: ['low' as const, 'high' as const] }]
  await helperPass(root, async (_a, _p, choice) => void choices.push(choice), PLUGIN_VERSION, () => NOW, models)
  assert.deepEqual(choices[0], { model: 'gpt-6.2-sol', effort: 'high' })
  assert.deepEqual(choices[1], { model: '', effort: 'high' })
  const after = (await store.readHub(root))!
  assert.deepEqual(after.helper?.codexModels, models)
  assert.ok((await fs.readFile(join(root, '.rnote/project.rnote'), 'utf8')).includes('"gpt-6.2-sol": "low high"'))
  // same list next time: nothing to write
  assert.equal((await helperPass(root, async () => {}, PLUGIN_VERSION, () => NOW, models)).wrote, false)
})

test('a conversation turn reaches the launcher with its conversation and a shell-safe follow-up', async () => {
  resetHelperState()
  const hub = emptyHub('t0')
  hub.helper = { protocol: HELPER_PROTOCOL, version: PLUGIN_VERSION, nonce: 'n1', seenAt: '' }
  hub.requests = [
    req('q-chat', { kind: 'chat', chat: 'c-abc123', followUp: 'next; rm -rf ~ `x`' }),
    req('q-badchat', { kind: 'chat', chat: '../../etc', followUp: 'x', nonce: 'n1' })
  ]
  const root = await projectWith(hub)
  const seen: unknown[] = []
  await helperPass(root, async (_a, _p, _c, chat) => {
    seen.push(chat)
    return chat ? 'term-9' : undefined
  }, PLUGIN_VERSION, () => NOW)
  assert.deepEqual(seen[0], { id: 'c-abc123', followUp: 'next； rm -rf ~ ’x’' })
  assert.equal(seen[1], undefined) // a malformed conversation id runs as a plain request
  const after = (await store.readHub(root))!
  const r = after.requests.find((x) => x.id === 'q-chat')!
  assert.equal(r.status, 'sent')
  assert.equal(r.terminalId, 'term-9')
  assert.equal(r.followUp, undefined)
  assert.equal(r.prompt, '')
})
