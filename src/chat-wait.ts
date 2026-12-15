// .rnote/agent/chat_wait.py: how the design conversation's agent waits for the next message in
// its own terminal. The agent runs it after each answer; it watches .rnote/project.rnote and
// prints the person's new messages as soon as the file has them. So one agent keeps the whole
// conversation in its memory, nothing is typed into a terminal from outside, and it works the same
// when Orca runs on a server and the hub is open on a PC.
//
// While it waits it keeps `listener` in the file fresh, which tells the hub not to start another
// agent. A newer agent for the same conversation takes over (the older one gets STOP), a cleared
// conversation stops it, and after an hour without messages it ends by itself.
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
import sys
import time
from datetime import datetime, timedelta, timezone

HUB = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'project.rnote'))
POLL_S = 2
BUSY_MIN = 20
IDLE_STOP_MIN = 60
ID_RE = re.compile(r'^[A-Za-z0-9_.:-]{1,80}$')

TEXT = {
    'ko': {
        'new': '[연구노트 대화] 사람의 새 메시지',
        'answer': '위 메시지에 답하고, 지난번처럼 .rnote/project.rnote에 반영한 뒤(design.chat에 답 추가, design.flow와 아이디어 갱신) 다시 기다려 주세요:',
        'wait': '[연구노트 대화] 아직 새 메시지가 없어요. 같은 명령을 다시 실행해 계속 기다려 주세요:',
        'stop': '[연구노트 대화] STOP: {why} 더 기다리지 말고 대화를 마쳐 주세요.',
        'reset': '대화가 초기화됐어요.',
        'taken': '다른 에이전트가 이 대화를 이어받았어요.',
        'idle': '한 시간 넘게 새 메시지가 없어요. 다음 메시지가 오면 연구노트가 새로 시작해요.',
        'nofile': '.rnote/project.rnote를 읽지 못했어요.',
    },
    'en': {
        'new': "[Research Note chat] The person's new message",
        'answer': 'Answer it, record it in .rnote/project.rnote as before (your answer in design.chat, design.flow and ideas updated), then wait again:',
        'wait': '[Research Note chat] No new message yet. Run the same command again to keep waiting:',
        'stop': '[Research Note chat] STOP: {why} Do not wait any more; end the conversation.',
        'reset': 'The conversation was cleared.',
        'taken': 'Another agent took over this conversation.',
        'idle': 'No new message for over an hour. The Research Note starts afresh when one comes.',
        'nofile': 'Could not read .rnote/project.rnote.',
    },
}


def now():
    return datetime.now(timezone.utc)


def iso(t):
    return t.isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def parse_time(s):
    try:
        return datetime.fromisoformat(str(s).replace('Z', '+00:00'))
    except ValueError:
        return None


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


def later(chat, x, y):
    """Of two message ids, the one further down the conversation."""
    ids = [m.get('id') for m in chat]
    if x not in ids:
        return y if y in ids else x
    if y not in ids:
        return x
    return x if ids.index(x) >= ids.index(y) else y


def command(a, token, after):
    return 'python3 .rnote/agent/chat_wait.py --chat %s --agent %s --lang %s --token %s --after %s' % (a.chat, a.agent, a.lang, token, after or '-')


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--chat', required=True)
    p.add_argument('--agent', required=True)
    p.add_argument('--lang', choices=['ko', 'en'], default='ko')
    p.add_argument('--token', default='')
    p.add_argument('--after', default='', help="first wait: the person's message the launch answered")
    p.add_argument('--minutes', type=float, default=8)
    a = p.parse_args()
    if a.after == '-':
        a.after = ''
    for v in (a.chat, a.agent) + ((a.token,) if a.token else ()) + ((a.after,) if a.after else ()):
        if not ID_RE.match(v):
            sys.exit('bad argument: %r' % v)
    T = TEXT[a.lang]
    minutes = min(max(a.minutes, 0.01), 9)

    def stop(why):
        print(T['stop'].format(why=why))
        sys.exit(0)

    data = load()
    if data is None:
        stop(T['nofile'])
    chat_id, chat = chat_of(data)
    if chat_id != a.chat:
        stop(T['reset'])
    mine = data.get('listener') if isinstance(data.get('listener'), dict) else None
    if a.token:
        if mine and (mine.get('token') != a.token or mine.get('chat') != a.chat):
            stop(T['taken'])
        token = a.token
        # the agent says what it took last; the file may hold an older copy saved over by a screen
        seen = later(chat, (mine or {}).get('seen', ''), a.after)
    else:
        token = secrets.token_hex(6)
        seen = a.after
    start = time.time()
    data['listener'] = {
        'chat': a.chat, 'agent': a.agent, 'token': token,
        'until': iso(now() + timedelta(minutes=minutes + 2)), 'busy': False, 'seen': seen,
    }
    save(data)

    last_mtime = None
    while True:
        try:
            mtime = os.stat(HUB).st_mtime_ns
        except OSError:
            mtime = None
        if mtime != last_mtime:
            last_mtime = mtime
            data = load()
            if data is None:
                stop(T['nofile'])
            chat_id, chat = chat_of(data)
            if chat_id != a.chat:
                stop(T['reset'])
            cur = data.get('listener') if isinstance(data.get('listener'), dict) else None
            if cur and cur.get('token') != token:
                stop(T['taken'])
            new = pending(chat, seen)
            if new:
                data['listener'] = {
                    'chat': a.chat, 'agent': a.agent, 'token': token,
                    'until': iso(now() + timedelta(minutes=BUSY_MIN)), 'busy': True, 'seen': new[-1].get('id', ''),
                }
                save(data)
                for m in new:
                    print('%s (%s, %s):' % (T['new'], m.get('id', ''), m.get('createdAt', '')))
                    print(str(m.get('text', '')).strip())
                    print('---')
                print(T['answer'])
                print(command(a, token, new[-1].get('id', '')))
                return
        if time.time() - start > minutes * 60:
            last = [parse_time(m.get('createdAt')) for m in chat if m.get('role') == 'me']
            last = [t for t in last if t]
            if last and now() - max(last) > timedelta(minutes=IDLE_STOP_MIN):
                cur = data.get('listener') if isinstance(data.get('listener'), dict) else None
                if cur and cur.get('token') == token:
                    del data['listener']
                    save(data)
                stop(T['idle'])
            print(T['wait'])
            print(command(a, token, seen))
            return
        time.sleep(POLL_S)


if __name__ == '__main__':
    main()
`
