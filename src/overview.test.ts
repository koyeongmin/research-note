import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { summarize } from './derive'
import { makeProject, version } from './fixtures'
import { emptyHub, normalizeHub } from './hub'
import { cleanOverview, hubOverview, overviewEmpty } from './overview'
import * as main from './worker'

function filledHub() {
  return normalizeHub({
    ...emptyHub('2026-11-30T09:00:00+09:00'),
    title: 'SE blocks on small data',
    design: {
      question: '\n## Does channel attention help with 10% of CIFAR-10?\nmore text',
      goal: 'ignored while there is a question',
      flow: [
        { id: 'a', title: 'data', status: 'decided' },
        { id: 'b', title: 'model', status: 'discussing' }
      ],
      ideas: [
        { id: 'i1', text: 'SE', status: 'new', createdAt: '2026-11-30T10:30:00+09:00' },
        { id: 'i2', text: 'mixup', status: 'adopted' }
      ],
      references: [
        { id: 'r1', title: 'SE-Net', uses: [{ kind: 'research', where: 'v002', what: 'the block' }] },
        { id: 'r2', title: 'ResNet', key: 'he2016', uses: [{ kind: 'paper', where: 'intro', what: 'baseline' }] },
        { id: 'r3', title: 'both', uses: [{ kind: 'research', where: 'design', what: 'x' }, { kind: 'paper', where: 'method', what: 'y' }] }
      ],
      chat: [{ id: 'm1', role: 'me', text: 'hi', createdAt: '2026-12-01T08:00:00+09:00' }]
    },
    jobs: [{ id: 'j-20261130-120000-abcd', status: 'running', command: 'python train.py' }],
    analysis: { metric: '', summary: 'SE helps a little', versions: { v002: { verdict: 'worse' } } },
    paper: { venue: 'NeurIPS', plan: 'claim', sections: [{ id: 's1', title: 'Intro', status: 'draft' }, { id: 's2', title: 'Method', status: 'polished' }, { id: 's3', title: 'Exp', status: 'todo' }] }
  })
}

test('the overview says where each tab stands', () => {
  const versions = summarize(
    [version(1, { status: 'success', metrics: { val_acc: 0.8 } }), version(2, { status: 'failed', metrics: { val_acc: 0.85 } }), version(3)],
    []
  )
  const o = hubOverview(filledHub(), versions)
  assert.equal(o.title, 'SE blocks on small data')
  assert.equal(o.question, 'Does channel attention help with 10% of CIFAR-10?')
  assert.deepEqual(o.flow, { total: 2, decided: 1 })
  assert.deepEqual(o.ideas, { total: 2, pending: 1 })
  // the draft v003 isn't counted, but it is the newest
  assert.equal(o.versions.count, 2)
  assert.equal(o.versions.latest?.id, 'v003')
  assert.equal(o.jobs, 1)
  // v002 is better by the numbers, but the person's verdict wins
  assert.deepEqual(o.analysis.counts, { baseline: 1, worse: 1 })
  assert.deepEqual(o.analysis.best, { metric: 'val_acc', id: 'v002', value: 0.85 })
  assert.equal(o.analysis.summary, true)
  assert.deepEqual(o.paper, { venue: 'NeurIPS', template: '', sections: 3, drafted: 2, polished: 1, plan: true })
  assert.deepEqual(o.refs, { research: 2, paper: 2 })
  assert.equal(o.lastActivity, '2026-12-01T08:00:00+09:00')
  assert.equal(overviewEmpty(o), false)
})

test('a new note is empty, a long question is cut, and a goal stands in for no question', () => {
  const blank = hubOverview(emptyHub(), [])
  assert.equal(overviewEmpty(blank), true)
  const hub = emptyHub()
  hub.design.goal = 'x'.repeat(400)
  const o = hubOverview(hub, [])
  assert.equal(o.question.length, 160)
  assert.ok(o.question.endsWith('…'))
  assert.equal(overviewEmpty(o), false)
})

test('a reported overview is made whole and bounded', () => {
  assert.equal(cleanOverview(null), null)
  assert.equal(cleanOverview([1]), null)
  const o = cleanOverview({ title: 'x'.repeat(1000), flow: { total: -3, decided: 'a' }, analysis: { counts: { improved: 2, 'bad key': 1, worse: 0 } }, versions: { latest: { id: 'v001', status: 'success' } } })!
  assert.equal(o.title.length, 300)
  assert.deepEqual(o.flow, { total: 0, decided: 0 })
  assert.deepEqual(o.analysis.counts, { improved: 2 })
  assert.deepEqual(o.versions.latest, { id: 'v001', title: '', status: 'success', running: false })
  const full = hubOverview(filledHub(), [])
  assert.deepEqual(cleanOverview(JSON.parse(JSON.stringify(full))), full)
})

function hostFor(root: string, hostId = 'local') {
  return mockHost({
    storage: { lang: 'en' },
    results: {
      'workspace.readContext': { workspaceId: 'ctx-1', branch: 'main', displayName: 'demo', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'list-1', kind: 'folder', name: 'demo', path: root, branch: 'main', hostId }], truncated: false },
      'statusBar.update': { ok: true },
      'editor.open': { opened: true }
    }
  })
}

test('the panel gets a local note overview from the file, and none without the file', async () => {
  const root = await makeProject()
  const worker = await mountWorker(main, { host: hostFor(root) })
  try {
    let state = await worker.request('project.state')
    assert.equal(state.kind === 'ok' && state.overview, null)
    await fs.writeFile(join(root, '.rnote/project.rnote'), JSON.stringify(filledHub()))
    state = await worker.request('project.state')
    assert.equal(state.kind, 'ok')
    if (state.kind === 'ok') {
      assert.equal(state.overview?.title, 'SE blocks on small data')
      // the project's own records count (a draft only while it trains)
      assert.ok(state.versions.length > 0)
      assert.equal(state.overview?.versions.count, state.versions.filter((v) => v.status !== 'draft' || v.running).length)
      assert.equal(state.overview?.versions.latest?.id, state.versions[state.versions.length - 1].id)
    }
  } finally {
    await worker.deactivate()
  }
})

test('a remote note reports its overview apart from its versions, and both are kept', async () => {
  const root = await makeProject()
  const worker = await mountWorker(main, { host: hostFor(root, 'runtime:gpu-server') })
  try {
    const versions = summarize([version(1), version(2)], [])
    await worker.request('bundle.report', { versions })
    await worker.request('bundle.report', { overview: hubOverview(filledHub(), versions) })
    let state = await worker.request('project.state')
    assert.equal(state.kind, 'remote')
    if (state.kind === 'remote') {
      assert.deepEqual(state.versions?.map((v) => v.id), ['v001', 'v002'])
      assert.equal(state.overview?.title, 'SE blocks on small data')
      assert.ok(state.reportedAt)
    }
    // a later versions report keeps the overview
    await worker.request('bundle.report', { versions: summarize([version(1)], []) })
    state = await worker.request('project.state')
    assert.equal(state.kind === 'remote' && state.overview?.paper.venue, 'NeurIPS')
    assert.equal(state.kind === 'remote' && state.versions?.length, 1)
  } finally {
    await worker.deactivate()
  }
})
