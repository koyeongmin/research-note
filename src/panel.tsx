// Sidebar panel: the version timeline of the focused project, one version's details, and the
// buttons that set a project up and open the research note. No build step: Orca compiles this TSX.
// Every string comes from src/i18n.ts; the KO/EN toggle at the top right writes the shared choice.
import {
  atom,
  Badge,
  Button,
  Callout,
  Card,
  Checkbox,
  Code,
  CodeView,
  Collapsible,
  EmptyState,
  env,
  Heading,
  IconButton,
  KeyValue,
  List,
  ListItem,
  Markdown,
  on,
  plugin,
  read,
  RelativeTime,
  Row,
  Select,
  set,
  Skeleton,
  Stack,
  storage,
  Text,
  Textarea,
  type IconName,
  type PanelContext
} from 'orca'
import { fmtMetrics, fmtValue, parseTime, STATUS_TONE, STATUSES, statusLabel } from './format'
import { LANG_KEY, resolveLang, setLang, t, type Lang } from './i18n'
import type { ProjectState, VersionDetail, VersionStatus, VersionSummary } from './model'
import './protocol'

const state = atom<ProjectState | null>(null)
const detail = atom<VersionDetail | null>(null)
const error = atom<string | null>(null)
const busy = atom(false)
const selected = atom<string | null>('selected', null, { persist: 'workspace' })
const addAgentRules = atom('addAgentRules', true, { persist: 'plugin' })
const resultDraft = atom<string | null>(null)
/** null: follow Orca's UI language. Stored in plugin storage, shared with the research note and worker. */
const langChoice = atom<Lang | null>(LANG_KEY, null, { persist: 'storage' })

const STATUS_ICON: Record<VersionStatus, IconName> = {
  draft: 'edit',
  running: 'activity',
  done: 'flag',
  success: 'check',
  failed: 'error',
  abandoned: 'stop'
}

const SNIPPET = `import sys; sys.path.insert(0, ".rnote"); import rnote

run = rnote.log(model, hparams=config, example_input=x_batch,
               optimizer=optimizer, dataloader=train_loader,
               loss_fn=criterion)
for epoch in range(epochs):
    ...
    run.log(epoch=epoch, train_loss=tl, val_acc=acc)
run.finish(best_val_acc=best)`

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

async function loadDetail(id: string | null): Promise<void> {
  try {
    set(detail, await plugin.request('version.detail', { id }))
  } catch (e) {
    set(error, message(e))
  }
}

async function reload(): Promise<void> {
  try {
    const next = await plugin.request('project.state')
    set(state, next)
    set(error, null)
    if (next.kind === 'ok' && next.initialized && next.versions.length) {
      const sel = read(selected)
      const keep = sel && next.versions.some((v) => v.id === sel) ? sel : next.versions[next.versions.length - 1].id
      if (keep !== sel) set(selected, keep)
      await loadDetail(keep)
    } else {
      set(detail, null)
    }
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

const startTracking = () =>
  runBusy(async () => {
    set(state, await plugin.request('project.setup', { agentFiles: read(addAgentRules) }))
    await reload()
  })

const openDashboard = (id?: string | null) =>
  runBusy(async () => {
    const r = await plugin.request('dashboard.open', { id: id ?? read(selected) })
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

function HubCard() {
  const fail = read(hubFail)
  return (
    <Card>
      <Stack gap="sm">
        <Text size="sm" muted>
          {t('p.openHub.desc')}
        </Text>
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

async function choose(id: string): Promise<void> {
  set(selected, id)
  set(resultDraft, null)
  await loadDetail(id)
}

const changeStatus = (id: string, status: string) =>
  runBusy(async () => {
    set(state, await plugin.request('version.update', { id, status: status as VersionStatus }))
    await loadDetail(id)
  })

const saveResult = (id: string) =>
  runBusy(async () => {
    const text = read(resultDraft)
    if (text === null) return
    set(state, await plugin.request('version.update', { id, result: text }))
    set(resultDraft, null)
    await loadDetail(id)
  })

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('history.changed', () => void reload()))
  ctx.subscriptions.push(on('workspace.changed', () => void reload()))
  // messages the worker wrote (reasons, errors) are in the old language: ask again
  ctx.subscriptions.push(storage.onDidChange(({ key }) => (key === LANG_KEY ? void reload() : undefined)))
  void reload()
}

function describe(v: VersionSummary): string {
  const parts: string[] = [v.running ? t('status.running') : statusLabel(v.status)]
  const metrics = fmtMetrics(v.metrics, 2)
  if (metrics) parts.push(metrics)
  const hp = v.hparamChanges
    .slice(0, 2)
    .map((c) => `${c.key} ${fmtValue(c.from)}→${fmtValue(c.to)}`)
    .join(', ')
  if (hp) parts.push(hp + (v.hparamChanges.length > 2 ? ' …' : ''))
  return parts.join(' · ')
}

function Setup({ s }: { s: Extract<ProjectState, { kind: 'ok' }> }) {
  return (
    <Stack gap="md">
      <EmptyState icon="layers" title={t('p.setup.title')} description={t('p.setup.desc', { name: s.name })} />
      <Checkbox
        label={t('p.setup.rules')}
        description={t('p.setup.rulesDesc')}
        checked={read(addAgentRules)}
        onChange={(v) => set(addAgentRules, v)}
      />
      <Button icon="play" onPress={startTracking} disabled={read(busy)}>
        {t('p.setup.start')}
      </Button>
    </Stack>
  )
}

function Detail({ d, versions }: { d: VersionDetail; versions: VersionSummary[] }) {
  const v = d.version
  const summary = versions.find((x) => x.id === v.id)
  const created = parseTime(v.createdAt)
  const sections: string[] = []
  if (v.idea) sections.push(`**${t('p.idea')}** ${v.idea}`)
  if (v.summary) sections.push(`**${t('p.summary')}** ${v.summary}`)
  if (v.changes.length) {
    sections.push(v.changes.map((c) => `- ${c.file ? `\`${c.file}\` ` : ''}${c.what}`).join('\n'))
  }
  const draft = read(resultDraft)
  const metrics = summary?.metrics ?? {}
  return (
    <Card title={`${v.id} · ${v.title}`}>
      <Stack gap="sm">
        <Row gap="xs" wrap>
          <Badge tone={STATUS_TONE[v.status]}>{statusLabel(v.status)}</Badge>
          {summary?.running ? <Badge tone="accent">{t('status.running')}</Badge> : null}
          <Text muted size="xs">
            {v.author}
            {created !== null ? ' · ' : ''}
            {created !== null ? <RelativeTime at={created} /> : null}
          </Text>
        </Row>
        {sections.length ? <Markdown content={sections.join('\n\n')} /> : null}
        {Object.keys(metrics).length ? (
          <KeyValue
            label={t('p.metrics')}
            items={Object.entries(metrics)
              .slice(0, 6)
              .map(([k, val]) => ({ label: k, value: fmtValue(val), code: true }))}
          />
        ) : null}
        {summary?.hparamChanges.length ? (
          <KeyValue
            label={t('p.hpChanges', { parent: v.parent ?? '' })}
            items={summary.hparamChanges.slice(0, 8).map((c) => ({
              label: c.key,
              value: `${fmtValue(c.from)} → ${fmtValue(c.to)}`,
              code: true,
              tone: 'accent' as const
            }))}
          />
        ) : null}
        <Select
          label={t('p.status')}
          value={v.status}
          options={STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))}
          onChange={(s) => changeStatus(v.id, s)}
          disabled={read(busy)}
        />
        <Textarea
          label={t('p.result')}
          rows={3}
          value={draft ?? v.result}
          placeholder={t('p.resultPlaceholder')}
          onChange={(text) => set(resultDraft, text)}
        />
        <Row gap="xs">
          {draft !== null && draft !== v.result ? (
            <Button size="sm" icon="check" onPress={() => saveResult(v.id)} disabled={read(busy)}>
              {t('p.saveResult')}
            </Button>
          ) : null}
          <Button size="sm" variant="outline" icon="bar-chart-3" onPress={() => openDashboard(v.id)} disabled={read(busy)}>
            {t('p.viewInDashboard')}
          </Button>
        </Row>
      </Stack>
    </Card>
  )
}

function Timeline({ s }: { s: Extract<ProjectState, { kind: 'ok' }> }) {
  const versions = s.versions
  const d = read(detail)
  const sel = read(selected)
  if (!versions.length) {
    return (
      <Stack gap="md">
        <EmptyState icon="lightbulb" title={t('p.waiting.title')} description={t('p.waiting.desc')} />
        <CodeView label={t('p.addToTraining')} language="python" code={SNIPPET} />
      </Stack>
    )
  }
  return (
    <Stack gap="md">
      {d ? <Detail d={d} versions={versions} /> : <Skeleton lines={4} />}
      <List label={t('p.versions', { count: versions.length })}>
        {[...versions].reverse().map((v) => (
          <ListItem
            key={v.id}
            icon={v.running ? 'activity' : STATUS_ICON[v.status]}
            title={`${v.id} · ${v.title}`}
            description={describe(v)}
            current={v.id === sel}
            onPress={() => choose(v.id)}
          />
        ))}
      </List>
      <Collapsible title={t('p.howTo.title')} description={t('p.howTo.desc')}>
        <Stack gap="sm">
          <CodeView language="python" code={SNIPPET} />
          <Text muted size="xs">
            {t('p.howTo.agentBefore')}
            <Code>python .rnote/rnote.py list</Code>
            {t('p.howTo.agentAfter')}
          </Text>
        </Stack>
      </Collapsible>
    </Stack>
  )
}

function Remote({ s }: { s: Extract<ProjectState, { kind: 'remote' }> }) {
  const versions = s.versions
  return (
    <Stack gap="md">
      <Callout tone="neutral" icon="cloud" title={t('p.remote.title')}>
        <Text size="sm">{t('p.remote.desc')}</Text>
      </Callout>
      <Button icon="bar-chart-3" onPress={() => openDashboard()} disabled={read(busy)}>
        {t('p.openDashboard')}
      </Button>
      {versions === null ? (
        <EmptyState icon="cloud" title={t('p.remote.none.title')} description={t('p.remote.none.desc')} />
      ) : versions.length ? (
        <List label={t('p.versions', { count: versions.length })}>
          {[...versions].reverse().map((v) => (
            <ListItem
              key={v.id}
              icon={v.running ? 'activity' : STATUS_ICON[v.status]}
              title={`${v.id} · ${v.title}`}
              description={describe(v)}
              onPress={() => openDashboard(v.id)}
            />
          ))}
        </List>
      ) : (
        <EmptyState icon="lightbulb" title={t('p.waiting.title')} description={t('p.remote.waiting')} />
      )}
      {s.reportedAt !== null ? (
        <Text muted size="xs">
          {t('p.remote.updated')}
          <RelativeTime at={s.reportedAt} />
        </Text>
      ) : null}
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
          {s?.kind === 'ok' && s.initialized ? (
            <IconButton icon="bar-chart-3" label={t('p.openDashboard')} variant="ghost" size="sm" onPress={() => openDashboard()} />
          ) : null}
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
      {s?.kind === 'remote' || s?.kind === 'ok' ? <HubCard /> : null}
      {s?.kind === 'remote' ? <Remote s={s} /> : null}
      {s?.kind === 'ok' ? (
        <Stack gap="md">
          <Text muted size="xs" truncate>
            {s.name} · {s.root}
          </Text>
          {s.error ? (
            <Callout tone="warning" title={t('p.readError')}>
              <Text size="sm">{s.error}</Text>
            </Callout>
          ) : null}
          {s.initialized && s.helperOutdated ? (
            <Callout tone="neutral" icon="info" title={t('p.helper.title')}>
              <Row justify="between">
                <Text size="sm">{t('p.helper.desc')}</Text>
                <Button size="sm" variant="outline" onPress={startTracking}>
                  {t('p.helper.update')}
                </Button>
              </Row>
            </Callout>
          ) : null}
          {s.initialized ? <Timeline s={s} /> : <Setup s={s} />}
        </Stack>
      ) : null}
      {s !== null ? <Diagnostics /> : null}
    </Stack>
  )
}
