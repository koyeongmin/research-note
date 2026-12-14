import { assert, test } from 'orca/testing'
import { applyChoice, cleanChoice, codexModelsFromCache, effortsFor, normModelList } from './models'

test('choices: unsafe names and unknown efforts fall back to the default', () => {
  assert.deepEqual(cleanChoice('claude', { model: 'opus', effort: 'max' }), { model: 'opus', effort: 'max' })
  assert.deepEqual(cleanChoice('claude', { model: 'claude-opus-5-5[1m]', effort: 'ultra' }), { model: 'claude-opus-5-5[1m]', effort: '' })
  assert.deepEqual(cleanChoice('codex', { model: 'gpt-6.2-sol', effort: 'ultra' }), { model: 'gpt-6.2-sol', effort: 'ultra' })
  for (const bad of ['a b', 'x;y', '$(id)', '`id`', "a'b", '-m', 'a|b', '../x'.repeat(30)]) assert.equal(cleanChoice('codex', { model: bad }).model, '', bad)
  assert.equal(cleanChoice('codex', { model: 'gpt[1m]' }).model, '') // brackets are only for Claude's env value
  assert.deepEqual(cleanChoice('claude', null), { model: '', effort: '' })
})

test('applyChoice: env for Claude Code, flags for Codex, nothing when default', () => {
  const ev = { command: 'codex --yolo', env: {} }
  assert.deepEqual(applyChoice('codex', { model: '', effort: '' }, ev), ev)
  assert.equal(applyChoice('codex', { model: '', effort: 'low' }, ev).command, 'codex --yolo -c model_reasoning_effort=low')
  assert.deepEqual(applyChoice('claude', { model: 'fable', effort: '' }, { command: 'claude', env: {} }), { command: 'claude', env: { ANTHROPIC_MODEL: 'fable' } })
})

test('Codex model cache: listed models with their efforts, hidden ones skipped', () => {
  const cache = {
    models: [
      { slug: 'gpt-a', display_name: 'GPT-A', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'ultra' }, { effort: 'weird' }] },
      { slug: 'gpt-hidden', visibility: 'hide', supported_reasoning_levels: [] },
      { slug: 'bad slug', visibility: 'list' }
    ]
  }
  const list = codexModelsFromCache(cache)
  assert.deepEqual(list, [{ id: 'gpt-a', label: 'GPT-A', efforts: ['low', 'ultra'] }])
  assert.deepEqual(normModelList(JSON.parse(JSON.stringify(list))), list)
  assert.deepEqual(normModelList({ 'gpt-6.2-sol': 'low max nope', 'bad id': 'low' }), [{ id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol', efforts: ['low', 'max'] }])
  assert.deepEqual(codexModelsFromCache('nope'), [])
  assert.deepEqual(effortsFor('codex', 'gpt-a', list), ['low', 'ultra'])
  assert.deepEqual(effortsFor('codex', 'unknown', list), ['low', 'medium', 'high', 'xhigh', 'max'])
})
