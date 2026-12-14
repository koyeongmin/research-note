import { assert, test } from 'orca/testing'
import { emptyHub, encodeHub, hubTemplate, isPristine, mergeHub, normalizeHub, type Hub } from './hub'
import { buildPrompt } from './prompts'
import { hubCommand } from './worker'

const idea = (id: string, text: string, extra: Partial<Hub['design']['ideas'][number]> = {}) => ({ id, text, status: 'new' as const, author: 'me', note: '', createdAt: '', ...extra })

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
    analysis: { later: true }
  })
  assert.equal(hub.design.question, 'Q?')
  assert.deepEqual(hub.design.ideas.map((i) => [i.text, i.status]), [['plain string idea', 'new'], ['obj', 'new']])
  assert.equal(new Set(hub.design.ideas.map((i) => i.id)).size, 2)
  assert.deepEqual(hub.design.references.map((r) => [r.title, r.url]), [['Paper', 'https://x']])
  assert.deepEqual(hub.filledBy, { 'design.question': 'claude' })
  const again = JSON.parse(encodeHub(hub))
  assert.deepEqual(again.analysis, { later: true })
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
  const en = buildPrompt({ kind: 'fill' }, hub, 'codex', 'en')
  assert.ok(en.startsWith('[Research Note request]'))
  assert.ok(en.includes('goal (design.goal)'))
  assert.ok(!en.includes('research question (design.question)')) // filled already
  assert.ok(en.includes('filledBy["design.<field>"] = "codex"'))
  const field = buildPrompt({ kind: 'field', field: 'question' }, hub, 'claude', 'en')
  assert.ok(field.includes('Refine the "research question"'))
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

test('the title prompt asks for candidates; kickoff asks too only while there is no title', () => {
  const hub = emptyHub('t0')
  hub.design.question = 'Does X help?'
  const ko = buildPrompt({ kind: 'title' }, hub, 'claude', 'ko')
  const en = buildPrompt({ kind: 'title' }, hub, 'codex', 'en')
  for (const p of [ko, en]) assert.ok(p.includes('titleCandidates'))
  assert.ok(buildPrompt({ kind: 'kickoff' }, hub, 'claude', 'ko').includes('titleCandidates'))
  assert.ok(buildPrompt({ kind: 'kickoff' }, hub, 'claude', 'en').includes('titleCandidates'))
  hub.title = 'My working title'
  assert.ok(!buildPrompt({ kind: 'kickoff' }, hub, 'claude', 'ko').includes('"titleCandidates"'))
  assert.ok(!buildPrompt({ kind: 'kickoff' }, hub, 'claude', 'en').includes('"titleCandidates"'))
})
