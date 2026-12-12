// Sidebar panel: the version timeline of the focused project, one version's details, and the
// buttons that set a project up and open the dashboard. No build step: Orca compiles this TSX.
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
  Text,
  Textarea,
  type IconName,
  type PanelContext
} from 'orca'
import { fmtMetrics, fmtValue, parseTime, STATUS_LABEL, STATUS_TONE } from './format'
import type { ProjectState, VersionDetail, VersionStatus, VersionSummary } from './model'
import './protocol'

const state = atom<ProjectState | null>(null)
const detail = atom<VersionDetail | null>(null)
const error = atom<string | null>(null)
const busy = atom(false)
const selected = atom<string | null>('selected', null, { persist: 'workspace' })
const addAgentRules = atom('addAgentRules', true, { persist: 'plugin' })
const resultDraft = atom<string | null>(null)

const STATUS_ICON: Record<VersionStatus, IconName> = {
  draft: 'edit',
  running: 'activity',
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
    if (!r.opened) set(error, r.reason ?? '대시보드를 열 수 없어요.')
  })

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
  void reload()
}

function describe(v: VersionSummary): string {
  const parts: string[] = [v.running ? '학습 중' : STATUS_LABEL[v.status]]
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
      <EmptyState
        icon="layers"
        title="아직 실험 기록이 없어요"
        description={`${s.name}에 .rnote/ 폴더를 만들고, 학습 코드와 에이전트가 버전을 기록할 수 있게 준비합니다.`}
      />
      <Checkbox
        label="CLAUDE.md · AGENTS.md에 기록 규칙 추가"
        description="Claude와 Codex가 코드를 바꿀 때마다 무엇을, 왜 바꿨는지 스스로 기록하도록 안내합니다. 표시된 구역만 추가되고 기존 내용은 그대로 둡니다."
        checked={read(addAgentRules)}
        onChange={(v) => set(addAgentRules, v)}
      />
      <Button icon="play" onPress={startTracking} disabled={read(busy)}>
        기록 시작하기
      </Button>
    </Stack>
  )
}

function Detail({ d, versions }: { d: VersionDetail; versions: VersionSummary[] }) {
  const v = d.version
  const summary = versions.find((x) => x.id === v.id)
  const created = parseTime(v.createdAt)
  const sections: string[] = []
  if (v.idea) sections.push(`**아이디어** ${v.idea}`)
  if (v.summary) sections.push(`**변경 요약** ${v.summary}`)
  if (v.changes.length) {
    sections.push(v.changes.map((c) => `- ${c.file ? `\`${c.file}\` ` : ''}${c.what}`).join('\n'))
  }
  const draft = read(resultDraft)
  const metrics = summary?.metrics ?? {}
  return (
    <Card title={`${v.id} · ${v.title}`}>
      <Stack gap="sm">
        <Row gap="xs" wrap>
          <Badge tone={STATUS_TONE[v.status]}>{STATUS_LABEL[v.status]}</Badge>
          {summary?.running ? <Badge tone="accent">학습 중</Badge> : null}
          <Text muted size="xs">
            {v.author}
            {created !== null ? ' · ' : ''}
            {created !== null ? <RelativeTime at={created} /> : null}
          </Text>
        </Row>
        {sections.length ? <Markdown content={sections.join('\n\n')} /> : null}
        {Object.keys(metrics).length ? (
          <KeyValue
            label="지표"
            items={Object.entries(metrics)
              .slice(0, 6)
              .map(([k, val]) => ({ label: k, value: fmtValue(val), code: true }))}
          />
        ) : null}
        {summary?.hparamChanges.length ? (
          <KeyValue
            label={`하이퍼파라미터 변화 (${v.parent} 대비)`}
            items={summary.hparamChanges.slice(0, 8).map((c) => ({
              label: c.key,
              value: `${fmtValue(c.from)} → ${fmtValue(c.to)}`,
              code: true,
              tone: 'accent' as const
            }))}
          />
        ) : null}
        <Select
          label="상태"
          value={v.status}
          options={(Object.keys(STATUS_LABEL) as VersionStatus[]).map((s) => ({ value: s, label: STATUS_LABEL[s] }))}
          onChange={(s) => changeStatus(v.id, s)}
          disabled={read(busy)}
        />
        <Textarea
          label="결과 / 다음에 해볼 것"
          rows={3}
          value={draft ?? v.result}
          placeholder="실험 결과와 해석, 다음 시도를 적어 두세요."
          onChange={(t) => set(resultDraft, t)}
        />
        <Row gap="xs">
          {draft !== null && draft !== v.result ? (
            <Button size="sm" icon="check" onPress={() => saveResult(v.id)} disabled={read(busy)}>
              결과 저장
            </Button>
          ) : null}
          <Button size="sm" variant="outline" icon="bar-chart-3" onPress={() => openDashboard(v.id)} disabled={read(busy)}>
            대시보드에서 보기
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
        <EmptyState
          icon="lightbulb"
          title="첫 버전을 기다리는 중"
          description="에이전트에게 작업을 맡기거나, 학습 코드에 rnote.log(...)를 넣고 실행하면 여기에 나타나요."
        />
        <CodeView label="학습 코드에 추가" language="python" code={SNIPPET} />
      </Stack>
    )
  }
  return (
    <Stack gap="md">
      {d ? <Detail d={d} versions={versions} /> : <Skeleton lines={4} />}
      <List label={`버전 ${versions.length}개`}>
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
      <Collapsible title="학습 코드 연결 방법" description="구조·하이퍼파라미터·지표 자동 기록">
        <Stack gap="sm">
          <CodeView language="python" code={SNIPPET} />
          <Text muted size="xs">
            에이전트에게는 <Code>python .rnote/rnote.py list</Code>로 이력을 확인하라고 하면 돼요.
          </Text>
        </Stack>
      </Collapsible>
    </Stack>
  )
}

const INSTALL_CMD = `# 서버에서, 이 플러그인 폴더의 rnote.py로 (프로젝트 폴더에서 실행)
python3 <플러그인 폴더>/python/rnote.py install .`

function Remote({ s }: { s: Extract<ProjectState, { kind: 'remote' }> }) {
  const versions = s.versions
  return (
    <Stack gap="md">
      <Callout tone="neutral" icon="cloud" title="다른 컴퓨터(서버)의 프로젝트">
        <Text size="sm">
          기록은 서버의 .rnote/에 있어요. 대시보드가 그 파일을 열어 보여주고, 열려 있는 동안 받은 목록이 여기에 나와요.
        </Text>
      </Callout>
      <Button icon="bar-chart-3" onPress={() => openDashboard()} disabled={read(busy)}>
        대시보드 열기
      </Button>
      {versions === null ? (
        <EmptyState icon="cloud" title="아직 받은 목록이 없어요" description="대시보드를 한 번 열면 버전 목록이 여기에 나타나요." />
      ) : versions.length ? (
        <List label={`버전 ${versions.length}개`}>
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
        <EmptyState icon="lightbulb" title="첫 버전을 기다리는 중" description="에이전트나 학습 코드가 기록하면 나타나요." />
      )}
      {s.reportedAt !== null ? (
        <Text muted size="xs">
          목록 갱신: <RelativeTime at={s.reportedAt} />
        </Text>
      ) : null}
      <Collapsible title="이 프로젝트에서 기록 시작하기" description="서버 터미널에서 한 번 실행">
        <Stack gap="sm">
          <CodeView language="bash" code={INSTALL_CMD} />
          <Text muted size="xs">
            .rnote/ 폴더, 에이전트 안내문, CLAUDE.md·AGENTS.md 규칙, 대시보드 파일을 만들어요. 에이전트에게 실행을 맡겨도 돼요.
          </Text>
        </Stack>
      </Collapsible>
    </Stack>
  )
}

export default function Panel() {
  const s = read(state)
  const err = read(error)
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading level={2}>연구노트</Heading>
        <Row gap="xs">
          <IconButton icon="refresh" label="새로고침" variant="ghost" size="sm" onPress={reload} />
          {s?.kind === 'ok' && s.initialized ? (
            <IconButton icon="bar-chart-3" label="대시보드 열기" variant="ghost" size="sm" onPress={() => openDashboard()} />
          ) : null}
        </Row>
      </Row>
      {err ? (
        <Callout tone="danger" title="문제가 생겼어요" icon="error">
          <Text size="sm">{err}</Text>
        </Callout>
      ) : null}
      {s === null ? <Skeleton lines={5} label="불러오는 중" /> : null}
      {s?.kind === 'no-workspace' ? (
        <EmptyState icon="folder" title="워크스페이스를 열어 주세요" description="열린 프로젝트의 실험 기록을 보여줘요." />
      ) : null}
      {s?.kind === 'unsupported' ? (
        <Stack gap="sm">
          <Callout tone="warning" title={s.name}>
            <Text size="sm">{s.reason}</Text>
          </Callout>
          {s.detail ? (
            <Collapsible title="진단 정보" description="문제를 알릴 때 이 내용을 함께 보내 주세요">
              <CodeView language="json" code={s.detail} />
            </Collapsible>
          ) : null}
        </Stack>
      ) : null}
      {s?.kind === 'remote' ? <Remote s={s} /> : null}
      {s?.kind === 'ok' ? (
        <Stack gap="md">
          <Text muted size="xs" truncate>
            {s.name} · {s.root}
          </Text>
          {s.error ? (
            <Callout tone="warning" title="기록을 읽지 못했어요">
              <Text size="sm">{s.error}</Text>
            </Callout>
          ) : null}
          {s.initialized && s.helperOutdated ? (
            <Callout tone="neutral" icon="info" title="새 rnote.py가 있어요">
              <Row justify="between">
                <Text size="sm">이 프로젝트의 .rnote/rnote.py가 플러그인 버전과 달라요.</Text>
                <Button size="sm" variant="outline" onPress={startTracking}>
                  업데이트
                </Button>
              </Row>
            </Callout>
          ) : null}
          {s.initialized ? <Timeline s={s} /> : <Setup s={s} />}
        </Stack>
      ) : null}
    </Stack>
  )
}
