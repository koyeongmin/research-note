// The design conversation, its data-flow summary and skills.
import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'
import { designProgress, designSkill, emptyHub, encodeHub, flowStages, ideaPending, isPristine, legacyFields, liveListener, mergeHub, normalizeHub, type ChatMessage, type FlowStage } from './hub'
import { buildPrompt, lastMine, waitCommand } from './prompts'
import { DATA_FLOW_EN, DATA_FLOW_KO } from './skill-data-flow'
import { builtinSkill, builtinSkillText, encodeSkill, normSkill, parseSkill, readFrontMatter, skillFromFiles, skillMarkdown, stageSkill } from './skills'
import { allTasks, BUILTIN_TASKS, DEFAULT_TASKS, defaultTaskFile, skillTasks, stageTaskIds } from './skill-tasks'

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const msg = (id: string, role: string, text: string): ChatMessage => ({ id, role, text, createdAt: '' })
const stage = (id: string, extra: Partial<FlowStage> = {}): FlowStage => ({ id, title: id, kind: '', inputs: [], summary: '', points: [], output: '', open: [], status: 'todo', ...extra })

test('the shipped skill files are the built-in skill', () => {
  assert.equal(read('skills/data-flow/SKILL.md'), DATA_FLOW_EN)
  assert.equal(read('skills/data-flow/SKILL.ko.md'), DATA_FLOW_KO)
})

test('the built-in skill walks the data flow in both languages', () => {
  for (const lang of ['ko', 'en'] as const) {
    const s = builtinSkill('design', lang)!
    assert.equal(s.name, 'data-flow')
    assert.equal(s.source, 'builtin')
    assert.deepEqual(s.sections.map((x) => x.id), ['problem', 'data', 'preprocess', 'model', 'loss', 'train', 'postprocess', 'eval'])
    assert.ok(s.sections.every((x) => x.title && x.hint))
    assert.ok(!s.body.startsWith('---'))
  }
  // every tab has a built-in skill
  for (const [stage, name] of [['experiment', 'experiment'], ['analysis', 'analysis'], ['paper', 'paper-writing'], ['library', 'library']] as const) {
    for (const lang of ['ko', 'en'] as const) {
      const s = builtinSkill(stage, lang)
      assert.equal(s.name, name)
      assert.equal(s.source, 'builtin')
      assert.ok(s.title && s.body.length > 200 && !s.body.startsWith('---'), stage)
    }
  }
  assert.equal(builtinSkill('paper', 'en').title, 'Paper writing guide (Research Note)')
})

test('front matter: scalars, quoted values, a sections list; junk is ignored', () => {
  const fm = readFrontMatter('\uFEFF---\r\nname: "my skill"\r\ntitle: \'It\'\'s mine\'\r\nweird line\r\nsections:\r\n  - id: a\r\n    title: First\r\n    hint: do a\r\n  - Second only\r\n  -\r\n    title: Third\r\nafter: 1\r\n---\r\n# Body\r\ntext')
  assert.equal(fm.meta.name, 'my skill')
  assert.equal(fm.meta.title, "It's mine")
  assert.equal(fm.meta.after, '1')
  assert.deepEqual(fm.sections, [{ id: 'a', title: 'First', hint: 'do a' }, { title: 'Second only' }, { title: 'Third' }])
  assert.equal(fm.body, '# Body\ntext')
  assert.deepEqual(readFrontMatter('no front matter').meta, {})
})

test("someone else's SKILL.md works as it is; its sections are left to the AI", () => {
  const s = parseSkill('---\nname: nature-writing\ndescription: Write like a Nature paper\n---\n\n# Nature writing\n\nDo this.')
  assert.equal(s.name, 'nature-writing')
  assert.equal(s.title, 'Nature writing')
  assert.equal(s.description, 'Write like a Nature paper')
  assert.deepEqual(s.sections, [])
  const bare = parseSkill('# Only a heading\nbody')
  assert.equal(bare.title, 'Only a heading')
  assert.equal(bare.name, 'only-a-heading')
})

test('a zip skill: SKILL.md wins (shallowest), other files keep paths relative to it', () => {
  const s = skillFromFiles([
    { path: 'pack/README.md', text: '# readme' },
    { path: 'pack/skill/SKILL.md', text: '---\nname: deep\n---\n# Deep' },
    { path: 'pack/SKILL.md', text: '---\nname: top\nsections:\n  - id: x\n    title: X\n---\n# Top' },
    { path: 'pack/ref/guide.md', text: 'guide' },
    { path: 'other/outside.md', text: 'not ours' },
    { path: '__MACOSX/pack/._SKILL.md', text: 'junk' }
  ])
  assert.equal(s.name, 'top')
  assert.deepEqual(s.sections.map((x) => x.id), ['x'])
  assert.deepEqual(s.files.map((f) => f.path).sort(), ['README.md', 'ref/guide.md', 'skill/SKILL.md'])
  assert.throws(() => skillFromFiles([{ path: 'a.png', text: '' }, { path: 'x.md', text: 'a' }, { path: 'y.md', text: 'b' }]))
  assert.equal(skillFromFiles([{ path: 'only.md', text: '# One' }]).title, 'One')
})

test('chat and flow: tolerant read, stable write, the skill kept per stage', () => {
  const hub = normalizeHub({
    design: {
      chat: ['hello', { role: 'user', content: 'from user' }, { role: 'claude', text: 'hi' }, { text: '' }],
      chatId: 'c-abc12',
      flow: [{ id: 'data', title: 'Dataset', points: '- CIFAR-10\n- 50k/10k split', open: ['augment?'], status: 'decided', output: '32×32×3' }, { id: 'model', status: 'odd' }, {}]
    },
    skills: { design: { name: 'Mine', title: 'Mine', body: '# Mine', sections: [{ id: 'a', title: 'A' }] }, paper: { body: '' } }
  })
  assert.deepEqual(hub.design.chat.map((m) => [m.role, m.text]), [['me', 'hello'], ['me', 'from user'], ['claude', 'hi']])
  assert.equal(hub.design.chatId, 'c-abc12')
  assert.deepEqual(hub.design.flow[0].points, ['CIFAR-10', '50k/10k split'])
  assert.equal(hub.design.flow[1].status, 'todo')
  assert.equal(hub.design.flow.length, 2)
  assert.equal(hub.skills.design?.name, 'mine')
  assert.equal(hub.skills.paper, undefined)
  const again = normalizeHub(JSON.parse(encodeHub(hub)))
  assert.deepEqual(again.design.flow, hub.design.flow)
  assert.deepEqual(again.design.chat, hub.design.chat)
  assert.deepEqual(again.skills, hub.skills)
  assert.ok(!isPristine(hub))
  // flow first in the file: it is what agents read and write most
  const text = encodeHub(hub)
  assert.ok(text.indexOf('"flow"') < text.indexOf('"question"'))
  assert.ok(!encodeHub(emptyHub('t0')).includes('skills'))
})

test('a message and an answer that land together both stay, in order', () => {
  const base = emptyHub('t0')
  base.design.chat = [msg('m1', 'me', 'idea'), msg('m2', 'claude', 'question?')]
  const mine = structuredClone(base)
  mine.design.chat.push(msg('m3', 'me', 'answer'))
  const outside = structuredClone(base)
  outside.design.chat.push(msg('m4', 'claude', 'reply'))
  outside.design.flow = [stage('data', { summary: 'CIFAR-10', status: 'discussing' })]
  const m = mergeHub(base, outside, mine)
  assert.deepEqual(m.design.chat.map((x) => x.id), ['m1', 'm2', 'm3', 'm4'])
  assert.equal(m.design.flow[0].summary, 'CIFAR-10')
  // a person editing one step while the agent edits another
  const b2 = structuredClone(m)
  const mine2 = structuredClone(b2)
  mine2.design.flow[0].status = 'decided'
  const out2 = structuredClone(b2)
  out2.design.flow[0].points = ['50k train']
  out2.design.flow.push(stage('model', { summary: 'ResNet-18' }))
  const m2 = mergeHub(b2, out2, mine2)
  assert.deepEqual(m2.design.flow.map((x) => [x.id, x.status, x.points.join()]), [['data', 'decided', '50k train'], ['model', 'todo', '']])
})

test('an empty graph shows the skill as a starting chain; a drawn one shows what the file holds', () => {
  const hub = emptyHub('t0')
  const sections = builtinSkill('design', 'en')!.sections
  const start = flowStages(hub, sections)
  assert.deepEqual(start.map((s) => s.id), ['problem', 'data', 'preprocess', 'model', 'loss', 'train', 'postprocess', 'eval'])
  assert.equal(start[0].title, 'Problem')
  // the problem statement is standalone; the rest is a chain
  assert.deepEqual(start.map((s) => s.inputs), [[], [], ['data'], ['preprocess'], ['model'], ['loss'], ['train'], ['postprocess']])
  assert.ok(start.every((s) => s.kind === s.id))
  hub.design.flow = [stage('model', { status: 'decided', title: 'Model' }), stage('extra', { title: 'Extra' }), stage('data', { status: 'discussing' })]
  assert.deepEqual(flowStages(hub, sections).map((s) => s.id), ['model', 'extra', 'data'])
  assert.deepEqual(designProgress(hub, sections), { filled: 1, total: 3 })
})

test('the first chat turn carries the skill, the steps, the format and the newest message', () => {
  const hub = emptyHub('t0')
  hub.title = 'T'
  hub.design.chat = [msg('m1', 'me', 'small-data augmentation'), msg('m2', 'claude', 'which dataset?'), msg('m3', 'me', 'CIFAR-10 subsets')]
  const ko = buildPrompt({ kind: 'chat' }, hub, 'claude', 'ko')
  assert.ok(ko.includes('[연구노트 대화]'))
  assert.ok(ko.includes('--- 스킬: 데이터 흐름 설계 ---'))
  assert.ok(ko.includes('- data (데이터셋)'))
  assert.ok(ko.includes('"role": "claude"'))
  assert.ok(ko.includes('사람의 새 메시지: CIFAR-10 subsets'))
  const en = buildPrompt({ kind: 'chat' }, hub, 'codex', 'en')
  assert.ok(en.includes('--- Skill: Data-flow design ---'))
  assert.ok(en.includes('"role": "codex"'))
  assert.ok(!en.includes('"requests"'))
  // a custom skill without steps lets the agent choose them, and its files are pointed to
  hub.skills.design = parseSkill('---\nname: mine\n---\n# Mine\nAsk about ethics first.', [{ path: 'ref.md', text: 'x' }], 'custom')
  const custom = buildPrompt({ kind: 'chat' }, hub, 'claude', 'en')
  assert.ok(custom.includes('Ask about ethics first.'))
  assert.ok(custom.includes('Draw the graph with 3–10 nodes'))
  assert.ok(custom.includes('skills.design.files'))
  assert.ok(!custom.includes('Data-flow design'))
  assert.equal(designSkill(hub, 'en').name, 'mine')
})

test('organise reads the conversation and folds in design fields from the earlier layout', () => {
  const hub = emptyHub('t0')
  hub.design.question = 'Does X help?'
  const p = buildPrompt({ kind: 'organize' }, hub, 'claude', 'en')
  assert.ok(p.includes('Write nothing to design.chat'))
  assert.ok(p.includes('design.question'))
})

test('a long conversation drops its oldest messages first, never the newest', () => {
  const hub = emptyHub('t0')
  hub.design.chat = Array.from({ length: 60 }, (_, i) => msg(`m${i}`, i % 2 ? 'claude' : 'me', `message ${i} ${'x'.repeat(400)}`))
  const p = buildPrompt({ kind: 'chat' }, hub, 'claude', 'en')
  assert.ok(p.includes('message 59'))
  assert.ok(!p.includes('message 0 '))
  assert.ok(/\d+ earlier messages left out/.test(p))
})

test('the chat prompt tells the agent to wait for the next message in the same terminal', () => {
  const hub = emptyHub('t0')
  hub.design.chatId = 'c-abc123'
  hub.design.chat = [msg('m-1', 'me', 'first'), msg('m-2', 'claude', 'answer'), msg('m-3', 'me', 'second')]
  assert.equal(lastMine(hub), 'second')
  assert.equal(waitCommand(hub, 'codex', 'en'), 'python3 .rnote/agent/chat_wait.py --chat c-abc123 --agent codex --lang en --after m-3')
  for (const lang of ['ko', 'en'] as const) {
    const p = buildPrompt({ kind: 'chat' }, hub, 'claude', lang)
    assert.ok(p.includes(`python3 .rnote/agent/chat_wait.py --chat c-abc123 --agent claude --lang ${lang} --after m-3`))
    assert.ok(p.includes('run_in_background'))
    assert.ok(p.includes('--minutes 110'))
    assert.ok(buildPrompt({ kind: 'chat' }, hub, 'codex', lang).includes('600000'))
    assert.ok(p.includes('STOP'))
  }
  // the organize task is one-off: no waiting
  assert.ok(!buildPrompt({ kind: 'organize' }, hub, 'claude', 'ko').includes('chat_wait'))
})

test('the waiting agent (listener) survives a round trip and is live only for its conversation and agent', () => {
  const hub = emptyHub('t0')
  hub.design.chatId = 'c-abc123'
  const until = new Date(Date.now() + 60000).toISOString()
  hub.listener = { chat: 'c-abc123', agent: 'claude', token: 'tok1', until, busy: false, seen: 'm-3', ideas: {} }
  const back = normalizeHub(encodeHub(hub))
  assert.deepEqual(back.listener, hub.listener)
  assert.ok(liveListener(back, 'claude'))
  assert.equal(liveListener(back, 'codex'), null)
  assert.equal(liveListener(back, 'claude', Date.now() + 120000), null)
  back.design.chatId = 'c-other1'
  assert.equal(liveListener(back, 'claude'), null)
  assert.equal(normalizeHub({ listener: { chat: 'c-1' } }).listener, null)
  // the screen never changes it: a merge keeps the one on disk
  const disk = structuredClone(hub)
  disk.listener = { ...hub.listener!, seen: 'm-5' }
  assert.equal(mergeHub(hub, disk, hub).listener?.seen, 'm-5')
})

test("every agent prompt starts by checking it is in this note's own project", () => {
  const hub = emptyHub('2026-12-15T06:40:01.132Z')
  hub.design.chatId = 'c-abc123'
  hub.design.chat = [msg('m-1', 'me', 'hi')]
  for (const lang of ['ko', 'en'] as const) {
    for (const kind of ['chat', 'organize', 'title', 'meeting', 'references'] as const) {
      const p = buildPrompt({ kind }, hub, 'claude', lang)
      assert.ok(p.indexOf('2026-12-15T06:40:01.132Z') < p.indexOf(lang === 'ko' ? '연구노트 파일' : 'Research note file'), `${lang} ${kind}`)
    }
  }
  assert.ok(waitCommand(hub, 'codex', 'en').includes('--note 2026-12-15T06:40:01.132Z'))
  // a note without its time has no check (an older file); never a broken command line
  assert.ok(!buildPrompt({ kind: 'chat' }, emptyHub(''), 'claude', 'en').includes('Check first'))
  assert.ok(!waitCommand(emptyHub('x; rm -rf ~'), 'codex', 'en').includes('rm'))
})

test('an idea card keeps its detail, how-to and step, and knows when its status is not in the design yet', () => {
  const hub = normalizeHub({
    design: {
      ideas: [
        { id: 'i-1', text: 'Mixup', description: 'blend pairs', implementation: 'alpha 0.2 in preprocess', stage: 'preprocess', status: 'adopted' },
        { id: 'i-2', text: 'Bigger model', status: 'dropped', applied: 'dropped' },
        { id: 'i-3', text: 'Plain', applied: 'nonsense' }
      ]
    }
  })
  const [a, b, c] = hub.design.ideas
  assert.equal(a.detail, 'blend pairs')
  assert.equal(a.how, 'alpha 0.2 in preprocess')
  assert.equal(a.stage, 'preprocess')
  assert.ok(ideaPending(a)) // adopted, not in the design yet
  assert.ok(!ideaPending(b))
  assert.equal(c.applied, '')
  assert.ok(!ideaPending(c))
  // dropped without ever being in the design: nothing to do
  assert.ok(!ideaPending({ ...b, applied: '' }))
  // no longer adopted after being carried in: it must come out
  assert.ok(ideaPending({ ...a, applied: 'adopted', status: 'hold' }))
  assert.ok(!ideaPending({ ...a, applied: 'adopted' }))
  const text = encodeHub(hub)
  assert.ok(text.includes('"how": "alpha 0.2 in preprocess"'))
  assert.ok(!/"i-3"[^}]*"detail"/.test(text)) // empty optional fields stay out of the file
  assert.deepEqual(normalizeHub(text).design.ideas, hub.design.ideas)
})

test('prompts carry the idea rules and the decisions still to carry into the design', () => {
  const hub = emptyHub('t0')
  hub.design.chatId = 'c-abc123'
  hub.design.ideas = normalizeHub({ design: { ideas: [{ id: 'i-1', text: 'Mixup', status: 'adopted', stage: 'preprocess' }, { id: 'i-2', text: 'Done', status: 'hold', applied: 'hold' }] } }).design.ideas
  for (const lang of ['ko', 'en'] as const) {
    for (const kind of ['chat', 'organize'] as const) {
      const p = buildPrompt({ kind }, hub, 'claude', lang)
      assert.ok(p.includes('applied'), `${lang} ${kind}`)
      assert.ok(p.includes('Mixup (id i-1, stage preprocess)'), `${lang} ${kind}`)
      assert.ok(!p.includes('Done (id i-2'), `${lang} ${kind}`)
      assert.ok(p.includes('"how"'), `${lang} ${kind}`)
    }
    assert.ok(buildPrompt({ kind: 'meeting' }, hub, 'codex', lang).includes('"detail"'))
  }
})

test('a button request in the conversation keeps which request it was', () => {
  const hub = normalizeHub({ design: { chat: [{ id: 'm-1', role: 'me', text: '[Re-summarise request] ...', task: 'organize' }, { id: 'm-2', role: 'me', text: 'x', task: 'rm -rf' }] } })
  assert.equal(hub.design.chat[0].task, 'organize')
  assert.equal(hub.design.chat[1].task, undefined)
  assert.deepEqual(normalizeHub(encodeHub(hub)).design.chat, hub.design.chat)
  // the agent gets the request's full text as the newest message
  hub.design.chatId = 'c-abc123'
  assert.ok(buildPrompt({ kind: 'chat' }, { ...hub, design: { ...hub.design, chat: [hub.design.chat[0]] } }, 'claude', 'en').includes('[Re-summarise request]'))
})

test('design fields from the earlier layout are asked about, never folded in unasked', () => {
  const hub = normalizeHub({ design: { question: 'old ablation question', goal: 'old goal', background: 'related work' } })
  assert.deepEqual(legacyFields(hub), ['question', 'goal'])
  for (const lang of ['ko', 'en'] as const) {
    const chat = buildPrompt({ kind: 'chat' }, hub, 'claude', lang)
    assert.ok(chat.includes('design.question, design.goal'))
    assert.ok(!chat.includes('design.background'))
    assert.ok(lang === 'ko' ? chat.includes('먼저 물어봐') : chat.includes('ask the researcher'))
    const organize = buildPrompt({ kind: 'organize' }, hub, 'claude', lang)
    assert.ok(lang === 'ko' ? organize.includes('옮기지 말고') : organize.includes('do not move them'))
  }
  // nothing to say once they are empty
  const empty = normalizeHub({ design: { background: 'related work' } })
  assert.ok(!buildPrompt({ kind: 'chat' }, empty, 'claude', 'en').includes('earlier layout'))
})

test('the polish request is a button request in both languages', () => {
  const hub = normalizeHub({ design: { chat: [{ id: 'm-1', role: 'me', text: '[Polish] ...', task: 'tidy' }, { id: 'm-2', role: 'me', text: 'x', task: 'my-check' }, { id: 'm-3', role: 'me', text: 'x', task: 'Bad Id' }] } })
  assert.equal(hub.design.chat[0].task, 'tidy')
  assert.equal(hub.design.chat[1].task, 'my-check')
  assert.equal(hub.design.chat[2].task, undefined)
  for (const lang of ['ko', 'en'] as const) {
    const tidy = skillTasks(builtinSkill('design', lang)!, lang).find((x) => x.id === 'tidy')!
    assert.equal(tidy.mode, 'chat')
    assert.ok(tidy.body.includes('open'))
  }
  const ko = read('src/i18n-hub.ts')
  for (const key of ['h.reset.legacy', 'h.reset.confirmLegacy', 'h.reset.doneLegacy', 'h.skill.tasks']) {
    assert.equal(ko.split(`'${key}':`).length - 1, 2, key)
  }
})

test('the shipped tasks/ files of the built-in skill are its default buttons', () => {
  for (const id of BUILTIN_TASKS) {
    assert.equal(read(`skills/data-flow/tasks/${id}.md`), defaultTaskFile(id, 'en'))
    assert.equal(read(`skills/data-flow/tasks/${id}.ko.md`), defaultTaskFile(id, 'ko'))
  }
  // the files as a skill carries them change nothing
  const files = BUILTIN_TASKS.flatMap((id) => [{ path: `tasks/${id}.md`, text: defaultTaskFile(id, 'en') }, { path: `tasks/${id}.ko.md`, text: defaultTaskFile(id, 'ko') }])
  for (const lang of ['ko', 'en'] as const) {
    const sk = skillFromFiles([{ path: 'SKILL.md', text: DATA_FLOW_EN }, ...files])
    const list = skillTasks(sk, lang)
    assert.deepEqual(list.map((x) => x.id), [...BUILTIN_TASKS])
    assert.ok(list.every((x) => x.origin === 'builtin' && !x.hidden))
    assert.deepEqual(list.map((x) => x.body), BUILTIN_TASKS.map((id) => DEFAULT_TASKS[lang][id].body))
  }
})

test('a skill changes, hides and adds AI buttons with its tasks/ files', () => {
  const sk = skillFromFiles([
    { path: 'my/SKILL.md', text: '---\nname: mine\n---\nTalk.' },
    { path: 'my/tasks/tidy.md', text: '---\ntitle: Clean up\n---\nFix typos only.' },
    { path: 'my/tasks/tidy.ko.md', text: '---\ntitle: 오타만\n---\n오타만 고쳐 줘.' },
    { path: 'my/tasks/meeting.md', text: '---\nhidden: true\n---\n' },
    { path: 'my/tasks/title.md', text: '---\ntitle: Name it\nmode: chat\n---\nOne title only, for {agent}.' },
    { path: 'my/tasks/stats.md', text: '---\ntitle: Stats check\ntip: seeds and tests\nmode: agent\nwhere: ideas\n---\nCheck the statistics.' },
    { path: 'my/tasks/ask-me.md', text: '---\ntitle: Ask me\n---\nAsk me one question.' },
    { path: 'my/tasks/README.md', text: 'how to write buttons' },
    { path: 'my/tasks/Bad_Name.md', text: 'x' },
    { path: 'my/tasks/empty.md', text: '---\ntitle: Nothing\n---\n' }
  ])
  const en = skillTasks(sk, 'en')
  const by = (id: string) => en.find((x) => x.id === id)
  assert.equal(by('tidy')!.title, 'Clean up')
  assert.equal(by('tidy')!.origin, 'changed')
  assert.equal(skillTasks(sk, 'ko').find((x) => x.id === 'tidy')!.body, '오타만 고쳐 줘.')
  assert.ok(by('meeting')!.hidden)
  assert.equal(by('meeting')!.body, DEFAULT_TASKS.en.meeting.body)
  // a built-in button keeps how it runs
  assert.equal(by('title')!.mode, 'agent')
  assert.deepEqual([by('stats')!.mode, by('stats')!.where, by('stats')!.origin, by('stats')!.tip], ['agent', 'ideas', 'added', 'seeds and tests'])
  assert.deepEqual([by('ask-me')!.mode, by('ask-me')!.where], ['chat', 'summary'])
  for (const id of ['readme', 'README', 'Bad_Name', 'empty']) assert.equal(by(id), undefined)
  // button files are not handed to the agent as reading
  const hub = normalizeHub({ skills: { design: sk } })
  const chat = buildPrompt({ kind: 'chat' }, hub, 'claude', 'en')
  assert.ok(!chat.includes('tasks/tidy.md'))
  // an agent button: the skill's request, then the format the note needs, always
  const title = buildPrompt({ kind: 'title' }, hub, 'claude', 'en')
  assert.ok(title.includes('One title only, for Claude.'))
  assert.ok(title.includes('"titleCandidates"'))
  const stats = buildPrompt({ kind: 'task', id: 'stats' }, hub, 'codex', 'ko')
  assert.ok(stats.includes('Check the statistics.'))
  assert.ok(stats.includes('데이터 흐름 연결도'))
  assert.ok(stats.includes('먼저 확인') || !hub.createdAt)
})

test('a skill shown as text and saved again is the same skill; an edit is remembered', () => {
  for (const lang of ['ko', 'en'] as const) {
    for (const stage of ['design', 'experiment', 'analysis', 'paper', 'library'] as const) {
      const sk = builtinSkill(stage, lang)
      const back = parseSkill(skillMarkdown(sk, stage), [], 'builtin')
      assert.equal(back.name, sk.name, stage)
      assert.equal(back.title, sk.title, stage)
      assert.equal(back.description, sk.description, stage)
      assert.deepEqual(back.sections, sk.sections, stage)
      assert.equal(back.body.trim(), sk.body.trim(), stage)
    }
    assert.ok(builtinSkillText('analysis', lang).startsWith('---\nname: analysis'))
  }
  // a title with a colon or quotes survives the trip
  const odd = parseSkill('---\nname: x\ntitle: "A: \'b\'"\ndescription: c # d\n---\nbody')
  assert.equal(parseSkill(skillMarkdown(odd)).title, odd.title)
  // the time of an edit is kept with the note
  const edited = { ...parseSkill('---\nname: e\n---\nmine'), edited: '2026-01-01T00:00:00Z' }
  assert.equal(normSkill(encodeSkill(edited))?.edited, '2026-01-01T00:00:00Z')
  assert.equal(normSkill(encodeSkill(parseSkill('---\nname: e\n---\nmine')))?.edited, undefined)
  // a tab without its own skill follows the built-in one
  assert.equal(stageSkill({}, 'library', 'en').name, 'library')
  assert.equal(stageSkill({ library: edited }, 'library', 'en').body, 'mine')
})

test('a tab skill changes only its own tab\'s AI buttons, and can add one there', () => {
  const lang = 'en'
  const base = allTasks({}, lang)
  assert.deepEqual(base.map((x) => x.id), [...BUILTIN_TASKS])
  assert.deepEqual(stageTaskIds('analysis'), ['analyze', 'figures'])
  assert.ok(stageTaskIds('paper').includes('paper-plan') && !stageTaskIds('paper').includes('ref-check'))
  const analysis = parseSkill('---\nname: a\n---\nbody', [
    { path: 'tasks/analyze.md', text: '---\ntitle: Compare seeds\n---\nCompare every seed.' },
    { path: 'tasks/train.md', text: '---\ntitle: Not here\n---\nnope' },
    { path: 'tasks/plots.md', text: '---\ntitle: Draw plots\nwhere: summary\n---\nDraw the curves.' }
  ])
  const got = allTasks({ analysis }, lang)
  const by = (id: string) => got.find((x) => x.id === id)!
  assert.equal(by('analyze').title, 'Compare seeds')
  assert.equal(by('analyze').origin, 'changed')
  // another tab's button is not the analysis skill's to change
  assert.equal(by('train').title, base.find((x) => x.id === 'train')!.title)
  // an added button lands in the skill's own tab
  assert.equal(by('plots').where, 'analysis')
  // the design skill still sets the rest
  const design = parseSkill('---\nname: d\n---\nbody', [{ path: 'tasks/train.md', text: '---\ntitle: Train it\n---\nGo.' }])
  assert.equal(allTasks({ design, analysis }, lang).find((x) => x.id === 'train')!.title, 'Train it')
})
