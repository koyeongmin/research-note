// The paper tab and the References tab: the uploaded LaTeX template (read in the tab, unpacked by
// rnote.py without ever writing outside the paper folder), the cited references kept in step with
// the LaTeX, and the references the research consulted, each with where and what for.
import { execFile, execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { emptyHub, encodeHub, mergeHub, normalizeHub, type Reference } from './hub'
import { rnotePy } from './generated/assets'
import { findMainTex, isMainTex, libraryRefs, plannedOnly, plannedSections, refMatches, safeMember, shortAuthors, templateFiles } from './paper'

function rnote(root: string, args: string[], env: Record<string, string> = {}): Promise<{ out: string; code: number }> {
  return new Promise((resolve) => {
    // an agent's call is told apart from the person's by its environment
    const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|CODEX)/.test(k)))
    execFile('python3', ['.rnote/rnote.py', ...args], { cwd: root, timeout: 30000, env: { ...base, RNOTE_LANG: 'en', LANG: 'C', ...env } }, (err, stdout, stderr) => {
      resolve({ out: stdout + stderr, code: err ? ((err as { code?: number }).code ?? 1) : 0 })
    })
  })
}

async function project(hub = emptyHub('t0')): Promise<string> {
  const root = await fs.mkdtemp(join(tmpdir(), 'rnote-paper-'))
  await fs.mkdir(join(root, '.rnote'), { recursive: true })
  await fs.writeFile(join(root, '.rnote/rnote.py'), rnotePy)
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))
  return root
}

const readHub = async (root: string) => normalizeHub(await fs.readFile(join(root, '.rnote/project.rnote'), 'utf8'))
const exists = (p: string) => fs.access(p).then(() => true, () => false)

const ref = (o: Partial<Reference>): Reference => ({ id: 'r', title: 'T', url: '', note: '', author: 'me', uses: [], ...o })

test('a template zip as the tab reads it: safe entries, one top folder dropped, the main .tex found', () => {
  assert.equal(safeMember('a/b.tex'), 'a/b.tex')
  for (const bad of ['/etc/x', '../x', 'a/../../x', 'C:/x', '__MACOSX/a/b', 'a/._b.tex', 'a/.DS_Store']) assert.equal(safeMember(bad), null, bad)
  assert.deepEqual(templateFiles(['neurips/', 'neurips/main.tex', 'neurips/style.sty', '__MACOSX/neurips/._main.tex']), { files: ['main.tex', 'style.sty'], strip: 'neurips/' })
  assert.deepEqual(templateFiles(['main.tex', 'fig/a.pdf']), { files: ['main.tex', 'fig/a.pdf'], strip: '' })
  assert.ok(isMainTex('% x\n\\documentclass[review]{acmart}\n'))
  assert.ok(!isMainTex('% \\documentclass{article}\n\\section{A}'))
  const tex = (path: string, main = true) => ({ path, text: main ? '\\documentclass{article}' : '\\section{x}' })
  assert.equal(findMainTex([tex('t/sample-paper.tex'), tex('t/sections/intro.tex', false), tex('t/main.tex')]), 't/main.tex')
  assert.equal(findMainTex([tex('t/supplementary.tex'), tex('t/cvpr.tex')]), 't/cvpr.tex')
  assert.equal(findMainTex([tex('a.tex', false)]), '')
})

test('the References tab: research and paper sub-tabs, search, short author lists', () => {
  const refs = [
    ref({ id: 'a', title: 'Legacy, no uses' }),
    ref({ id: 'b', title: 'Read for v004', uses: [{ kind: 'research', where: 'v004', what: 'residual idea' }] }),
    ref({ id: 'c', title: 'Cited', key: 'he2016', uses: [{ kind: 'paper', where: 'Introduction', what: '' }] }),
    ref({ id: 'd', title: 'Both', key: 'v2017', uses: [{ kind: 'research', where: 'design', what: 'attention' }, { kind: 'paper', where: 'Method', what: 'x' }] }),
    ref({ id: 'e', title: 'Cited once, no use left', key: 'old' })
  ]
  assert.deepEqual(libraryRefs(refs, 'research').map((r) => r.id), ['a', 'b', 'd'])
  assert.deepEqual(libraryRefs(refs, 'paper').map((r) => r.id), ['c', 'd'])
  assert.ok(refMatches(refs[1], 'RESIDUAL v004'))
  assert.ok(!refMatches(refs[1], 'attention'))
  // the outline plans to cite c (cited already), a (no use yet) and f (added from the outline)
  const all = [...refs, ref({ id: 'f', title: 'Planned, never cited', key: 'f2020' })]
  const plan = plannedSections([
    { id: 'intro', title: 'Introduction', status: 'todo', note: '', points: [], refs: ['c', 'f'] },
    { id: 'related', title: 'Related Work', status: 'todo', note: '', points: [], refs: ['f', 'a'] }
  ])
  assert.deepEqual(plan.get('f'), ['Introduction', 'Related Work'])
  assert.deepEqual(libraryRefs(all, 'research', plan).map((r) => r.id), ['b', 'd'], 'a reference with no use the outline plans to cite is the paper\'s')
  assert.deepEqual(plannedOnly(all, plan).map((r) => r.id), ['a', 'f'], 'c is cited already: it is listed with the cited ones')
  assert.equal(shortAuthors('Kaiming He and Xiangyu Zhang and Jian Sun'), 'He et al.')
  assert.equal(shortAuthors('He, Kaiming and Sun, Jian'), 'He, Sun')
})

test('the paper and references in the note: read, written back and merged field by field', () => {
  const hub = normalizeHub({
    design: { references: [{ id: 'r1', title: 'A', key: 'bad key!', authors: 'X', uses: [{ kind: 'paper', where: 'Intro', what: 'why', by: 'claude' }, { kind: 'other', where: 'design' }, { where: '', what: '' }] }, 'Just a title'] },
    paper: { lang: 'ko', venue: 'V', dir: '../out', template: { name: 't.zip', main: 'main.tex', files: ['main.tex'], size: 3 }, sections: [{ id: 'intro', title: 'Intro', status: 'weird', points: ['problem', 42, ''], refs: ['r1', 'bad id!', 'r1'] }, { id: 'intro', title: 'dup' }, { id: 'x' }] }
  })
  const [r1, r2] = hub.design.references
  assert.equal(r1.key, undefined, 'a key that is not a BibTeX key is dropped')
  assert.equal(r1.authors, 'X')
  assert.deepEqual(r1.uses, [{ kind: 'paper', where: 'Intro', what: 'why', by: 'claude' }, { kind: 'research', where: 'design', what: '' }])
  assert.deepEqual(r2.uses, [])
  assert.equal(hub.paper.dir, 'paper', 'a folder outside the project falls back to paper/')
  assert.equal(hub.paper.lang, 'ko')
  // an empty point stays (it may be being typed); a bad or repeated reference id goes
  assert.deepEqual(hub.paper.sections, [{ id: 'intro', title: 'Intro', status: 'todo', note: '', points: ['problem', '42', ''], refs: ['r1'] }])
  assert.deepEqual(normalizeHub(JSON.parse(encodeHub(hub))).paper, hub.paper)
  assert.ok(!('paper' in JSON.parse(encodeHub(emptyHub('t')))))
  // an agent writing the plan and the person changing a section's status both stay
  const base = emptyHub('t')
  base.paper.sections = [{ id: 'intro', title: 'Introduction', status: 'outline', note: '', points: ['problem'], refs: [] }]
  const agent = structuredClone(base)
  agent.paper.plan = 'claim'
  agent.paper.planBy = 'codex'
  agent.paper.sections[0].note = 'para 1: problem'
  const mine = structuredClone(base)
  mine.paper.venue = 'NeurIPS'
  mine.paper.sections[0].status = 'polished'
  mine.paper.sections[0].points.push('our idea')
  agent.paper.sections[0].refs = ['r1']
  const merged = mergeHub(base, agent, mine)
  assert.deepEqual(merged.paper.sections[0].points, ['problem', 'our idea'])
  assert.deepEqual(merged.paper.sections[0].refs, ['r1'])
  assert.equal(merged.paper.plan, 'claim')
  assert.equal(merged.paper.venue, 'NeurIPS')
  assert.equal(merged.paper.sections[0].status, 'polished')
})

test('rnote.py paper --setup unpacks the uploaded template inside the paper folder only, never over a file', async () => {
  const root = await project()
  // a zip with one top folder, a climbing entry, an absolute one, a link and macOS litter
  const zip = join(root, 't.zip')
  execFileSync('python3', ['-I', '-c', `
import sys, zipfile
z = zipfile.ZipFile(sys.argv[1], "w")
z.writestr("tpl/main.tex", "\\\\documentclass{article}\\n\\\\begin{document}x\\\\end{document}\\n")
z.writestr("tpl/style.sty", "% style\\n")
z.writestr("tpl/../evil.tex", "bad")
z.writestr("/abs.tex", "bad")
z.writestr("__MACOSX/tpl/._main.tex", "junk")
link = zipfile.ZipInfo("tpl/link.tex")
link.external_attr = (0o120777 << 16)
link.create_system = 3
z.writestr(link, "/etc/passwd")
z.close()
`, zip])
  const data = (await fs.readFile(zip)).toString('base64')
  const hub = emptyHub('t0')
  hub.paper.template = { name: 't.zip', main: 'main.tex', files: ['main.tex', 'style.sty'], size: 1, at: '' }
  hub.paper.upload = { name: 't.zip', kind: 'zip', data, at: '' }
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))
  await fs.mkdir(join(root, 'paper'))
  await fs.writeFile(join(root, 'paper/style.sty'), 'mine')
  const r = await rnote(root, ['paper', '--setup'], { CLAUDECODE: '1' })
  assert.equal(r.code, 0, r.out)
  assert.match(await fs.readFile(join(root, 'paper/main.tex'), 'utf8'), /documentclass/)
  assert.equal(await fs.readFile(join(root, 'paper/style.sty'), 'utf8'), 'mine', 'a file already there is kept')
  for (const p of ['evil.tex', 'paper/evil.tex', 'abs.tex', 'paper/abs.tex', 'paper/link.tex', 'paper/__MACOSX', 'paper/tpl']) assert.ok(!(await exists(join(root, p))), p)
  const after = await readHub(root)
  assert.equal(after.paper.upload, null, 'the upload leaves the note once unpacked')
  assert.ok(after.paper.template?.unpacked)
  // run again: nothing to do; --force overwrites only with a new upload
  assert.match((await rnote(root, ['paper', '--setup'])).out, /already unpacked/)
  const shown = await rnote(root, ['paper'])
  assert.match(shown.out, /Template: t\.zip · main main\.tex/)
})

test('rnote.py paper --refs keeps the cited references in step with the LaTeX and its .bib', async () => {
  const root = await project()
  await fs.mkdir(join(root, 'paper/sections'), { recursive: true })
  await fs.writeFile(join(root, 'paper/main.tex'), [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\begin{abstract} Residual nets \\cite{he2016}. \\end{abstract}',
    '\\section{Introduction} Deep nets \\citep{he2016, vaswani2017}. % \\cite{commented}',
    '\\input{sections/method}',
    '\\bibliography{refs}',
    '\\end{document}'
  ].join('\n'))
  await fs.writeFile(join(root, 'paper/sections/method.tex'), '\\section{Method}\nWe follow \\citet[p.~3]{he2016}.\n')
  await fs.writeFile(join(root, 'paper/refs.bib'), '@inproceedings{he2016,\n  title={Deep Residual Learning for Image Recognition},\n  author={He, Kaiming and Zhang, Xiangyu},\n  booktitle={CVPR},\n  year={2016},\n  eprint={1512.03385}\n}\n')
  const agent = { CLAUDECODE: '1' }
  let r = await rnote(root, ['paper', '--refs'], agent)
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /Read 2 cited keys/)
  assert.match(r.out, /missing from the \.bib files: vaswani2017/)
  let hub = await readHub(root)
  const he = hub.design.references.find((x) => x.key === 'he2016')!
  assert.equal(he.title, 'Deep Residual Learning for Image Recognition')
  assert.equal(he.authors, 'He, Kaiming and Zhang, Xiangyu')
  assert.equal(he.venue, 'CVPR')
  assert.equal(he.year, '2016')
  assert.equal(he.arxiv, '1512.03385')
  assert.deepEqual(he.uses.map((u) => [u.kind, u.where]).sort(), [['paper', 'Abstract'], ['paper', 'Introduction'], ['paper', 'Method']])
  assert.ok(!hub.design.references.some((x) => x.key === 'commented'), 'a commented-out cite is not a cite')
  // the purpose is the agent's; verifying needs no use
  r = await rnote(root, ['ref', 'use', 'he2016', '--paper', '--where', 'Introduction', '--what', 'introduced residual connections'], agent)
  assert.equal(r.code, 0, r.out)
  r = await rnote(root, ['ref', 'use', 'he2016', '--verified'], agent)
  assert.equal(r.code, 0, r.out)
  // the method no longer cites it, and vaswani2017 is gone from the paper
  await fs.writeFile(join(root, 'paper/sections/method.tex'), '\\section{Method}\nOurs.\n')
  await fs.writeFile(join(root, 'paper/main.tex'), (await fs.readFile(join(root, 'paper/main.tex'), 'utf8')).replace('he2016, vaswani2017', 'he2016'))
  r = await rnote(root, ['paper', '--refs'], agent)
  assert.match(r.out, /removed: vaswani2017/)
  hub = await readHub(root)
  const he2 = hub.design.references.find((x) => x.key === 'he2016')!
  assert.ok(he2.verified)
  assert.deepEqual(he2.uses.map((u) => [u.where, u.what]).sort(), [['Abstract', ''], ['Introduction', 'introduced residual connections']])
  assert.equal(he2.uses.find((u) => u.where === 'Introduction')?.by, 'claude')
  assert.ok(!hub.design.references.some((x) => x.key === 'vaswani2017'))
})

test('rnote.py ref records consulted literature once, with where and what for', async () => {
  const root = await project()
  const agent = { CLAUDECODE: '1' }
  let r = await rnote(root, ['ref', 'add', '--title', 'Attention Is All You Need', '--url', 'https://arxiv.org/abs/1706.03762v5', '--research', '--where', 'design', '--what', 'why the encoder uses attention'], agent)
  assert.equal(r.code, 0, r.out)
  // the same paper by its arXiv id: one reference, a second use
  r = await rnote(root, ['ref', 'add', '--title', 'attention is all you need', '--arxiv', '1706.03762', '--where', 'v004', '--what', 'heads ablation'], agent)
  assert.equal(r.code, 0, r.out)
  // found by its link this time: the use at the same place gets the new purpose
  r = await rnote(root, ['ref', 'add', '--url', 'https://arxiv.org/abs/1706.03762', '--where', 'v004', '--what', 'number of heads'], agent)
  assert.equal(r.code, 0, r.out)
  const hub = await readHub(root)
  assert.equal(hub.design.references.length, 1)
  const [a] = hub.design.references
  assert.equal(a.title, 'Attention Is All You Need', 'a later spelling does not rename it')
  assert.equal(a.arxiv, '1706.03762')
  assert.equal(a.author, 'claude')
  assert.deepEqual(a.uses.map((u) => [u.kind, u.where, u.what, u.by ?? '']), [['research', 'design', 'why the encoder uses attention', 'claude'], ['research', 'v004', 'number of heads', 'claude']])
  r = await rnote(root, ['ref', '--research'])
  assert.match(r.out, /Attention Is All You Need[\s\S]*\[research\] v004: number of heads/)
  assert.notEqual((await rnote(root, ['ref', 'use', 'nope', '--where', 'x', '--what', 'y'])).code, 0)
  assert.notEqual((await rnote(root, ['ref', 'add', '--where', 'x'])).code, 0, 'a new reference needs a title or link')
  assert.notEqual((await rnote(root, ['ref', 'add', '--title', 'X', '--key', 'bad key'])).code, 0)
})

test('rnote.py paper --section fills the outline: bullets kept and added, references by id or key, the order', async () => {
  const hub = emptyHub('t0')
  hub.design.references = [
    { id: 'r-he', title: 'Deep Residual Learning', url: '', note: '', author: 'me', key: 'he2016', uses: [] },
    { id: 'r-mix', title: 'mixup', url: 'https://arxiv.org/abs/1710.09412', note: '', author: 'me', uses: [] }
  ]
  hub.paper.sections = [
    { id: 'abstract', title: 'Abstract', status: 'todo', note: '', points: ['why vision matters', ''], refs: [] },
    { id: 'intro', title: 'Introduction', status: 'todo', note: '', points: [], refs: [] }
  ]
  const root = await project(hub)
  const agent = { CLAUDECODE: '1' }
  // the person's line stays first; repeated and empty lines are dropped, "- " and "2." too
  let r = await rnote(root, ['paper', '--section', JSON.stringify({ id: 'abstract', add_points: ['- CNNs advanced quickly', 'why vision matters', '2. best on MNIST 5k'], refs: ['he2016', 'r-mix', 'r-he'] })], agent)
  assert.equal(r.code, 0, r.out)
  r = await rnote(root, ['paper', '--section', JSON.stringify({ id: 'method', title: 'Method', status: 'outline', points: 'data flow\n\n- loss' }), '--order', 'method,abstract'], agent)
  assert.equal(r.code, 0, r.out)
  let got = await readHub(root)
  assert.deepEqual(got.paper.sections.map((s) => s.id), ['method', 'abstract', 'intro'])
  const abs = got.paper.sections.find((s) => s.id === 'abstract')!
  assert.deepEqual(abs.points, ['why vision matters', 'CNNs advanced quickly', 'best on MNIST 5k'])
  assert.deepEqual(abs.refs, ['r-he', 'r-mix'])
  assert.equal(abs.by, 'claude')
  assert.deepEqual(got.paper.sections[0].points, ['data flow', 'loss'])
  // a reference the note doesn't have is refused, and nothing changes
  r = await rnote(root, ['paper', '--section', JSON.stringify({ id: 'intro', refs: ['nobody2020'] })], agent)
  assert.notEqual(r.code, 0)
  assert.match(r.out, /No reference 'nobody2020'.*ref add/s)
  // the outline as the agent reads it
  r = await rnote(root, ['paper'], agent)
  assert.match(r.out, /Writing skill: built-in/)
  assert.match(r.out, /1\. Method[\s\S]*2\. Abstract  \(id abstract[\s\S]*- CNNs advanced quickly[\s\S]*\[cite\] r-he \(he2016\): Deep Residual Learning/)
  // the paper's references as the agent lists them: the planned ones, not cited yet
  r = await rnote(root, ['ref', '--paper'], agent)
  assert.match(r.out, /r-mix  mixup[\s\S]*\[outline\] to cite in: Abstract \(not cited in the paper yet\)/)
  r = await rnote(root, ['ref', '--research'], agent)
  assert.ok(!/mixup/.test(r.out), r.out)
  // a section planned to cite a reference keeps it when no LaTeX cites it yet
  await fs.mkdir(join(root, 'paper'), { recursive: true })
  await fs.writeFile(join(root, 'paper/main.tex'), '\\documentclass{article}\n\\begin{document}\n\\section{Intro} x\n\\end{document}\n')
  r = await rnote(root, ['paper', '--refs'], agent)
  assert.equal(r.code, 0, r.out)
  got = await readHub(root)
  assert.ok(got.design.references.some((x) => x.id === 'r-he'))
})

test('rnote.py paper --skill prints the uploaded writing skill and its files', async () => {
  const root = await project()
  let r = await rnote(root, ['paper', '--skill'])
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /No paper-writing skill was uploaded; follow the built-in \.rnote\/PAPER_GUIDE\.md/)
  const hub = emptyHub('t0')
  hub.skills = { paper: { name: 'ml-paper', title: 'ML paper writing', description: 'venue papers', source: 'custom', body: 'Write the abstract last.', sections: [], files: [{ path: 'references/checklist.md', text: '- page limit' }], addedAt: '' } }
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))
  r = await rnote(root, ['paper', '--skill'])
  assert.match(r.out, /# ML paper writing\nvenue papers\n\nWrite the abstract last\.[\s\S]*references\/checklist\.md/)
  r = await rnote(root, ['paper', '--skill-file', 'references/checklist.md'])
  assert.equal(r.out.trim(), '- page limit')
  r = await rnote(root, ['paper', '--skill-file', 'nope.md'])
  assert.notEqual(r.code, 0)
  r = await rnote(root, ['paper'])
  assert.match(r.out, /Writing skill: "ML paper writing", uploaded by the researcher/)
})
