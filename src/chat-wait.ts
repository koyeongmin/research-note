// .rnote/agent/chat_wait.py: how the design conversation's agent waits for the next message in
// its own terminal. The agent runs it after each answer; it watches .rnote/project.rnote and
// prints the person's new messages as soon as the file has them. So one agent keeps the whole
// conversation in its memory, nothing is typed into a terminal from outside, and it works the same
// when Orca runs on a server and the hub is open on a PC.
//
// While it waits it keeps `listener` in the file fresh (a heartbeat every few minutes), which tells
// the hub not to start another agent. There is no idle limit: training runs for hours and the
// conversation should still be there after. It ends when the agent's terminal closes, when a newer
// agent takes over (the older one gets STOP) or when the conversation is cleared. A closed terminal
// frees the conversation at once: the script, left behind, sees its agent process gone and clears
// `listener`; if the agent died while answering, the helper on that machine sees the process (pid and
// host in `listener`) gone. Either way the next message starts a new agent. Claude Code waits in the background (no tokens while it waits, re-run every ~2 hours);
// Codex waits in the foreground, re-running every 8 minutes.
//
// Written by the worker (or the server helper) next to the prompts it hands over; plain Python 3,
// standard library only.
export const CHAT_WAIT_FILE = 'chat_wait.py'

export const CHAT_WAIT_PY = String.raw`#!/usr/bin/env python3
"""Research Note: wait for the person's next message in the design conversation.

Written by the Research Note plugin; the conversation's agent runs it between turns. It prints the
new messages, or WAIT (run it again), or STOP (end the conversation). Safe to delete.
"""
import argparse
import json
import os
import re
import secrets
import socket
import sys
import time
from datetime import datetime, timedelta, timezone

HUB = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'project.rnote'))
POLL_S = 2
BUSY_MIN = 20
# the hub counts a listener as gone this long after its last heartbeat
ALIVE_MIN = 12
HEARTBEAT_S = float(os.environ.get('RNOTE_HEARTBEAT_S') or 300)
MAX_MINUTES = 115
# idea cards are often set one after another: hand them over together once the clicking stops
SETTLE_S = float(os.environ.get('RNOTE_SETTLE_S') or 4)
SETTLE_MAX_S = 20
ID_RE = re.compile(r'^[A-Za-z0-9_.:-]{1,80}$')

TEXT = {
    'ko': {
        'new': '[연구노트 대화] 사람의 새 메시지',
        'answer': '위 메시지에 답하고, 지난번처럼 .rnote/project.rnote에 반영한 뒤(design.chat에 답 추가: 연구자가 다음에 보낼 법한 말 1~3개를 "suggest" 배열로 함께, design.flow와 아이디어 갱신) 다시 기다려 주세요:',
        'wait': '[연구노트 대화] 아직 새 메시지가 없어요. 같은 명령을 다시 실행해 계속 기다려 주세요:',
        'stop': '[연구노트 대화] STOP: {why} 더 기다리지 말고 대화를 마쳐 주세요.',
        'reset': '대화가 초기화됐어요.',
        'taken': '다른 에이전트가 이 대화를 이어받았어요.',
        'other': '이 프로젝트의 연구노트가 아니에요(다른 프로젝트의 대화예요).',
        'nofile': '.rnote/project.rnote를 읽지 못했어요.',
        'ideas': '[연구노트 대화] 연구자가 아이디어 카드의 상태를 바꿨어요:',
        'status': {'adopted': '채택 → 설계에 넣기', 'hold': '보류 → 설계에서 빼기', 'dropped': '폐기 → 설계에서 빼기', 'new': '채택 취소 → 설계에서 빼기'},
        'stage': '단계', 'detail': '세부', 'how': '구현',
        'apply': '이 결정을 설계에 반영해 주세요. 채택은 확정된 결정이니 관련 단계(stage)의 design.flow에 넣어요(stage가 비어 있으면 알맞은 단계 id를 stage에 적어요). 채택이 풀린 아이디어(보류·폐기·취소)는 그 아이디어로 넣었던 내용을 design.flow에서 빼요. 처리한 카드마다 applied를 지금의 status 값으로 바꾸고 status는 바꾸지 마세요. detail(무엇·왜)이나 how(구현 방법)가 비어 있으면 대화를 바탕으로 채워요. 무엇을 바꿨는지 design.chat에 짧게 한 번만 알려 주세요.',
        'next': '다 했으면 다시 기다려 주세요:',
        'updated': '[연구노트 대화] 이 대기 스크립트가 새 버전으로 바뀌었어요. 같은 명령을 다시 실행해 계속 기다려 주세요:',
        'tab': {'experiment': '실험 탭', 'analysis': '결과 분석 탭', 'paper': '논문 작성 탭', 'library': '참고문헌 탭'},
        'tabhint': {
            'experiment': '(연구자가 실험 탭을 보며 보낸 메시지예요. 버전과 학습 기록은 python .rnote/rnote.py list, show, jobs, job <id>, runs로 확인해요. 변경은 열린 초안(python .rnote/rnote.py draft --show, 없으면 새 실험을 요청받았을 때 draft --title 로 직접 열기)에 넣어요(버전이 하나도 없으면 초안 없이 바로). 전에 받은 규칙과 달라진 점: 연구자가 학습을 돌려 달라고 하면 짧은 시험 뒤 python .rnote/rnote.py run --title "..." -- <명령> 으로 직접 시작하고, 요청받지 않았으면 prepare 로 준비한 뒤 시작할지 물어요. 학습이 끝날 때까지 기다리지 말아요.)',
            'analysis': '(연구자가 결과 분석 탭을 보며 보낸 메시지예요. python .rnote/rnote.py analysis, show, runs로 지표를 모아 비교·해석하고, 판정과 해석은 python .rnote/rnote.py analysis --version <id> --verdict ... --note "..."로 적어요. 설계를 바꾸기로 하면 design.flow와 아이디어에 반영해요.)',
            'paper': '(연구자가 논문 작성 탭을 보며 보낸 메시지예요. 설계, 결과, 참고자료를 바탕으로 논문 구성과 문장을 함께 다듬어요. 수치는 기록에서 확인한 것만 써요.)',
            'library': '(연구자가 참고문헌 탭을 보며 보낸 메시지예요. 문헌은 python .rnote/rnote.py ref (--research / --paper)로 보고, python .rnote/rnote.py cite 로 확인한 뒤 ref add / ref use 로 용도와 함께 남겨요.)',
        },
        'skill': '이 탭의 스킬: "{title}" ({kind}{at}). 이 대화에서 아직 읽지 않았거나 이름·시각이 전에 읽은 것과 다르면 먼저 python .rnote/rnote.py skill {stage} 로 읽고, 이 메시지는 그 스킬을 따라 처리해요.',
        'kind': {'builtin': '기본', 'edited': '연구자가 고침', 'uploaded': '연구자가 올림'},
    },
    'en': {
        'new': "[Research Note chat] The person's new message",
        'answer': 'Answer it, record it in .rnote/project.rnote as before (your answer in design.chat with a "suggest" array of 1-3 messages the researcher would likely send next, design.flow and ideas updated), then wait again:',
        'wait': '[Research Note chat] No new message yet. Run the same command again to keep waiting:',
        'stop': '[Research Note chat] STOP: {why} Do not wait any more; end the conversation.',
        'reset': 'The conversation was cleared.',
        'taken': 'Another agent took over this conversation.',
        'other': "This is not this project's research note (the conversation belongs to another project).",
        'nofile': 'Could not read .rnote/project.rnote.',
        'ideas': '[Research Note chat] The person changed the status of idea cards:',
        'status': {'adopted': 'adopted -> put into the design', 'hold': 'on hold -> take out of the design', 'dropped': 'dropped -> take out of the design', 'new': 'no longer adopted -> take out of the design'},
        'stage': 'step', 'detail': 'detail', 'how': 'how',
        'apply': 'Carry these decisions into the design. Adopted is a settled decision: put it into design.flow at its step (stage; when empty, set stage to the fitting step id). An idea no longer adopted (on hold, dropped, undone): take what it put into design.flow out again. For each card you handled, set applied to its current status and leave status alone. Fill in detail (what and why) or how (how to build it) when empty, from the conversation. Say briefly, once, in design.chat what you changed.',
        'next': 'When done, wait again:',
        'updated': '[Research Note chat] This wait script was updated. Run the same command again to keep waiting:',
        'tab': {'experiment': 'Experiments tab', 'analysis': 'Analysis tab', 'paper': 'Paper tab', 'library': 'References tab'},
        'tabhint': {
            'experiment': "(Sent while looking at the Experiments tab. Read versions and runs with python .rnote/rnote.py list, show, jobs, job <id> and runs. Put changes into the open draft (python .rnote/rnote.py draft --show; none open: open one yourself with draft --title when a new experiment is asked for), or just make them when there are no versions yet. This replaces any earlier rule against it: when the researcher asks to run the training, start it yourself with python .rnote/rnote.py run --title \"...\" -- <command> after a short trial; not asked, only get it ready with prepare and ask. Don't wait for training to finish.)",
            'analysis': '(Sent while looking at the Analysis tab. Gather metrics with python .rnote/rnote.py analysis, show and runs, compare and interpret them, and write verdicts and readings with python .rnote/rnote.py analysis --version <id> --verdict ... --note "...". When a design change is decided, carry it into design.flow and the ideas.)',
            'paper': '(Sent while looking at the Paper tab. Shape the paper\'s structure and sentences from the design, results and references. Use only numbers confirmed in the records.)',
            'library': '(Sent while looking at the References tab. See the literature with python .rnote/rnote.py ref (--research / --paper), check works with python .rnote/rnote.py cite and record them with their purpose with ref add / ref use.)',
        },
        'skill': 'This tab\'s skill: "{title}" ({kind}{at}). If you haven\'t read it in this conversation, or its name or time differs from the one you read, first read it with python .rnote/rnote.py skill {stage}, then handle this message the way it says.',
        'kind': {'builtin': 'built-in', 'edited': 'edited by the researcher', 'uploaded': 'uploaded by the researcher'},
    },
}


def skill_line(T, data, stage):
    sk = (data.get('skills') or {}).get(stage) if isinstance(data.get('skills'), dict) else None
    if isinstance(sk, dict) and str(sk.get('body') or '').strip():
        title, kind, at = str(sk.get('title') or sk.get('name') or stage), 'edited' if sk.get('edited') else 'uploaded', str(sk.get('edited') or sk.get('addedAt') or '')
    else:
        base = os.path.dirname(HUB)
        path = os.path.join(base, 'PAPER_GUIDE.md') if stage == 'paper' else os.path.join(base, 'skills', stage + '.md')
        title, kind, at = stage, 'builtin', ''
        try:
            with open(path, encoding='utf-8') as f:
                head = f.read(4000)
            m = re.search(r'^title:\s*(.+)$', head, re.M) or re.search(r'^#\s+(.+)$', head, re.M)
            if m:
                title = m.group(1).strip().strip('"')
        except OSError:
            pass
    return T['skill'].format(title=title, kind=T['kind'][kind], at=(', ' + at) if at else '', stage=stage)


def now():
    return datetime.now(timezone.utc)


def iso(t):
    return t.isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def load():
    for _ in range(10):
        try:
            with open(HUB, encoding='utf-8') as f:
                data = json.load(f)
            if isinstance(data, dict):
                return data
        except (OSError, ValueError):
            pass
        time.sleep(0.5)
    return None


def save(data):
    tmp = '%s.%d.tmp' % (HUB, os.getpid())
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write('\n')
    os.replace(tmp, HUB)


def agent_process():
    """The claude or codex process this runs under (Linux: among the ancestors), as (pid, its
    command line), or None. Once it is gone, nobody reads what this prints."""
    pid = os.getppid()
    for _ in range(40):
        if pid <= 1:
            return None
        try:
            with open('/proc/%d/cmdline' % pid, 'rb') as f:
                raw = f.read()
            with open('/proc/%d/stat' % pid, 'rb') as f:
                ppid = int(f.read().rsplit(b')', 1)[1].split()[1])
        except (OSError, ValueError, IndexError):
            return None
        for arg in [x.decode('utf-8', 'replace') for x in raw.split(b'\0')[:2] if x]:
            name = os.path.basename(arg).lower()
            path = arg.replace('\\', '/').rstrip('/')
            if name in ('claude', 'codex') or name.startswith('codex-') or path.endswith(('/claude-code/cli.js', '/claude-code/cli.mjs', '/codex/bin/codex.js')):
                return pid, raw
        pid = ppid
    return None


def still_there(agent):
    try:
        with open('/proc/%d/cmdline' % agent[0], 'rb') as f:
            return f.read() == agent[1]
    except OSError:
        return False


def chat_of(data):
    design = data.get('design') if isinstance(data.get('design'), dict) else {}
    chat = design.get('chat') if isinstance(design.get('chat'), list) else []
    return design.get('chatId', ''), [m for m in chat if isinstance(m, dict)]


def pending(chat, seen):
    """The person's messages after 'seen' (else after the last answer)."""
    ids = [m.get('id') for m in chat]
    if seen and seen in ids:
        start = ids.index(seen) + 1
    else:
        answers = [i for i, m in enumerate(chat) if m.get('role') != 'me']
        start = answers[-1] + 1 if answers else 0
    return [m for m in chat[start:] if m.get('role') == 'me' and str(m.get('text', '')).strip()]


def idea_changes(data, reported):
    """Ideas whose status the person changed and no agent has carried into the design yet."""
    design = data.get('design') if isinstance(data.get('design'), dict) else {}
    out = []
    for it in design.get('ideas') or []:
        if not isinstance(it, dict) or not it.get('id'):
            continue
        status = it.get('status') or 'new'
        # only adopted ideas belong in the design: a card waits when it must go in or come out
        if (status == 'adopted') != (it.get('applied') == 'adopted') and reported.get(it['id']) != status:
            out.append(it)
    return out


def later(chat, x, y):
    """Of two message ids, the one further down the conversation."""
    ids = [m.get('id') for m in chat]
    if x not in ids:
        return y if y in ids else x
    if y not in ids:
        return x
    return x if ids.index(x) >= ids.index(y) else y


def command(a, token, after):
    extra = (' --note %s' % a.note if a.note else '') + (' --minutes %g' % a.minutes if a.minutes != 8 else '')
    return 'python3 .rnote/agent/chat_wait.py --chat %s --agent %s --lang %s --token %s --after %s%s' % (a.chat, a.agent, a.lang, token, after or '-', extra)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--chat', required=True)
    p.add_argument('--agent', required=True)
    p.add_argument('--lang', choices=['ko', 'en'], default='ko')
    p.add_argument('--token', default='')
    p.add_argument('--after', default='', help="first wait: the person's message the launch answered")
    p.add_argument('--minutes', type=float, default=8)
    p.add_argument('--note', default='', help="the research note's createdAt: stop in any other project's note")
    a = p.parse_args()
    if a.after == '-':
        a.after = ''
    for v in (a.chat, a.agent) + tuple(x for x in (a.token, a.after, a.note) if x):
        if not ID_RE.match(v):
            sys.exit('bad argument: %r' % v)
    T = TEXT[a.lang]
    a.minutes = min(max(a.minutes, 0.01), MAX_MINUTES)
    minutes = a.minutes

    def stop(why):
        print(T['stop'].format(why=why))
        sys.exit(0)

    def check(data):
        if data is None:
            stop(T['nofile'])
        if a.note and data.get('createdAt') and data.get('createdAt') != a.note:
            stop(T['other'])
        chat_id, chat = chat_of(data)
        # an empty id: the screen's first message may not be saved yet
        if chat_id and chat_id != a.chat:
            stop(T['reset'])
        return chat

    data = load()
    chat = check(data)
    mine = data.get('listener') if isinstance(data.get('listener'), dict) else None
    if a.token:
        if mine and (mine.get('token') != a.token or mine.get('chat') != a.chat):
            stop(T['taken'])
        token = a.token
        # the agent says what it took last; the file may hold an older copy saved over by a screen
        seen = later(chat, (mine or {}).get('seen', ''), a.after)
        reported = dict((mine or {}).get('ideas') or {})
    else:
        token = secrets.token_hex(6)
        seen = a.after
        reported = {}

    def stamp(data, busy):
        # an idea the agent has carried into the design needs no record any more
        ideas = {str(it.get('id')): it for it in ((data.get('design') or {}).get('ideas') or []) if isinstance(it, dict)}
        for k in list(reported):
            it = ideas.get(k)
            if it is None or ((it.get('status') or 'new') == 'adopted') == (it.get('applied') == 'adopted'):
                del reported[k]
        listener = {
            'chat': a.chat, 'agent': a.agent, 'token': token,
            'until': iso(now() + timedelta(minutes=BUSY_MIN if busy else ALIVE_MIN)), 'busy': busy, 'seen': seen,
        }
        if agent:
            # the server's research note checks this process: a closed agent tab frees the conversation
            listener['pid'] = agent[0]
            listener['host'] = socket.gethostname()
        if reported:
            listener['ideas'] = dict(reported)
        data['listener'] = listener
        save(data)

    agent = agent_process()

    def release():
        """The agent's terminal was closed: frees the conversation so the next message starts a
        new agent, and takes nothing (no one would answer it)."""
        cur = load()
        if cur is not None:
            mine = cur.get('listener') if isinstance(cur.get('listener'), dict) else None
            if mine and mine.get('token') == token:
                cur['listener'] = None
                save(cur)
        sys.exit(0)

    start = time.time()
    me = os.path.abspath(__file__)
    try:
        my_mtime = os.stat(me).st_mtime_ns
    except OSError:
        my_mtime = None
    stamp(data, False)
    beat = time.time()

    def settle():
        """Waits until the file stops changing (a few cards set in a row), then reads it."""
        t0 = time.time()
        last = os.stat(HUB).st_mtime_ns
        quiet = time.time()
        while time.time() - quiet < SETTLE_S and time.time() - t0 < SETTLE_MAX_S:
            time.sleep(0.5)
            try:
                m = os.stat(HUB).st_mtime_ns
            except OSError:
                continue
            if m != last:
                last, quiet = m, time.time()
        return load()

    last_mtime = None
    while True:
        if agent and not still_there(agent):
            release()
        if time.time() - beat > HEARTBEAT_S:
            beat = time.time()
            data = load()
            check(data)
            cur = data.get('listener') if isinstance(data.get('listener'), dict) else None
            if cur and cur.get('token') != token:
                stop(T['taken'])
            stamp(data, False)
        try:
            mtime = os.stat(HUB).st_mtime_ns
        except OSError:
            mtime = None
        if mtime != last_mtime:
            last_mtime = mtime
            data = load()
            chat = check(data)
            cur = data.get('listener') if isinstance(data.get('listener'), dict) else None
            if cur and cur.get('token') != token:
                stop(T['taken'])
            new = pending(chat, seen)
            changes = idea_changes(data, reported)
            if changes and not new:
                data = settle()
                chat = check(data)
                new = pending(chat, seen)
                changes = idea_changes(data, reported)
            if new or changes:
                if new:
                    seen = new[-1].get('id', '')
                for it in changes:
                    reported[str(it['id'])] = it.get('status') or 'new'
                stamp(data, True)
                for m in new:
                    tab = T['tab'].get(m.get('stage') or '')
                    print('%s (%s, %s%s):' % (T['new'], m.get('id', ''), m.get('createdAt', ''), ', ' + tab if tab else ''))
                    print(('[%s] ' % tab if tab else '') + str(m.get('text', '')).strip())
                    if tab:
                        print(T['tabhint'][m['stage']])
                        print(skill_line(T, data, m['stage']))
                    print('---')
                if changes:
                    print(T['ideas'])
                    for it in changes:
                        st = it.get('status') or 'new'
                        where = (', %s %s' % (T['stage'], it.get('stage'))) if it.get('stage') else ''
                        print('- %s: %s (id %s%s)' % (T['status'].get(st, st), str(it.get('text', '')).strip(), it.get('id'), where))
                        for key in ('detail', 'how'):
                            if str(it.get(key) or '').strip():
                                print('  %s: %s' % (T[key], str(it.get(key)).strip()))
                    print(T['apply'])
                    print('---')
                print(T['answer'] if new else T['next'])
                print(command(a, token, seen))
                return
        try:
            if my_mtime is not None and os.stat(me).st_mtime_ns != my_mtime:
                # the plugin was updated: hand over to the new script
                print(T['updated'])
                print(command(a, token, seen))
                return
        except OSError:
            pass
        if time.time() - start > minutes * 60:
            print(T['wait'])
            print(command(a, token, seen))
            return
        time.sleep(POLL_S)


if __name__ == '__main__':
    main()
`
