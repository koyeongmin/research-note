// Images and videos a run keeps (run.log_image / run.log_video): which thumbnails the note embeds,
// that TS (worker) and Python (rnote.py on a remote server) embed the same, and what rnote.py writes.
import { execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { detailOf, makeBundle, mediaPathOk, THUMB_BUDGET, thumbPathOk, thumbPicks } from './derive'
import { makeProject, run, version } from './fixtures'
import type { MediaEntry } from './model'
import * as store from './store'

const helper = new URL('../python/rnote.py', import.meta.url).pathname

function python(): string | null {
  for (const exe of ['python3', 'python']) {
    try {
      execFileSync(exe, ['--version'], { stdio: 'ignore' })
      return exe
    } catch {
      // try the next
    }
  }
  return null
}

const entry = (name: string, step: number, extra: Partial<MediaEntry> = {}): MediaEntry => ({
  name,
  step,
  kind: 'image',
  path: `.rnote/media/r/${name}/${step}.png`,
  thumb: `.rnote/media/r/${name}/${step}.thumb.jpg`,
  at: '2026-12-01T00:00:00+09:00',
  ...extra
})

test('media paths: only under .rnote/media/, no climbing out', () => {
  assert.ok(mediaPathOk('.rnote/media/r1/samples/3.png'))
  assert.ok(mediaPathOk('.rnote/media/r1/롤아웃/3.mp4'))
  for (const bad of ['../x.png', '.rnote/media/../runs/r1.json', '/etc/passwd', '.rnote/media//x.png', '.rnote/media/a\\b.png', '.rnote/mediax/a.png', '.rnote/media/./a.png', 3, null]) {
    assert.equal(mediaPathOk(bad), false, String(bad))
  }
  assert.ok(thumbPathOk('.rnote/media/r/s/1.thumb.jpg'))
  assert.equal(thumbPathOk('.rnote/media/r/s/1.mp4'), false)
})

test('thumbPicks: newest runs first, at most six evenly spaced per name', () => {
  const many = Array.from({ length: 10 }, (_, i) => entry('samples', i))
  const old = run('old', 'v001', { startedAt: '2026-11-01T00:00:00+09:00', media: [entry('samples', 0, { thumb: '.rnote/media/old/0.thumb.jpg' })] })
  const fresh = run('new', 'v001', { startedAt: '2026-12-01T00:00:00+09:00', media: [...many, entry('rollout', 9, { kind: 'video', thumb: '../../secret.jpg' })] })
  const picks = thumbPicks([old, fresh])
  assert.deepEqual(picks.slice(0, 6).map((p) => p.split('/')[4]), ['0.thumb.jpg', '2.thumb.jpg', '4.thumb.jpg', '5.thumb.jpg', '7.thumb.jpg', '9.thumb.jpg'])
  assert.equal(picks[6], '.rnote/media/old/0.thumb.jpg', 'the older run comes after; the bad path is skipped')
  assert.equal(picks.length, 7)
})

test('the bundle carries thumbData in place of thumb, and the detail keeps media', () => {
  const r = run('r1', 'v001', { media: [entry('samples', 1), { ...entry('samples', 2), thumbData: 'data:image/png;base64,FORGED' }] })
  const b = makeBundle([version(1)], [r], '', new Map([['.rnote/media/r/samples/1.thumb.jpg', 'data:image/jpeg;base64,AAAA']]))
  const media = b.runs[0].media!
  assert.deepEqual(Object.keys(media[0]), ['name', 'step', 'kind', 'path', 'at', 'thumbData'])
  assert.equal(media[0].thumbData, 'data:image/jpeg;base64,AAAA')
  assert.equal(media[1].thumbData, undefined, 'a thumbData already in a record is dropped')
  assert.equal(media[1].thumb, undefined)
  assert.equal(detailOf(b.versions, b.runs, 'v001')!.runs[0].media!.length, 2)
})

async function writeThumb(root: string, rel: string, bytes: number): Promise<void> {
  const file = join(root, ...rel.split('/'))
  await fs.mkdir(join(file, '..'), { recursive: true })
  await fs.writeFile(file, Buffer.alloc(bytes, 7))
}

test('the worker and rnote.py embed the same thumbnails, within the budget', async () => {
  const py = python()
  if (!py) return // no python on this machine
  const root = await makeProject()
  const base = join(root, '.rnote')
  // 3 runs x 2 names x 8 steps of ~40KB thumbnails: more than the budget holds
  for (const [i, id] of ['ra', 'rb', 'rc'].entries()) {
    const media: MediaEntry[] = []
    for (const name of ['samples', 'rollout']) {
      for (let step = 0; step < 8; step++) {
        const thumb = `.rnote/media/${id}/${name}/${step}.thumb.jpg`
        await writeThumb(root, thumb, 30_000 + step)
        media.push({ name, step, kind: name === 'rollout' ? 'video' : 'image', path: `.rnote/media/${id}/${name}/${step}.png`, thumb, at: 'x' })
      }
    }
    // too big, outside .rnote/media, and a link out of it: never embedded
    await writeThumb(root, `.rnote/media/${id}/big/0.thumb.png`, 300_000)
    media.push({ name: 'big', step: 0, kind: 'image', path: `.rnote/media/${id}/big/0.png`, thumb: `.rnote/media/${id}/big/0.thumb.png` })
    await fs.writeFile(join(base, 'secret.png'), 'secret')
    await fs.symlink(join(base, 'secret.png'), join(base, 'media', id, 'link.png'))
    media.push({ name: 'link', step: 0, kind: 'image', path: `.rnote/media/${id}/link.png`, thumb: `.rnote/media/${id}/link.png` })
    await fs.writeFile(join(base, 'runs', `${id}.json`), JSON.stringify(run(id, 'v002', { startedAt: `2026-12-0${i + 1}T00:00:00+09:00`, media })))
  }
  const [versions, runs] = await Promise.all([store.readVersions(root), store.readRuns(root)])
  const thumbs = await store.thumbData(root, runs)
  const used = [...thumbs.values()].reduce((n, u) => n + u.length, 0)
  assert.ok(used <= THUMB_BUDGET && thumbs.size >= 10, `${thumbs.size} thumbnails, ${used} chars`)
  assert.ok([...thumbs.keys()].every((k) => k.startsWith('.rnote/media/rc/') || k.startsWith('.rnote/media/rb/')), 'the newest runs come first')
  assert.ok(![...thumbs.keys()].some((k) => k.includes('big') || k.includes('link')))
  const ts = store.recordsText(versions, runs, thumbs)
  const out = execFileSync(py, ['-c', 'import sys; sys.path.insert(0, sys.argv[1]); import rnote; sys.stdout.write(rnote.bundle_text(sys.argv[2]))', join(helper, '..'), root], { encoding: 'utf8', maxBuffer: 64 << 20 })
  assert.equal(JSON.stringify(JSON.parse(out)), ts)
})

function pyRun(py: string, root: string, code: string, env: Record<string, string> = {}): string {
  const script = [
    'import sys, os, json',
    'sys.path.insert(0, sys.argv[1])',
    'import rnote',
    'root = sys.argv[2]',
    code
  ].join('\n')
  return execFileSync(py, ['-c', script, join(helper, '..'), root], { encoding: 'utf8', env: { ...process.env, ...env } })
}

test('rnote.py keeps images and videos under .rnote/media/, out of git', async () => {
  const py = python()
  if (!py) return
  const root = await makeProject()
  // a tiny PNG made without Pillow or numpy (the fallback encoder needs only numpy-like rows)
  const out = pyRun(py, root, [
    'class Rows:',
    '    ndim = 3; shape = (2, 3, 3)',
    '    def __getitem__(self, y): return Row()',
    'class Row:',
    '    def tobytes(self): return bytes([200, 10, 10] * 3)',
    'open(os.path.join(root, "pic.png"), "wb").write(rnote._png_bytes(Rows()))',
    'open(os.path.join(root, "ep.mp4"), "wb").write(b"\\x00" * 100)',
    'run = rnote.log(hparams={"lr": 1}, version="v002", root=root)',
    'a = run.log_image("samples", os.path.join(root, "pic.png"), step=3, caption="ep 3")',
    'b = run.log_image("samples", os.path.join(root, "pic.png"))',
    'c = run.log_video("rollout", os.path.join(root, "ep.mp4"), step=3)',
    'd = run.log_image("bad", object())',
    'run.finish()',
    'print(json.dumps([a, b, c, d]))'
  ].join('\n'))
  const [a, b, c, d] = JSON.parse(out.trim().split('\n').pop()!) as (MediaEntry | null)[]
  assert.equal(a!.path.replace(/^\.rnote\/media\/[^/]+\//, ''), 'samples/3.png')
  assert.equal(a!.caption, 'ep 3')
  assert.ok(a!.thumb, 'a thumbnail (Pillow, or the small file itself)')
  assert.equal(b!.step, 1, 'without a step: the count so far')
  assert.equal(c!.kind, 'video')
  assert.ok(c!.path.endsWith('rollout/3.mp4'))
  assert.equal(d, null, 'an unknown value is skipped, not raised')
  assert.equal(await fs.readFile(join(root, '.rnote/media/.gitignore'), 'utf8'), '*\n')
  await fs.access(join(root, ...a!.path.split('/')))
  const runs = await store.readRuns(root)
  const mine = runs.find((r) => r.media?.length)!
  assert.deepEqual(mine.media!.map((m) => `${m.name}:${m.step}`), ['samples:3', 'samples:1', 'rollout:3'])
  // the note embeds the image thumbnail
  await store.ensureHub(root)
  await store.writeBundle(root)
  const rec = JSON.parse((await store.readHub(root))!.records)
  const shown = rec.runs.find((r: { id: string }) => r.id === mine.id).media[0]
  assert.ok(String(shown.thumbData).startsWith('data:image/'))
})

test('a trial keeps no images', async () => {
  const py = python()
  if (!py) return
  const root = await makeProject()
  await fs.writeFile(join(root, 'pic.png'), 'x')
  const out = pyRun(py, root, [
    'run = rnote.log(hparams={"lr": 1}, version="v002", root=root)',
    'print(json.dumps(run.log_image("samples", os.path.join(root, "pic.png"), step=1)))'
  ].join('\n'), { RNOTE_TRIAL: '1' })
  assert.equal(out.trim().split('\n').pop(), 'null')
  await assert.rejects(fs.access(join(root, '.rnote/media')))
})

test('without Pillow, an array becomes a PNG and its thumbnail', async () => {
  const py = python()
  if (!py) return
  try {
    execFileSync(py, ['-c', 'import numpy'], { stdio: 'ignore' })
  } catch {
    return // no numpy here
  }
  const root = await makeProject()
  const out = pyRun(py, root, [
    'sys.modules["PIL"] = None',
    'import numpy as np',
    'run = rnote.log(hparams={"lr": 1}, version="v002", root=root)',
    'e = run.log_image("samples", np.random.rand(3, 300, 200), step=0)',
    'run.finish()',
    'print(json.dumps(e))'
  ].join('\n'))
  const e = JSON.parse(out.trim().split('\n').pop()!) as MediaEntry
  assert.deepEqual([e.w, e.h], [200, 300])
  assert.ok(e.thumb!.endsWith('0.thumb.png'))
  const png = await fs.readFile(join(root, ...e.thumb!.split('/')))
  assert.equal(png.subarray(1, 4).toString(), 'PNG')
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [67, 100], 'downsampled to at most 128 a side')
})
