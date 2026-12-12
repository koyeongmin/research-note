// src/generated/assets.ts must match python/ and templates/: run `node scripts/embed-assets.mjs`.
import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'
import { agentGuide, agentRules, rnotePy } from './generated/assets'

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

test('embedded assets are current', () => {
  assert.equal(rnotePy, read('python/rnote.py'), 'python/rnote.py changed: run node scripts/embed-assets.mjs')
  assert.equal(agentGuide, read('templates/AGENT_GUIDE.md'))
  assert.equal(agentRules, read('templates/agent-rules.md'))
})
