// Sidebar panel: the button that opens the focused project's research note, and the note in a few
// lines (title, question, where each tab stands) when it has one. No build step: Orca compiles this TSX.
// Every string comes from src/i18n.ts; the KO/EN toggle at the top right writes the shared choice.
import {
  atom,
  Button,
  Callout,
  Card,
  Checkbox,
  CodeView,
  Collapsible,
  EmptyState,
  env,
  Heading,
  IconButton,
  Input,
  List,
  ListItem,
  on,
  plugin,
  read,
  RelativeTime,
  Row,
  set,
  Skeleton,
  Stack,
  storage,
  Text,
  type IconName,
  type PanelContext
} from 'orca'
import { fmtValue, parseTime, statusLabel } from './format'
import { LANG_KEY, resolveLang, setLang, t, type Lang, type MessageKey } from './i18n'
import type { ProjectState } from './model'
import { noteDirProblem, noteLabel, suggestNoteDir } from './notes'
import { overviewEmpty, type HubOverview } from './overview'
import './protocol'

const state = atom<ProjectState | null>(null)
const error = atom<string | null>(null)
const busy = atom(false)
const addAgentRules = atom('addAgentRules', true, { persist: 'plugin' })
/** null: follow Orca's UI language. Stored in plugin storage, shared with the research note and worker. */
const langChoice = atom<Lang | null>(LANG_KEY, null, { persist: 'storage' })

const REPO = 'https://github.com/koyeongmin/research-note'

function installCommand(lang: Lang): string {
  return `${t('p.remote.setup.cmdComment')}
git clone ${REPO} ~/research-note   # once
python3 ~/research-note/python/rnote.py install . --lang ${lang}`
}

function currentLang(): Lang {
  return resolveLang(read(langChoice), env.locale)
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

async function reload(): Promise<void> {
  try {
    set(state, await plugin.request('project.state'))
    set(error, null)
  } catch (e) {
    set(error, message(e))
  }
}

async function runBusy(work: () => Promise<void>): Promise<void> {
  set(busy, true)
  try {
    await work()
  } catch (e) {
    set(error, message(e))
  } finally {
    set(busy, false)
  }
}

/** Creates or rewrites the project's .rnote/ helper files, and the agent rules when `agentFiles`. */
const updateHelper = (agentFiles: boolean) =>
  runBusy(async () => {
    set(state, await plugin.request('project.setup', { agentFiles }))
    await reload()
  })

const openDashboard = (id?: string | null) =>
  runBusy(async () => {
    const r = await plugin.request('dashboard.open', id === undefined ? {} : { id })
    if (!r.opened) set(error, r.reason ?? t('p.openFailed'))
  })

/** The last failed hub open: the reason, a command to create the file by hand, diagnostics. */
const hubFail = atom<{ reason: string; manual?: string; detail?: string; opened?: boolean } | null>(null)

const openHub = (created = false) =>
  runBusy(async () => {
    const r = await plugin.request('hub.open', { created })
    // opened on a server project this PC can't check: keep the one-time command as a soft hint
    if (r.opened) set(hubFail, r.manual ? { reason: r.reason ?? '', manual: r.manual, opened: true } : null)
    else set(hubFail, { reason: r.reason ?? t('p.openFailed'), ...(r.manual ? { manual: r.manual } : {}), ...(r.detail ? { detail: r.detail } : {}) })
  })

// ------------------------------------------------------------------ several notes
// A project may hold several notes, one per folder. The list shows them when there is more than one;
// the one picked is what the overview, the status bar and "Open" follow.

type NoteForm = { open: boolean; title: string; dir: string; error: string }
const noteForm = atom<NoteForm>({ open: false, title: '', dir: '', error: '' })

const pickNote = (dir: string) =>
  runBusy(async () => {
    const r = await plugin.request('note.open', { dir })
    if (!r.opened) set(error, r.reason ?? t('p.openFailed'))
    await reload()
  })

const createNote = (taken: string[]) =>
  runBusy(async () => {
    const f = read(noteForm)
    const dir = f.dir.trim() || suggestNoteDir(f.title, taken)
    const problem = noteDirProblem(dir, taken)
    if (problem) {
      set(noteForm, { ...f, error: t(`w.note.${problem}` as MessageKey, { dir }) })
      return
    }
    const r = await plugin.request('note.create', { dir, title: f.title.trim() })
    if (!r.ok) {
      set(noteForm, { ...f, error: r.reason ?? t('p.openFailed') })
      return
    }
    set(noteForm, { open: false, title: '', dir: '', error: '' })
    set(noteMade, r.queued ? t('p.notes.queued', { dir }) : null)
    await reload()
  })

/** Said once after a server project's note was queued for the server helper. */
const noteMade = atom<string | null>(null)

function Notes({ s }: { s: Extract<ProjectState, { kind: 'ok' | 'remote' }> }) {
  const f = read(noteForm)
  const made = read(noteMade)
  const several = s.notes.length > 1 || !!s.dir
  const taken = s.notes.map((n) => n.dir)
  const dir = f.dir.trim() || suggestNoteDir(f.title, taken)
  const problem = f.dir.trim() ? noteDirProblem(dir, taken) : ''
  const list = s.notes.some((n) => n.dir === s.dir) ? s.notes : [...s.notes, { dir: s.dir, title: '', createdAt: '' }]
  return (
    <Stack gap="sm">
      {several ? (
        <List label={t('p.notes.title')}>
          {list.map((n) => (
            <ListItem
              key={n.dir || '.'}
              icon={n.dir ? 'folder' : 'book'}
              title={noteLabel(n, t('p.notes.top'))}
              description={n.dir ? `${n.dir}/` : t('p.notes.topDesc')}
              current={n.dir === s.dir}
              disabled={read(busy)}
              onPress={() => (n.dir === s.dir ? openHub() : pickNote(n.dir))}
            />
          ))}
        </List>
      ) : null}
      {made ? (
        <Callout tone="neutral" icon="info">
          <Text size="sm">{made}</Text>
        </Callout>
      ) : null}
      {f.open ? (
        <Card title={t('p.notes.new')} description={t('p.notes.newDesc')}>
          <Stack gap="sm">
            <Input label={t('p.notes.titleLabel')} value={f.title} placeholder={t('p.notes.titlePh')} maxLength={200} onChange={(v) => set(noteForm, { ...read(noteForm), title: v, error: '' })} />
            <Input
              label={t('p.notes.dirLabel')}
              value={f.dir}
              placeholder={dir}
              maxLength={200}
              invalid={!!problem}
              onChange={(v) => set(noteForm, { ...read(noteForm), dir: v, error: '' })}
              onSubmit={() => createNote(taken)}
            />
            <Text size="xs" muted>
              {problem ? t(`w.note.${problem}` as MessageKey, { dir }) : t('p.notes.where', { path: `${dir}/` })}
            </Text>
            {f.error ? (
              <Callout tone="warning" icon="warning">
                <Text size="sm">{f.error}</Text>
              </Callout>
            ) : null}
            <Row gap="xs">
              <Button size="sm" icon="add" onPress={() => createNote(taken)} disabled={read(busy) || !!problem}>
                {t('p.notes.create')}
              </Button>
              <Button size="sm" variant="ghost" onPress={() => set(noteForm, { open: false, title: '', dir: '', error: '' })}>
                {t('p.notes.cancel')}
              </Button>
            </Row>
          </Stack>
        </Card>
      ) : (
        <Button size="sm" variant="outline" icon="add" onPress={() => { set(noteMade, null); set(noteForm, { open: true, title: '', dir: '', error: '' }) }} disabled={read(busy)}>
          {t('p.notes.new')}
        </Button>
      )}
    </Stack>
  )
}

function HubCard({ hasNote }: { hasNote: boolean }) {
  const fail = read(hubFail)
  return (
    <Card>
      <Stack gap="sm">
        {hasNote ? null : (
          <Text size="sm" muted>
            {t('p.openHub.desc')}
          </Text>
        )}
        <Button icon="book" onPress={() => openHub()} disabled={read(busy)}>
          {t('p.openHub')}
        </Button>
        {fail ? (
          <Callout tone={fail.manual ? 'neutral' : 'warning'} icon={fail.manual ? 'terminal' : 'warning'} title={fail.opened ? t('p.hub.maybe.title') : fail.manual ? t('p.hub.manual.title') : fail.reason}>
            <Stack gap="sm">
              {fail.manual ? (
                <Stack gap="xs">
                  <Text size="sm">{fail.reason}</Text>
                  <Text size="sm">{t(fail.opened ? 'p.hub.maybe.desc' : 'p.hub.manual.desc')}</Text>
                  <CodeView language="bash" code={fail.manual} />
                  <Button size="sm" variant="outline" icon="check" onPress={() => openHub(true)} disabled={read(busy)}>
                    {t('p.hub.manual.open')}
                  </Button>
                  <Collapsible title={t('p.srv.title')} description={t('p.srv.desc')}>
                    <CodeView language="bash" code={`orca plugin install ${REPO.replace('https://github.com/', '')}`} />
                  </Collapsible>
                </Stack>
              ) : null}
              {fail.detail ? (
                <Collapsible title={t('p.diag.title')} description={t('p.diag.desc')}>
                  <CodeView language="json" code={fail.detail} />
                </Collapsible>
              ) : null}
            </Stack>
          </Callout>
        ) : null}
      </Stack>
    </Card>
  )
}

const diagText = atom<string | null>(null)

const collectDiagnostics = () =>
  runBusy(async () => {
    set(diagText, (await plugin.request('diag.dump')).text)
  })

function Diagnostics() {
  const text = read(diagText)
  return (
    <Collapsible title={t('p.diag.full')} description={t('p.diag.fullDesc')}>
      <Stack gap="sm">
        <Button size="sm" variant="outline" icon="info" onPress={collectDiagnostics} disabled={read(busy)}>
          {t('p.diag.make')}
        </Button>
        {text ? <CodeView language="json" code={text} /> : null}
      </Stack>
    </Collapsible>
  )
}

/** Flips KO <-> EN; the worker and an open research note hear the storage change and follow. */
function toggleLang(): void {
  set(langChoice, currentLang() === 'ko' ? 'en' : 'ko')
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('history.changed', () => void reload()))
  ctx.subscriptions.push(on('workspace.changed', () => void reload()))
  // messages the worker wrote (reasons, errors) are in the old language: ask again
  ctx.subscriptions.push(storage.onDidChange(({ key }) => (key === LANG_KEY ? void reload() : undefined)))
  void reload()
}

const VERDICT_ORDER = ['improved', 'neutral', 'worse', 'error', 'baseline', 'running'] as const

/** One line per tab of the note: where it stands, or that it hasn't started. */
function stageLines(o: HubOverview): { icon: IconName; title: string; text: string; open?: string }[] {
  const design: string[] = []
  if (o.flow.total) design.push(t('p.ov.flow', { decided: o.flow.decided, total: o.flow.total }))
  if (o.ideas.pending) design.push(t('p.ov.ideas', { count: o.ideas.pending }))
  const exp: string[] = []
  const latest = o.versions.latest
  if (o.versions.count) exp.push(t('p.ov.versions', { count: o.versions.count }))
  if (latest) exp.push(`${latest.id} ${latest.running ? t('status.running') : statusLabel(latest.status)}`)
  if (o.jobs) exp.push(t('p.ov.jobs', { count: o.jobs }))
  const ana: string[] = []
  const counts = VERDICT_ORDER.filter((v) => o.analysis.counts[v]).map((v) => `${t(`h.ana.v.${v}` as MessageKey)} ${o.analysis.counts[v]}`)
  if (counts.length) ana.push(counts.join(' · '))
  if (o.analysis.best) ana.push(t('p.ov.best', { metric: o.analysis.best.metric, value: fmtValue(o.analysis.best.value), id: o.analysis.best.id }))
  if (o.analysis.summary) ana.push(t('p.ov.reading'))
  const paper: string[] = []
  if (o.paper.venue) paper.push(o.paper.venue)
  if (o.paper.sections) paper.push(t('p.ov.sections', { drafted: o.paper.drafted, total: o.paper.sections }))
  else if (o.paper.plan) paper.push(t('p.ov.planned'))
  if (o.paper.template && !o.paper.venue) paper.push(o.paper.template)
  const refs = o.refs.research || o.refs.paper ? [t('p.ov.refs', { research: o.refs.research, paper: o.refs.paper })] : []
  const line = (parts: string[], none: MessageKey) => (parts.length ? parts.join(' · ') : t(none))
  return [
    { icon: 'lightbulb', title: t('h.stage.design'), text: line(design, 'p.ov.notYet') },
    { icon: 'activity', title: t('h.stage.experiment'), text: line(exp, 'p.ov.noVersions'), ...(latest ? { open: latest.id } : {}) },
    { icon: 'bar-chart-3', title: t('h.stage.analysis'), text: line(ana, 'p.ov.notYet') },
    { icon: 'edit', title: t('h.stage.paper'), text: line(paper, 'p.ov.notYet') },
    { icon: 'book', title: t('h.stage.library'), text: line(refs, 'p.ov.notYet') }
  ]
}

function Overview({ o, name, reportedAt }: { o: HubOverview | null; name: string; reportedAt?: number | null }) {
  if (!o) return null
  const last = o.lastActivity ? parseTime(o.lastActivity) : null
  if (overviewEmpty(o)) {
    return (
      <Card>
        <Text size="sm" muted>
          {t('p.ov.empty')}
        </Text>
      </Card>
    )
  }
  return (
    <Card title={o.title || name} description={o.question || undefined}>
      <Stack gap="sm">
        <List label={t('p.ov.title')}>
          {stageLines(o).map((l) => (
            <ListItem
              key={l.title}
              icon={l.icon}
              title={l.title}
              description={l.text}
              {...(l.open ? { onPress: () => openDashboard(l.open) } : {})}
            />
          ))}
        </List>
        {last !== null || reportedAt ? (
          <Text muted size="xs">
            {last !== null ? t('p.ov.last') : null}
            {last !== null ? <RelativeTime at={last} /> : null}
            {last !== null && reportedAt ? ' · ' : null}
            {reportedAt ? t('p.ov.reported') : null}
            {reportedAt ? <RelativeTime at={reportedAt} /> : null}
          </Text>
        ) : null}
      </Stack>
    </Card>
  )
}

/** A project on this computer without .rnote/ yet: the note can't record runs until this is done. */
function Setup({ s }: { s: Extract<ProjectState, { kind: 'ok' }> }) {
  return (
    <Card title={t('p.setup.title')} description={t('p.setup.desc', { name: s.name })}>
      <Stack gap="sm">
        <Checkbox
          label={t('p.setup.rules')}
          description={t('p.setup.rulesDesc')}
          checked={read(addAgentRules)}
          onChange={(v) => set(addAgentRules, v)}
        />
        <Button size="sm" variant="outline" icon="play" onPress={() => updateHelper(read(addAgentRules))} disabled={read(busy)}>
          {t('p.setup.start')}
        </Button>
      </Stack>
    </Card>
  )
}

function Remote({ s }: { s: Extract<ProjectState, { kind: 'remote' }> }) {
  if (s.overview) return <Overview o={s.overview} name={s.name} reportedAt={s.reportedAt} />
  return (
    <Stack gap="sm">
      <Text muted size="sm">
        {t('p.ov.remoteNone')}
      </Text>
      <Collapsible title={t('p.remote.setup.title')} description={t('p.remote.setup.desc')}>
        <Stack gap="sm">
          <CodeView language="bash" code={installCommand(currentLang())} />
          <Text muted size="xs">
            {t('p.remote.setup.note')}
          </Text>
        </Stack>
      </Collapsible>
    </Stack>
  )
}

export default function Panel() {
  // reading the atom here re-renders the whole panel when the language changes
  setLang(currentLang())
  const s = read(state)
  const err = read(error)
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading level={2}>{t('app.name')}</Heading>
        <Row gap="xs">
          <IconButton icon="refresh" label={t('p.refresh')} variant="ghost" size="sm" onPress={reload} />
          <Button variant="ghost" size="sm" icon="globe" tooltip={t('lang.toggleHint')} onPress={toggleLang}>
            {t('lang.toggle')}
          </Button>
        </Row>
      </Row>
      {err ? (
        <Callout tone="danger" title={t('p.error')} icon="error">
          <Text size="sm">{err}</Text>
        </Callout>
      ) : null}
      {s === null ? <Skeleton lines={5} label={t('p.loading')} /> : null}
      {s?.kind === 'no-workspace' ? (
        <EmptyState icon="folder" title={t('p.noWorkspace.title')} description={t('p.noWorkspace.desc')} />
      ) : null}
      {s?.kind === 'unsupported' ? (
        <Stack gap="sm">
          <Callout tone="warning" title={s.name}>
            <Text size="sm">{s.reason}</Text>
          </Callout>
          {s.detail ? (
            <Collapsible title={t('p.diag.title')} description={t('p.diag.desc')}>
              <CodeView language="json" code={s.detail} />
            </Collapsible>
          ) : null}
        </Stack>
      ) : null}
      {s?.kind === 'remote' || s?.kind === 'ok' ? <HubCard hasNote={!!s.overview} /> : null}
      {s?.kind === 'remote' || (s?.kind === 'ok' && s.initialized) ? <Notes s={s} /> : null}
      {s?.kind === 'remote' ? <Remote s={s} /> : null}
      {s?.kind === 'ok' ? (
        <Stack gap="md">
          {s.error ? (
            <Callout tone="warning" title={t('p.readError')}>
              <Text size="sm">{s.error}</Text>
            </Callout>
          ) : null}
          <Overview o={s.overview} name={s.name} />
          {s.initialized ? null : <Setup s={s} />}
          {s.initialized && s.helperOutdated ? (
            <Callout tone="neutral" icon="info" title={t('p.helper.title')}>
              <Row justify="between">
                <Text size="sm">{t('p.helper.desc')}</Text>
                <Button size="sm" variant="outline" onPress={() => updateHelper(s.agentFiles.claude || s.agentFiles.agents)} disabled={read(busy)}>
                  {t('p.helper.update')}
                </Button>
              </Row>
            </Callout>
          ) : null}
          <Text muted size="xs" truncate>
            {s.name} · {s.root}
          </Text>
        </Stack>
      ) : null}
      {s !== null ? <Diagnostics /> : null}
    </Stack>
  )
}
