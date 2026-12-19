import { assert, test } from 'orca/testing'
import { chatSuggestions, cleanVersionAction, emptyHub, encodeHub, hubTemplate, isPristine, mergeHub, normalizeHub, type Hub } from './hub'
import { buildPrompt } from './prompts'
import { hubCommand } from './worker'

const idea = (id: string, text: string, extra: Partial<Hub['design']['ideas'][number]> = {}) => ({ id, text, status: 'new' as const, author: 'me', note: '', createdAt: '', detail: '', how: '', stage: '', applied: '', ...extra })

test('the template the worker writes opens as an empty, pristine hub', () => {
  const hub = normalizeHub(hubTemplate('2026-12-14T00:00:00Z'))
  assert.equal(hub.createdAt, '2026-12-14T00:00:00Z')
  assert.ok(isPristine(hub))
  assert.equal(hub.design.ideas.length, 0)
})

test('normalizeHub tolerates what an agent might write and keeps unknown keys', () => {
  const hub = normalizeHub({
    title: 'T',
    design: { question: 'Q?', ideas: ['plain string idea', { text: 'obj', status: 'weird' }, { text: '' }], references: [{ name: 'Paper', link: 'https://x' }], futureField: 1 },
    filledBy: { 'design.question': 'claude', bad: 3 },
    paperDraft: { later: true }
  })
  assert.equal(hub.design.question, 'Q?')
  assert.deepEqual(hub.design.ideas.map((i) => [i.text, i.status]), [['plain string idea', 'new'], ['obj', 'new']])
  assert.equal(new Set(hub.design.ideas.map((i) => i.id)).size, 2)
  assert.deepEqual(hub.design.references.map((r) => [r.title, r.url]), [['Paper', 'https://x']])
  assert.deepEqual(hub.filledBy, { 'design.question': 'claude' })
  const again = JSON.parse(encodeHub(hub))
  assert.deepEqual(again.paperDraft, { later: true })
  assert.equal(again.design.futureField, 1)
  assert.ok(!isPristine(hub))
  assert.ok(isPristine(normalizeHub('not json at all')))
})

test('mergeHub keeps my typing and an agent write that land together', () => {
  const base = emptyHub('t0')
  base.design.ideas = [idea('i-1', 'first')]
  const mine = structuredClone(base)
  mine.design.question = 'my question'
  mine.design.ideas[0].status = 'adopted'
  const outside = structuredClone(base)
  outside.design.goal = 'agent goal'
  outside.filledBy['design.goal'] = 'claude'
  outside.design.ideas[0].note = '[Claude] looks good'
  outside.design.ideas.push(idea('i-2', 'agent idea', { author: 'claude' }))
  const m = mergeHub(base, outside, mine)
  assert.equal(m.design.question, 'my question')
  assert.equal(m.design.goal, 'agent goal')
  assert.deepEqual(m.filledBy, { 'design.goal': 'claude' })
  assert.deepEqual(m.design.ideas.map((i) => [i.id, i.status, i.note]), [['i-1', 'adopted', '[Claude] looks good'], ['i-2', 'new', '']])
})

test('mergeHub: deletions stick unless the other side edited the item', () => {
  const base = emptyHub('t0')
  base.design.ideas = [idea('a', 'A'), idea('b', 'B'), idea('c', 'C')]
  const mine = structuredClone(base)
  mine.design.ideas = mine.design.ideas.filter((i) => i.id !== 'a') // I delete a
  mine.design.ideas.find((i) => i.id === 'c')!.text = 'C edited' // and edit c
  const outside = structuredClone(base)
  outside.design.ideas = outside.design.ideas.filter((i) => i.id !== 'c') // outside deletes c
  outside.design.ideas = outside.design.ideas.filter((i) => i.id !== 'b') // and b
  const m = mergeHub(base, outside, mine)
  assert.deepEqual(m.design.ideas.map((i) => i.id + ':' + i.text), ['c:C edited'])
  // both changed the same text: mine wins
  const o2 = structuredClone(base)
  o2.design.question = 'theirs'
  const m2 = structuredClone(base)
  m2.design.question = 'mine'
  assert.equal(mergeHub(base, o2, m2).design.question, 'mine')
})

test('the remote create command is safe to type and its marker never matches the echo', () => {
  const cmd = hubCommand('2026-12-14T00:00:00Z')
  assert.ok(cmd.startsWith('mkdir -p .rnote && { [ -e .rnote/project.rnote ] || printf'))
  assert.ok(!cmd.includes('RNOTE_HUB_READY'))
  assert.ok(cmd.includes("printf '%s_%s\\n' RNOTE_HUB READY"))
  const json = cmd.match(/'(\{.*\})'/)?.[1]
  assert.deepEqual(JSON.parse(json ?? ''), { schema: 'rnote.project/1', createdAt: '2026-12-14T00:00:00Z' })
})

test('prompts carry the task, the file rules and a snapshot, in either language', () => {
  const hub = emptyHub('t0')
  hub.design.question = 'Does X help?'
  hub.design.ideas = [idea('i-1', 'try X')]
  const ko = buildPrompt({ kind: 'meeting' }, hub, 'claude', 'ko')
  assert.ok(ko.startsWith('[연구노트 요청]'))
  assert.ok(ko.includes('[Claude] 의견'))
  assert.ok(ko.includes('.rnote/project.rnote'))
  assert.ok(ko.includes('"author": "claude"'))
  assert.ok(ko.includes('Does X help?'))
  const en = buildPrompt({ kind: 'references' }, hub, 'codex', 'en')
  assert.ok(en.startsWith('[Research Note request]'))
  assert.ok(en.includes('"author": "codex"'))
  const setupKo = buildPrompt({ kind: 'setupRecording' }, hub, 'claude', 'ko')
  assert.ok(setupKo.includes('rnote.py install . --lang ko'))
})

test('title candidates: tolerant read, stable write, merged like the title', () => {
  const hub = normalizeHub({ title: '', titleCandidates: ['  A  ', { text: 'B' }, { title: 'C' }, 'A', '', 3] })
  assert.deepEqual(hub.titleCandidates, ['A', 'B', 'C'])
  assert.ok(encodeHub(hub).includes('"titleCandidates"'))
  assert.ok(!encodeHub(emptyHub('t0')).includes('titleCandidates'))
  assert.deepEqual(normalizeHub(JSON.parse(encodeHub(hub))).titleCandidates, ['A', 'B', 'C'])
  const base = emptyHub('t0')
  const agent: Hub = { ...base, titleCandidates: ['X', 'Y'] }
  const mine: Hub = { ...base, design: { ...base.design, question: 'q' } }
  const merged = mergeHub(base, mine, agent)
  assert.deepEqual(merged.titleCandidates, ['X', 'Y'])
  assert.equal(merged.design.question, 'q')
})

test('the title prompt asks for candidates; the first chat turn asks too only while there is no title', () => {
  const hub = emptyHub('t0')
  hub.design.question = 'Does X help?'
  const ko = buildPrompt({ kind: 'title' }, hub, 'claude', 'ko')
  const en = buildPrompt({ kind: 'title' }, hub, 'codex', 'en')
  for (const p of [ko, en]) assert.ok(p.includes('titleCandidates'))
  assert.ok(buildPrompt({ kind: 'chat' }, hub, 'claude', 'ko').includes('titleCandidates'))
  assert.ok(buildPrompt({ kind: 'chat' }, hub, 'claude', 'en').includes('titleCandidates'))
  hub.title = 'My working title'
  assert.ok(!buildPrompt({ kind: 'chat' }, hub, 'claude', 'ko').includes('"titleCandidates"'))
  assert.ok(!buildPrompt({ kind: 'chat' }, hub, 'claude', 'en').includes('"titleCandidates"'))
})

test('per-version graphs, draft notes and records: tolerant read, records last, merged per version', () => {
  const hub = normalizeHub(JSON.stringify({
    createdAt: 't0',
    versionFlows: { v002: [{ id: 'data', title: '데이터셋' }, { title: 'Model' }, 'junk'], '../x': [{ id: 'a' }], v003: 'nope' },
    versionNotes: { v002: { title: 'SE 블록', idea: 'channel attention', extra: 1 }, bad: { title: 'x' }, v004: {} },
    records: '{"versions":[]}'
  }))
  assert.deepEqual(Object.keys(hub.versionFlows), ['v002'])
  assert.deepEqual(hub.versionFlows.v002.map((s) => [s.id, s.title]), [['data', '데이터셋'], ['s2', 'Model']])
  assert.deepEqual(hub.versionNotes, { v002: { title: 'SE 블록', idea: 'channel attention' } })
  const text = encodeHub(hub)
  assert.ok(text.trimEnd().endsWith('"records": "{\\"versions\\":[]}"\n}'), 'records come last')
  assert.deepEqual(normalizeHub(text).versionFlows, hub.versionFlows)
  assert.equal(normalizeHub(JSON.stringify({ records: 5 })).records, '')

  const base = structuredClone(hub)
  const mine = structuredClone(base)
  mine.versionNotes.v002 = { title: 'SE 블록 + mixup', idea: 'channel attention' }
  mine.versionFlows.v002[0].summary = 'CIFAR-10'
  const outside = structuredClone(base)
  outside.versionFlows.v002.push({ ...outside.versionFlows.v002[1], id: 'mix', title: 'Mixup' })
  outside.records = '{"versions":[1]}'
  const m = mergeHub(base, outside, mine)
  assert.deepEqual(m.versionFlows.v002.map((s) => [s.id, s.summary]), [['data', 'CIFAR-10'], ['s2', ''], ['mix', '']])
  assert.equal(m.versionNotes.v002.title, 'SE 블록 + mixup')
  assert.equal(m.records, '{"versions":[1]}')

  // pending graph edits: kept tidy, and merged field by field (an agent clearing them while the
  // person types a title keeps both)
  const p = normalizeHub(JSON.stringify({ versionNotes: { v002: { pending: ['loss', 'loss', 3, ''] } } }))
  assert.deepEqual(p.versionNotes.v002, { pending: ['loss'] })
  const b2 = normalizeHub(JSON.stringify({ versionNotes: { v002: { title: 'a', pending: ['loss'] } } }))
  const me = structuredClone(b2)
  me.versionNotes.v002.title = 'b'
  const agent = structuredClone(b2)
  agent.versionNotes.v002 = { title: 'a' }
  assert.deepEqual(mergeHub(b2, agent, me).versionNotes.v002, { title: 'b' })
})

test('version requests take only a well-formed version id', () => {
  assert.deepEqual(cleanVersionAction('new', {}), {})
  assert.deepEqual(cleanVersionAction('new', { from: 'v003' }), { from: 'v003' })
  assert.equal(cleanVersionAction('new', { from: '../v003' }), null)
  assert.equal(cleanVersionAction('new', { from: 'v003; rm -rf /' }), null)
  assert.deepEqual(cleanVersionAction('discard', { discard: 'v005' }), { discard: 'v005' })
  assert.equal(cleanVersionAction('discard', {}), null)
  assert.equal(cleanVersionAction('delete', { discard: 'v005' }), null)
})

test('a prepared run: kept when whole, dropped when it has no command', () => {
  const ok = normalizeHub(JSON.stringify({ nextRun: { command: 'python train.py', title: 't', gpu: '0', version: 'v007', by: 'claude', at: '2026-12-16T00:00:00+09:00', extra: 1 } }))
  assert.deepEqual(ok.nextRun, { command: 'python train.py', title: 't', gpu: '0', version: 'v007', by: 'claude', at: '2026-12-16T00:00:00+09:00' })
  assert.deepEqual(normalizeHub(encodeHub(ok)).nextRun, ok.nextRun)
  assert.equal(normalizeHub(JSON.stringify({ nextRun: { command: ' ', at: 'x' } })).nextRun, null)
  assert.equal(normalizeHub(JSON.stringify({ nextRun: { command: 'x', at: 'y', version: '../v1' } })).nextRun?.version, '')
})

test('an answer keeps the next messages the agent suggests, and only the last answer offers them', () => {
  const long = 'x'.repeat(201)
  const hub = normalizeHub({
    design: {
      chat: [
        { id: 'm1', role: 'me', text: 'hi', suggest: ['not mine'] },
        { id: 'm2', role: 'claude', text: 'answer', suggest: ['  Use  ResNet-50\nplease ', 'Use ResNet-50 please', 3, '', long, 'Try ViT', 'Keep both', 'fourth'] }
      ]
    }
  })
  assert.equal(hub.design.chat[0].suggest, undefined)
  assert.deepEqual(hub.design.chat[1].suggest, ['Use ResNet-50 please', 'Try ViT', 'Keep both'])
  assert.deepEqual(chatSuggestions(hub), ['Use ResNet-50 please', 'Try ViT', 'Keep both'])
  // they survive the file
  assert.deepEqual(chatSuggestions(normalizeHub(JSON.parse(encodeHub(hub)))), ['Use ResNet-50 please', 'Try ViT', 'Keep both'])
  // once the person answers, nothing is offered
  hub.design.chat.push({ id: 'm3', role: 'me', text: 'ok', createdAt: '' })
  assert.deepEqual(chatSuggestions(hub), [])
  assert.deepEqual(chatSuggestions(emptyHub()), [])
  // an answer without suggestions offers none
  const plain = normalizeHub({ design: { chat: [{ id: 'a', role: 'codex', text: 'hi', suggestions: 'nope' }] } })
  assert.deepEqual(chatSuggestions(plain), [])
})

test('the conversation prompt asks the agent for suggested next messages', () => {
  const hub = normalizeHub({ design: { chatId: 'c1', chat: [{ id: 'm1', role: 'me', text: 'hi' }] } })
  for (const lang of ['ko', 'en'] as const) {
    const p = buildPrompt({ kind: 'chat' }, hub, 'claude', lang)
    assert.match(p, /"suggest": \["\.\.\."\]/)
    assert.match(p, lang === 'ko' ? /Tab으로 채워져요/ : /Tab fills one in/)
  }
})
