// The paper tab and the References tab: the uploaded LaTeX template (read in the tab, unpacked by
// rnote.py without ever writing outside the paper folder), the cited references kept in step with
// the LaTeX, and the references the research consulted, each with where and what for.
import { execFile, execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { emptyHub, encodeHub, mergeHub, normalizeHub, pageNumber, paperPdfPathOk, type PaperLayout, type Reference } from './hub'
import { paperGuideEn, rnotePy, skillAnalysisEn } from './generated/assets'
import { countedPages, countedSpan, findMainTex, isMainTex, laidById, lengthFit, libraryRefs, plannedOnly, plannedSections, refMatches, safeMember, sectionRange, shortAuthors, templateFiles } from './paper'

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
  assert.match(r.out, /Writing skill: "[^"]+" \(built-in\)[^\n]*rnote\.py skill paper/)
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

test('rnote.py skill prints the skill each tab follows: built-in, edited or uploaded', async () => {
  const root = await project()
  // the built-in skill files are written when the note opens; before that, a clear refusal
  let r = await rnote(root, ['skill', 'analysis'])
  assert.notEqual(r.code, 0)
  assert.match(r.out, /built-in skill file \.rnote\/skills\/analysis\.md is missing/)
  await fs.mkdir(join(root, '.rnote/skills'), { recursive: true })
  await fs.writeFile(join(root, '.rnote/skills/analysis.md'), skillAnalysisEn)
  await fs.writeFile(join(root, '.rnote/PAPER_GUIDE.md'), paperGuideEn)
  r = await rnote(root, ['skill', 'analysis'])
  assert.equal(r.code, 0, r.out)
  assert.ok(!r.out.startsWith('---'), r.out)
  assert.match(r.out, /^# Analysing results/)
  r = await rnote(root, ['skill', 'paper'])
  assert.match(r.out, /^# Paper writing guide \(Research Note\)/)
  r = await rnote(root, ['paper', '--skill'])
  assert.match(r.out, /^# Paper writing guide \(Research Note\)/)
  r = await rnote(root, ['skill'])
  assert.match(r.out, /analysis\s+Analysis: Analysing results \(built-in\)/)
  assert.match(r.out, /paper\s+Paper: Paper writing guide \(Research Note\) \(built-in\)/)
  // an uploaded paper skill, with a file; the guide's template, number and citation rules still hold
  const hub = emptyHub('t0')
  hub.skills = {
    paper: { name: 'ml-paper', title: 'ML paper writing', description: 'venue papers', source: 'custom', body: 'Write the abstract last.', sections: [], files: [{ path: 'references/checklist.md', text: '- page limit' }, { path: 'tasks/paper-plan.md', text: 'x' }], addedAt: '2026-01-02T00:00:00Z' },
    analysis: { name: 'analysis', title: 'Analysing results', description: '', source: 'custom', body: 'Always report three seeds.', sections: [], files: [], addedAt: '', edited: '2026-01-03T00:00:00Z' }
  }
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))
  r = await rnote(root, ['skill', 'paper'])
  assert.match(r.out, /^# ML paper writing \(uploaded by the researcher\)\nvenue papers\n\nWrite the abstract last\.[\s\S]*references\/checklist\.md[\s\S]*sections 2 \(template\), 5 \(numbers\) and 6 \(citations\)/)
  assert.ok(!/tasks\/paper-plan/.test(r.out), r.out)
  r = await rnote(root, ['skill', 'paper', '--file', 'references/checklist.md'])
  assert.equal(r.out.trim(), '- page limit')
  r = await rnote(root, ['paper', '--skill-file', 'references/checklist.md'])
  assert.equal(r.out.trim(), '- page limit')
  r = await rnote(root, ['skill', 'paper', '--file', 'nope.md'])
  assert.notEqual(r.code, 0)
  // an edited one says so, and has no guide note
  r = await rnote(root, ['skill', 'analysis'])
  assert.match(r.out, /^# Analysing results \(edited by the researcher\)\n\nAlways report three seeds\./)
  r = await rnote(root, ['skill'])
  assert.match(r.out, /analysis\s+Analysis: Analysing results \(edited by the researcher, 2026-01-03T00:00:00Z\)/)
  assert.match(r.out, /paper\s+Paper: ML paper writing \(uploaded by the researcher, 2026-01-02T00:00:00Z\)/)
  assert.match(r.out, /experiment\s+Experiments: experiment \(built-in\)/)
  r = await rnote(root, ['paper'])
  assert.match(r.out, /Writing skill: "ML paper writing" \(uploaded by the researcher\)/)
  r = await rnote(root, ['skill', 'nope'])
  assert.notEqual(r.code, 0)
})

// ------------------------------------------------------------------ citations and the PDF

/** A paper folder from an unpacked template: main.tex reading refs.bib. */
async function paperProject(tex: string, bib = ''): Promise<string> {
  const hub = emptyHub('t0')
  hub.paper.template = { name: 't.zip', main: 'main.tex', files: ['main.tex'], size: 1, at: '', unpacked: '2026-01-01T00:00:00Z' }
  const root = await project(hub)
  await fs.mkdir(join(root, 'paper'))
  await fs.writeFile(join(root, 'paper/main.tex'), `\\documentclass{article}\n\\begin{document}\n${tex}\n\\bibliography{refs}\n\\end{document}\n`)
  if (bib) await fs.writeFile(join(root, 'paper/refs.bib'), bib)
  return root
}

/** Answers for rnote.py's lookups, by URL prefix (no network in tests). */
async function fixtures(root: string, table: Record<string, unknown>): Promise<Record<string, string>> {
  const file = join(root, 'fixtures.json')
  await fs.writeFile(file, JSON.stringify(table))
  return { RNOTE_HTTP_FIXTURES: file }
}

const oaWork = (o: Record<string, unknown>) => ({ publication_year: 2015, type: 'preprint', doi: null, biblio: {}, authorships: [], locations: [], ...o })
const oaLoc = (name: string | null, type: string | null, url: string) => ({ source: name ? { display_name: name, type } : null, landing_page_url: url })

test('rnote.py cite finds the published version (not the arXiv preprint) and --add writes it into the .bib and the References tab', async () => {
  const root = await paperProject('We use BN.')
  const env = await fixtures(root, {
    'https://api.openalex.org/works?search=Batch+Normalization': {
      results: [
        oaWork({ display_name: 'Batch Normalization: Accelerating Deep Network Training by Reducing Internal Covariate Shift', doi: 'https://doi.org/10.48550/arxiv.1502.03167', locations: [oaLoc('arXiv (Cornell University)', 'repository', 'http://arxiv.org/abs/1502.03167')], authorships: [{ author: { display_name: 'Sergey Ioffe' } }] }),
        oaWork({
          display_name: 'Batch Normalization: Accelerating Deep Network Training by Reducing Internal Covariate Shift',
          type: 'conference-paper',
          biblio: { first_page: '448', last_page: '456' },
          authorships: [{ author: { display_name: 'Sergey Ioffe' } }, { author: { display_name: 'Christian Szegedy' } }],
          locations: [oaLoc('International Conference on Machine Learning', 'conference', 'https://proceedings.mlr.press/v37/ioffe15.html'), oaLoc('arXiv', 'repository', 'http://arxiv.org/abs/1502.03167')]
        })
      ]
    }
  })
  let r = await rnote(root, ['cite', 'Batch Normalization: Accelerating Deep Network Training by Reducing Internal Covariate Shift'], env)
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /\[published\] .* ICML 2015/)
  assert.match(r.out, /@inproceedings\{ioffe2015batch,/)
  assert.match(r.out, /booktitle = \{International Conference on Machine Learning\}/)
  assert.match(r.out, /series {4}= \{Proceedings of Machine Learning Research\}/)
  assert.match(r.out, /volume {4}= \{37\}/)
  assert.match(r.out, /pages {5}= \{448--456\}/)
  assert.ok(!/arXiv preprint/.test(r.out.split('Other candidates')[0]), r.out)
  r = await rnote(root, ['cite', 'Batch Normalization: Accelerating Deep Network Training by Reducing Internal Covariate Shift', '--add'], env)
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /Cite it as \\cite\{ioffe2015batch\}/)
  const bib = await fs.readFile(join(root, 'paper/refs.bib'), 'utf8')
  assert.match(bib, /^@inproceedings\{ioffe2015batch,[\s\S]*author {4}= \{Sergey Ioffe and Christian Szegedy\}/)
  const ref = (await readHub(root)).design.references[0]
  assert.equal(ref.key, 'ioffe2015batch')
  assert.equal(ref.venue, 'ICML 2015')
  assert.equal(ref.verified, true)
  // adding it again replaces the entry, it doesn't add a second
  await rnote(root, ['cite', 'Batch Normalization: Accelerating Deep Network Training by Reducing Internal Covariate Shift', '--add'], env)
  assert.equal((await fs.readFile(join(root, 'paper/refs.bib'), 'utf8')).match(/@inproceedings/g)?.length, 1)
  // words that match no title exactly: listed, never added
  r = await rnote(root, ['cite', 'Batch Normalization', '--add'], env)
  assert.notEqual(r.code, 0)
  assert.match(r.out, /Not added: no entry matches the title exactly/)
})

test('rnote.py cite takes the venue from OpenReview, else from the authors\' arXiv comment; never a rejected submission', async () => {
  const root = await paperProject('x')
  const atom = (id: string, title: string, comment: string) =>
    `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom"><entry><id>http://arxiv.org/abs/${id}v9</id><published>2014-12-22T00:00:00Z</published><title>${title}</title><author><name>Diederik P. Kingma</name></author><author><name>Jimmy Ba</name></author><arxiv:comment>${comment}</arxiv:comment></entry></feed>`
  const env = await fixtures(root, {
    'https://export.arxiv.org/api/query?id_list=1412.6980': atom('1412.6980', 'Adam: A Method for Stochastic Optimization', 'Published as a conference paper at the 3rd International Conference for Learning Representations, San Diego, 2015'),
    'https://export.arxiv.org/api/query?id_list=2401.00001': atom('2401.00001', 'Some Rejected Idea', 'Code at github'),
    'https://api2.openreview.net/notes/search?term=Some+Rejected': { notes: [{ id: 'n1', forum: 'n1', content: { title: { value: 'Some Rejected Idea' }, venue: { value: 'Submitted to ICLR 2025' }, venueid: { value: 'ICLR.cc/2025/Conference/Rejected_Submission' } } }] },
    'https://api.openreview.net/notes/search?term=Some+Rejected': { notes: [{ id: 'n1', forum: 'n1', content: { title: 'Some Rejected Idea', _bibtex: '@misc{x2025some, title={Some Rejected Idea}, year={2025}}' } }] }
  })
  let r = await rnote(root, ['cite', 'arXiv:1412.6980'], env)
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /@inproceedings\{kingma2015adam,/)
  assert.match(r.out, /booktitle = \{International Conference on Learning Representations\}/)
  assert.match(r.out, /year {6}= \{2015\}/)
  assert.match(r.out, /the venue is what the authors wrote on arXiv/i)
  r = await rnote(root, ['cite', '2401.00001'], env)
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /\[preprint\]/)
  assert.match(r.out, /journal = \{arXiv preprint arXiv:2401\.00001\}/)
})

test('rnote.py cite --check / --fix and paper --check: published papers cited as arXiv, [CITATION NEEDED] left, the PDF', async () => {
  const bib = `@article{loshchilov2019adamw,
  title   = {Decoupled Weight Decay Regularization},
  author  = {Loshchilov, Ilya and Hutter, Frank},
  journal = {arXiv preprint arXiv:1711.05101},
  year    = {2017}
}

@article{xiao2017fashion,
  title   = {Fashion-MNIST: a Novel Image Dataset},
  author  = {Xiao, Han},
  journal = {arXiv preprint arXiv:1708.07747},
  year    = {2017}
}
`
  const root = await paperProject('AdamW~\\cite{loshchilov2019adamw} on \\cite{xiao2017fashion}.\nDropout helps \\textbf{[CITATION NEEDED: dropout]}.\n% [CITATION NEEDED: a comment is not a marker]', bib)
  await fs.writeFile(join(root, 'paper/main.pdf'), '%PDF-1.5\n')
  await fs.writeFile(join(root, 'paper/main.log'), 'Output written on main.pdf (3 pages, 1234 bytes).\n')
  // offline: what is there, without looking anything up
  let r = await rnote(root, ['paper', '--check'])
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /paper\/main\.tex:4 {2}dropout/)
  assert.match(r.out, /Cited as arXiv preprints, 2/)
  assert.match(r.out, /PDF: paper\/main\.pdf \(3 pages/)
  let p = (await readHub(root)).paper
  assert.deepEqual(p.checks?.needed, [{ file: 'paper/main.tex', line: 4, what: 'dropout' }])
  assert.equal(p.checks?.looked, false)
  assert.equal(p.pdf?.path, 'paper/main.pdf')
  assert.equal(p.pdf?.pages, 3)
  const env = await fixtures(root, {
    'https://api.openalex.org/works?search=Decoupled': { results: [oaWork({ display_name: 'Decoupled Weight Decay Regularization', locations: [oaLoc('arXiv', 'repository', 'http://arxiv.org/abs/1711.05101')] })] },
    'https://api2.openreview.net/notes/search?term=Decoupled': {
      notes: [{ id: 'dblp1', forum: 'dblp1', content: { title: { value: 'Decoupled Weight Decay Regularization' }, venue: { value: 'ICLR (Poster) 2019' }, venueid: { value: 'dblp.org/conf/ICLR/2019' }, authors: { value: ['Ilya Loshchilov', 'Frank Hutter'] }, _bibtex: { value: '@inproceedings{DBLP:conf/iclr/LoshchilovH19, title={Decoupled Weight Decay Regularization}, year={2019}, url={https://openreview.net/forum?id=Bkg6RiCqY7}}' } } }]
    },
    'https://api.openalex.org/works?search=Fashion': { results: [oaWork({ display_name: 'Fashion-MNIST: a Novel Image Dataset', locations: [oaLoc('arXiv', 'repository', 'http://arxiv.org/abs/1708.07747')] })] },
    'https://api2.openreview.net/notes/search?term=Fashion': { notes: [] },
    'https://api.openreview.net/notes/search?term=Fashion': { notes: [] },
    'https://export.arxiv.org/api/query?id_list=1708.07747': '<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>http://arxiv.org/abs/1708.07747v2</id><title>Fashion-MNIST: a Novel Image Dataset</title><published>2017-08-25T00:00:00Z</published></entry></feed>'
  })
  r = await rnote(root, ['cite', '--check'], env)
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /loshchilov2019adamw: Decoupled Weight Decay Regularization {2}— published: ICLR 2019/)
  assert.match(r.out, /xiao2017fashion: .* no published version found/)
  p = (await readHub(root)).paper
  assert.equal(p.checks?.looked, true)
  assert.deepEqual(p.checks?.preprints.map((x) => [x.key, x.published ?? '']), [['loshchilov2019adamw', 'ICLR 2019'], ['xiao2017fashion', '']])
  // an offline check afterwards keeps what the lookup found
  await rnote(root, ['paper', '--refs'])
  assert.equal((await readHub(root)).paper.checks?.preprints[0].published, 'ICLR 2019')
  r = await rnote(root, ['cite', '--fix'], env)
  assert.match(r.out, /Replaced with the published version: loshchilov2019adamw → ICLR 2019/)
  const after = await fs.readFile(join(root, 'paper/refs.bib'), 'utf8')
  assert.match(after, /@inproceedings\{loshchilov2019adamw,\n {2}title {5}= \{Decoupled Weight Decay Regularization\},\n {2}author {4}= \{Loshchilov, Ilya and Hutter, Frank\},\n {2}booktitle = \{International Conference on Learning Representations\},\n {2}year {6}= \{2019\},\n {2}url {7}= \{https:\/\/openreview\.net\/forum\?id=Bkg6RiCqY7\},\n\}/)
  assert.match(after, /@article\{xiao2017fashion,[\s\S]*arXiv preprint arXiv:1708\.07747/, 'an unpublished preprint stays')
  p = (await readHub(root)).paper
  assert.deepEqual(p.checks?.preprints.map((x) => x.key), ['xiao2017fashion'])
})

test('the paper\'s PDF and checks in the note: kept, bounded, never a path outside the project', () => {
  const hub = emptyHub('t0')
  hub.paper.pdf = { path: 'paper/main.pdf', at: '2026-01-01T00:00:00Z', pages: 3, size: 10, ok: false, error: 'Undefined control sequence' }
  hub.paper.checks = { at: 'x', needed: [{ file: 'paper/a.tex', line: 2, what: 'dropout' }], missing: ['k1'], preprints: [{ key: 'a', title: 'A', published: 'ICML 2015' }], looked: true }
  const back = normalizeHub(encodeHub(hub)).paper
  assert.deepEqual(back.pdf, hub.paper.pdf)
  assert.deepEqual(back.checks, hub.paper.checks)
  for (const bad of ['../x.pdf', '/etc/x.pdf', '.rnote/x.pdf', 'paper/../../x.pdf', 'paper/x.tex', 'a//b.pdf']) {
    assert.equal(paperPdfPathOk(bad), false, bad)
    const raw = JSON.parse(encodeHub(hub))
    raw.paper.pdf.path = bad
    raw.paper.pdf.ok = true
    assert.equal(normalizeHub(JSON.stringify(raw)).paper.pdf, null, bad)
  }
  assert.equal(paperPdfPathOk('paper/main.pdf'), true)
  // an empty paper writes neither
  assert.ok(!/"pdf"|"checks"/.test(encodeHub(emptyHub('t0'))))
})

// ------------------------------------------------------------------ length

test('page limits and section targets: kept in the note, merged field by field, measured lengths read back', () => {
  assert.equal(pageNumber('8'), 8)
  assert.equal(pageNumber(1.3), 1.25)
  assert.equal(pageNumber('x'), 0)
  assert.equal(pageNumber(-1), 0)
  assert.equal(pageNumber(500), 0)
  assert.deepEqual(sectionRange(1), [0.5, 1.5])
  assert.deepEqual(sectionRange(4), [3, 5])
  assert.deepEqual(sectionRange(0.5), [0, 1])
  assert.equal(lengthFit(1, 1.4), 'ok')
  assert.equal(lengthFit(1, 1.6), 'long')
  assert.equal(lengthFit(3, 2.2), 'short')
  const layout: PaperLayout = {
    how: 'text', total: 12, end: 11.6,
    refs: { page: 9, pos: 8.4, first: false },
    appendix: { page: 10, pos: 9, first: true },
    sections: [{ id: 'intro', num: '1', title: 'Introduction', page: 1, pages: 1.2 }, { id: '', num: 'A', title: 'Proofs', page: 10, pages: 2.6, appendix: true }]
  }
  // references start mid-page 9: page 9 counts; an appendix opening page 10 leaves it out
  assert.equal(countedPages(layout, { countRefs: false, countAppendix: false }), 9)
  assert.equal(countedPages(layout, { countRefs: true, countAppendix: false }), 9)
  assert.equal(countedPages(layout, { countRefs: true, countAppendix: true }), 12)
  assert.equal(countedSpan(layout, { countRefs: false, countAppendix: false }), 8.4)
  assert.equal(laidById(layout).get('intro'), 1.2)
  assert.equal(laidById(layout).size, 1)

  const hub = emptyHub('t0')
  hub.paper.pageLimit = 9
  hub.paper.countAppendix = true
  hub.paper.sections = [{ id: 'intro', title: 'Introduction', status: 'todo', note: '', points: [], refs: [], pages: 1.5 }]
  hub.paper.pdf = { path: 'paper/main.pdf', at: 't', pages: 12, size: 1, layout }
  const back = normalizeHub(encodeHub(hub))
  assert.equal(back.paper.pageLimit, 9)
  assert.equal(back.paper.countRefs, false)
  assert.equal(back.paper.countAppendix, true)
  assert.equal(back.paper.sections[0].pages, 1.5)
  assert.deepEqual(back.paper.pdf?.layout, layout)
  // junk is dropped, not kept
  const raw = JSON.parse(encodeHub(hub))
  raw.paper.pageLimit = 'many'
  raw.paper.sections[0].pages = -2
  raw.paper.pdf.layout = { total: 'x' }
  const bad = normalizeHub(JSON.stringify(raw))
  assert.equal(bad.paper.pageLimit, 0)
  assert.equal(bad.paper.sections[0].pages, undefined)
  assert.equal(bad.paper.pdf?.layout, undefined)
  // the person sets the limit while an agent sets a section target: both stay
  const mine = structuredClone(back)
  mine.paper.pageLimit = 8
  const outside = structuredClone(back)
  outside.paper.sections[0].pages = 2
  const merged = mergeHub(back, outside, mine)
  assert.equal(merged.paper.pageLimit, 8)
  assert.equal(merged.paper.sections[0].pages, 2)
})

test('rnote.py measures the compiled paper: pages counted toward the limit, each section against its target', async () => {
  const has = (cmd: string) => { try { execFileSync('which', [cmd], { stdio: 'ignore' }); return true } catch { return false } }
  if (!has('pdflatex') || !has('pdftotext')) return
  const para = 'This sentence fills the page so that the section runs long enough to measure. '.repeat(12)
  const sec = (title: string, n: number) => `\\section{${title}}\n${Array(n).fill(para).join('\n\n')}\n`
  const tex = '\\documentclass{article}\n\\begin{document}\n\\begin{abstract}\nShort abstract.\n\\end{abstract}\n' + sec('Introduction', 5) + sec('Method', 8)
    + '\\begin{thebibliography}{1}\n\\bibitem{a} A. Author. A paper. 2020.\n\\end{thebibliography}\n\\clearpage\n\\appendix\n' + sec('Proofs', 6) + '\\end{document}\n'
  const hub = emptyHub('t0')
  hub.paper.template = { name: 't.zip', main: 'main.tex', files: ['main.tex'], size: 1, at: '', unpacked: '2026-01-01T00:00:00Z' }
  hub.paper.sections = [{ id: 'intro', title: 'Introduction', status: 'draft', note: '', points: [], refs: [] }, { id: 'method', title: 'Method', status: 'draft', note: '', points: [], refs: [] }]
  const root = await project(hub)
  await fs.mkdir(join(root, 'paper'))
  await fs.writeFile(join(root, 'paper/main.tex'), tex)
  // the limit and a section's target, as the researcher gave them
  let r = await rnote(root, ['paper', '--page-limit', '3', '--section', '{"id": "intro", "pages": 1}'])
  assert.equal(r.code, 0, r.out)
  r = await rnote(root, ['paper', '--section', '{"id": "intro", "pages": "lots"}'])
  assert.notEqual(r.code, 0)
  r = await rnote(root, ['paper', '--page-limit', '900'])
  assert.notEqual(r.code, 0)
  r = await rnote(root, ['paper', '--compile'])
  assert.equal(r.code, 0, r.out)
  // 5 + 8 paragraphs run past page 3; the references start mid-page 4; the appendix opens page 5
  assert.match(r.out, /Page limit: 3 pages — must not be exceeded \(not counting the references and appendix\)/)
  assert.match(r.out, /6 pages in all, 4 counting toward the limit \(about 3\.\d pages of text\) — OVER the 3-page limit\. Cut at least 1 page/)
  assert.match(r.out, /1 Introduction: 1\.\d+ p {2}\[target about 1 p, 0\.5–1\.5 p\]\n/)
  assert.match(r.out, /2 Method: 2\.\d+ p\n/)
  assert.match(r.out, /A Proofs: 1\.\d+ p \(appendix\)/)
  let got = await readHub(root)
  const layout = got.paper.pdf!.layout!
  assert.equal(layout.total, 6)
  assert.deepEqual([layout.refs?.page, layout.refs?.first, layout.appendix?.page, layout.appendix?.first], [4, false, 5, true])
  assert.equal(countedPages(layout, got.paper), 4)
  assert.equal(laidById(layout).has('method'), true)
  // counting the references and appendix too, the whole paper counts
  r = await rnote(root, ['paper', '--count-refs', 'yes', '--count-appendix', 'yes', '--page-limit', '6'])
  r = await rnote(root, ['paper', '--pages'])
  assert.match(r.out, /6 pages in all, 6 counting toward the limit[^\n]*within the limit/)
  assert.ok(!/CITATION/.test(r.out), r.out)
  got = await readHub(root)
  assert.equal(got.paper.pageLimit, 6)
  // the outline as the agent reads it shows the limit and the target
  r = await rnote(root, ['paper'])
  assert.match(r.out, /Page limit: 6 pages — must not be exceeded \(the references and appendix count too\)/)
  assert.match(r.out, /1\. Introduction {2}\(id intro, draft, [^)\n]*target about 1 p, 0\.5–1\.5 p\)/)
  // a target of 0 clears it
  r = await rnote(root, ['paper', '--section', '{"id": "intro", "pages": 0}'])
  got = await readHub(root)
  assert.equal(got.paper.sections[0].pages, undefined)
})
