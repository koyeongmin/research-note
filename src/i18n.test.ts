import { assert, test } from 'orca/testing'
import { MESSAGES, resolveLang, setLang, t } from './i18n'

const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',')

test('Korean and English have the same keys and placeholders', () => {
  const ko = MESSAGES.ko
  const en = MESSAGES.en
  assert.deepEqual(Object.keys(en).sort(), Object.keys(ko).sort())
  for (const key of Object.keys(ko) as (keyof typeof ko)[]) {
    assert.equal(vars(en[key]), vars(ko[key]), `placeholders differ for ${key}`)
    assert.ok(en[key].trim().length > 0 || ko[key].trim().length === 0 || key === 'p.howTo.agentAfter', `empty English for ${key}`)
  }
})

test('t fills placeholders in the current language', () => {
  setLang('en')
  assert.equal(t('p.versions', { count: 3 }), '3 versions')
  setLang('ko')
  assert.equal(t('p.versions', { count: 3 }), '버전 3개')
})

test('resolveLang: stored choice first, then the locale', () => {
  assert.equal(resolveLang('en', 'ko-KR'), 'en')
  assert.equal(resolveLang(null, 'ko-KR'), 'ko')
  assert.equal(resolveLang(null, 'en-US'), 'en')
  assert.equal(resolveLang('fr', undefined), 'en')
})
