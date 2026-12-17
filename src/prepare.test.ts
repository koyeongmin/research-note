// Getting a project ready for its first experiment in one go: the recording tools, the agent rules
// and git, here and through the server helper; and the first training after it keeping its code.
import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { makeProject } from './fixtures'
import { helperPass, resetHelperState } from './helper'
import { emptyHub, encodeHub, HELPER_PROTOCOL, normalizeHub, type AgentRequest } from './hub'
import * as store from './store'
import { PLUGIN_VERSION } from './version'

const run = (cmd: string, args: string[], cwd: string) =>
  new Promise<{ code: number; out: string }>((resolve) => {
    execFile(cmd, args, { cwd, timeout: 60000, env: { ...process.env, CLAUDECODE: '', CODEX_SANDBOX: '' } }, (err, stdout, stderr) => resolve({ code: err ? 1 : 0, out: `${stdout}${stderr}` }))
  })
const exists = (file: string) => fs.access(file).then(() => true, () => false)

/** A folder with only a note in it, as a new project on a server starts. */
async function newProject(): Promise<string> {
  const root = await makeProject({ setup: false })
  const hub = emptyHub('t0')
  hub.design.question = 'kept?'
  await fs.mkdir(join(root, '.rnote'), { recursive: true })
  await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))
  return root
}

test('getting ready installs the tools, the rules and git, commits nothing, and can run again', async () => {
  const root = await newProject()
  assert.equal(await store.hasGit(root), false)
  await store.prepareProject(root, root, 'ko')
  for (const f of ['.rnote/rnote.py', '.rnote/AGENT_GUIDE.md', 'CLAUDE.md', 'AGENTS.md', '.git', '.gitignore']) assert.ok(await exists(join(root, f)), f)
  assert.equal((await run('git', ['rev-parse', '--verify', '-q', 'HEAD'], root)).code, 1, 'no commit')
  const hub = (await store.readHub(root))!
  assert.equal(hub.design.question, 'kept?')
  assert.ok(hub.records, 'the note now has its (empty) records')
  // data stays out of git, code in a data folder stays in
  await fs.mkdir(join(root, 'data/kitti'), { recursive: true })
  await fs.writeFile(join(root, 'data/kitti/0001.txt'), '1')
  await fs.writeFile(join(root, 'data/kitti/loader.py'), '')
  const files = (await run('git', ['ls-files', '--others', '--exclude-standard'], root)).out
  assert.ok(files.includes('data/kitti/loader.py') && !files.includes('0001.txt'), files)
  // again: what the person changed stays
  await fs.writeFile(join(root, '.gitignore'), 'mine\n')
  await store.prepareProject(root, root, 'ko')
  assert.equal(await fs.readFile(join(root, '.gitignore'), 'utf8'), 'mine\n')
})

test('a project inside a git repository gets no second one, even one git itself refuses', async () => {
  const top = await newProject()
  await fs.mkdir(join(top, '.git')) // not a working repository: git fails here
  const root = join(top, 'sub')
  await fs.mkdir(root)
  assert.equal(await store.ensureGit(root), false)
  assert.equal(await exists(join(root, '.git')), false)
})

test('the PC asks the server helper to get the project ready; a stale request does nothing', async () => {
  const NOW = Date.now()
  const request = (extra: Partial<AgentRequest>): AgentRequest => ({ id: 'q-set', agent: 'setup', prompt: 'ko', status: 'pending', createdAt: new Date(NOW - 5000).toISOString(), nonce: 'n1', handledAt: '', error: '', kind: 'setup', ...extra })
  for (const [extra, status] of [[{}, 'sent'], [{ nonce: 'old' }, 'expired'], [{ prompt: 'ko; ls' }, 'expired']] as [Partial<AgentRequest>, string][]) {
    resetHelperState()
    const root = await newProject()
    const hub = (await store.readHub(root))!
    hub.helper = { protocol: HELPER_PROTOCOL, version: PLUGIN_VERSION, nonce: 'n1', seenAt: '', noGit: true }
    hub.requests = [request(extra)]
    assert.equal(normalizeHub(encodeHub(hub)).requests[0].kind, 'setup')
    await fs.writeFile(join(root, '.rnote/project.rnote'), encodeHub(hub))
    const r = await helperPass(root, async () => assert.fail('no agent'), PLUGIN_VERSION, () => NOW, [], undefined, null, null, { dir: '', notes: [], prepare: (lang) => store.prepareProject(root, root, lang) })
    assert.equal(r.launched, 0)
    const after = (await store.readHub(root))!
    const ok = status === 'sent'
    assert.equal(after.requests[0].status, status)
    assert.equal(await exists(join(root, '.rnote/rnote.py')), ok)
    assert.equal(await exists(join(root, '.git')), ok)
    assert.equal(!!after.helper?.noGit, !ok, 'the stamp says whether git is there')
    assert.equal(!!after.records, ok, 'the records reach the note in the same pass')
    assert.equal(after.design.question, 'kept?')
  }
})

test('with no versions an agent is told to go on without a draft, and the first run keeps its code', async () => {
  const root = await newProject()
  await store.prepareProject(root, root, 'en')
  const py = (args: string[]) => run('python3', ['.rnote/rnote.py', ...args], root)
  const shown = await py(['draft', '--show'])
  assert.match(shown.out, /without a draft|초안 없이/)
  assert.match(await fs.readFile(join(root, 'CLAUDE.md'), 'utf8'), /With no versions at all, get the code ready without a draft/)
  await fs.writeFile(join(root, 'train.py'), 'print("ok")\n')
  const id = await store.startJob(root, 'python3 train.py', { title: 'first' } as never)
  assert.equal((await py(['wait', id, '--minutes', '1'])).code, 0)
  const v = (await store.readVersions(root))[0]
  assert.equal(v.id, 'v001')
  const commit = (v as { snapshot?: { commit?: string } }).snapshot?.commit ?? ''
  assert.ok(commit, 'the code is kept in a repository without commits')
  assert.equal((await run('git', ['show', `${commit}:train.py`], root)).out, 'print("ok")\n')
})

test('rnote.py install starts git too, unless told not to', async () => {
  const helper = join(await newProject(), 'x') // a path of its own to run from
  await fs.mkdir(helper)
  await store.setup(helper, { agentFiles: false })
  for (const [args, git] of [[[], true], [['--no-git'], false]] as [string[], boolean][]) {
    const root = await newProject()
    const r = await run('python3', [join(helper, '.rnote/rnote.py'), 'install', root, ...args], helper)
    assert.equal(r.code, 0, r.out)
    assert.equal(await exists(join(root, '.git')), git)
  }
})
