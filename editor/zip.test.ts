import { deflateRawSync } from 'node:zlib'
import { assert, test } from 'orca/testing'
import { SKILL_TEXT_EXT, skillFromFiles } from '../src/skills'
import { readZipTexts, writeZip } from './zip'

/** A zip written the plain way: local headers, then the central directory, then its end record. */
function makeZip(entries: { path: string; text: string; store?: boolean; encrypted?: boolean }[]): ArrayBuffer {
  const parts: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.path, 'utf8')
    const raw = Buffer.from(e.text, 'utf8')
    const data = e.store ? raw : deflateRawSync(raw)
    const method = e.store ? 0 : 8
    const flags = 0x0800 | (e.encrypted ? 1 : 0)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(name.length, 26)
    parts.push(local, name, data)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50, 0)
    c.writeUInt16LE(20, 4)
    c.writeUInt16LE(20, 6)
    c.writeUInt16LE(flags, 8)
    c.writeUInt16LE(method, 10)
    c.writeUInt32LE(data.length, 20)
    c.writeUInt32LE(raw.length, 24)
    c.writeUInt16LE(name.length, 28)
    c.writeUInt32LE(offset, 42)
    central.push(c, name)
    offset += local.length + name.length + data.length
  }
  const dir = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(dir.length, 12)
  end.writeUInt32LE(offset, 16)
  const all = Buffer.concat([...parts, dir, end])
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength) as ArrayBuffer
}

test('a skill zip: text files inflated, binaries, encrypted and escaping entries left out', async () => {
  const zip = makeZip([
    { path: 'my-skill/', text: '' },
    { path: 'my-skill/SKILL.md', text: '---\nname: mine\ntitle: 내 스킬\n---\n# 내 스킬\n데이터부터 물어봐요.' },
    { path: 'my-skill/refs/notes.txt', text: 'stored as is', store: true },
    { path: 'my-skill/logo.png', text: 'PNG' },
    { path: 'my-skill/secret.md', text: 'x', encrypted: true },
    { path: '../evil.md', text: 'no' }
  ])
  const files = await readZipTexts(zip, (p) => SKILL_TEXT_EXT.test(p))
  assert.deepEqual(files.map((f) => f.path), ['my-skill/SKILL.md', 'my-skill/refs/notes.txt'])
  assert.equal(files[1].text, 'stored as is')
  const skill = skillFromFiles(files)
  assert.equal(skill.title, '내 스킬')
  assert.ok(skill.body.includes('데이터부터'))
  assert.deepEqual(skill.files.map((f) => f.path), ['refs/notes.txt'])
})

test('something that is not a zip is refused', async () => {
  await assert.rejects(readZipTexts(new TextEncoder().encode('just text, no zip').buffer as ArrayBuffer, () => true))
})

test('a written zip reads back, Korean names and text included', async () => {
  const files = [{ path: 'data-flow/SKILL.md', text: '---\nname: x\n---\n본문' }, { path: 'data-flow/tasks/정리.md', text: '' }, { path: 'a.txt', text: 'abc' }]
  const back = await readZipTexts(writeZip(files), () => true)
  assert.deepEqual(back, files)
})
