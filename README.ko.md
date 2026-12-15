# 연구노트 (Orca 플러그인)

[English](README.md) · **한국어**

Orca 프로젝트마다 **연구 허브**를 만들어 실험 설계 → 실험 → 결과 분석 → 논문 작성을 한곳에서 관리하는 것이 목표예요.
지금은 Claude·Codex와 함께하는 **실험 설계**(아이디어 회의, 가설, 계획, 참고자료)와, 연구의 "아이디어 → 수정 → 실험"
한 바퀴를 **버전**으로 기록해 신경망 구조·데이터 흐름·하이퍼파라미터·변경 내용·학습 곡선을 보여주는 **실험 기록**이 있어요.
화면은 한국어와 영어를 지원하고, 패널과 대시보드 오른쪽 위 버튼으로 바꿀 수 있어요.

## 설치

Orca **Settings → Plugins**의 설치 칸에 저장소 주소를 넣으세요.

```
https://github.com/koyeongmin/research-note
```

명령줄로는 `orca plugin install koyeongmin/research-note` 입니다. Windows에서는 [Git](https://git-scm.com/download/win)이
설치되어 있어야 해요. 요청 권한은 워커 실행(Node.js), `storage:own`, `workspace:read`(열린 워크스페이스 확인),
`workspace:write`(연구노트·대시보드 파일 열기), `terminal:send`·`terminal:read`(원격 프로젝트에 연구노트 파일을 만들 때 잠깐 여는 터미널),
`agent:launch`(Claude·Codex에게 요청)입니다.

## 구성

| 위치 | 하는 일 |
|---|---|
| 에디터 탭 **연구노트** (`.rnote/project.rnote`) | 프로젝트의 연구 허브. 단계 탭: 실험 설계 · 실험 · 결과 분석(예정) · 논문 작성(예정) |
| 오른쪽 사이드바 **연구노트** 패널 | 버전 타임라인, 선택한 버전 요약, 상태·결과 메모 수정, 프로젝트 설정, 언어 전환 |
| 에디터 탭 **연구노트 대시보드** (`.rnote/dashboard.rnote`) | 개요 · 신경망 구조도(이전 버전 대비 추가/변경/제거) · 데이터 흐름 · 버전별 하이퍼파라미터 표 · 학습 지표 차트 |
| 상태 표시줄 | 최신 버전과 상태 (`v004 · 학습 중`), 누르면 연구노트 |
| 프로젝트의 `.rnote/rnote.py` | 학습 코드용 라이브러리 + 에이전트용 CLI (표준 라이브러리만 사용) |

## 연구노트 열기 (실험 설계)

패널의 **연구노트 열기**, 상태 표시줄의 **연구노트**, 또는 명령 팔레트의 "연구노트: 열기"를 누르세요.

- 처음 여는 프로젝트에는 `.rnote/project.rnote`를 만들고 **새 연구 시작** 화면을 보여줘요. 떠오르는 생각을 적고
  **Claude와 대화로 시작**을 누르면 실험 설계 대화가 시작돼요. 이미 있으면 그 내용을 그대로 열어요. 프로젝트마다 따로 저장돼요.
- 시작 화면에서 **가제**도 적을 수 있어요(선택). 비워 두면 첫 대화 때 AI가 제목 후보를 함께 제안하고, 위쪽의
  **AI로 제목 제안**으로 언제든 다시 받을 수 있어요. 후보를 누르면 제목이 돼요.

실험 설계는 두 화면으로 나뉘어요.

- **AI와 대화**: 아이디어에서 시작해 AI와 대화하며 설계를 구체화해요. 기본 스킬은 **데이터 흐름 설계**예요.
  AI가 문제 정의 → 데이터셋 → 전처리·증강 → 모델 구조 → 손실 함수 → 학습 → 후처리·추론 → 평가 순서로,
  한 번에 1~3개씩 선택지와 함께 질문해요. 단계마다 무엇이 들어오고 나가는지(텐서 모양, 형식)도 확인해요.
  오른쪽에는 정리 현황과 **아이디어 카드**(채택·보류·폐기)가 있어요. 대화에서 나온 새 방향은 AI가 카드로 올려요.
- **설계 정리**: 대화에서 정해진 내용이 단계별 대시보드로 자동 정리돼요. 위쪽 흐름도에서는 단계 사이 화살표에
  넘어가는 데이터가 표시돼요. 단계 카드마다 요약, 결정·설정, 열린 질문, 다음 단계로 넘기는 데이터, 상태(아직·논의 중·결정됨)가 있고
  직접 고쳐도 돼요. **대화로 이어가기**를 누르면 그 단계의 열린 질문으로 대화를 이어가요. **대화로 다시 정리**는 대화 전체를 다시 읽고 정리해요.
- 대화는 첫 메시지에서만 Claude Code나 Codex를 새로 실행하고, 그다음 메시지는 실행 중인 그 터미널에 이어서 보내요.
  AI가 이미 종료돼 셸만 남아 있으면 새로 실행해요. 보내는 문장은 셸에 들어가도 명령으로 실행되지 않게 특수문자를 바꿔서 보내요.
  AI는 답과 정리를 `.rnote/project.rnote`에 직접 써요.
- 이전 버전에서 쓴 설계 항목(연구 질문, 가설 등)은 설계 정리 아래 **이전 방식의 설계 항목**에 남아 있고,
  **대화로 다시 정리**를 누르면 흐름에 반영돼요.

### 스킬 바꾸기

**스킬 변경**을 누르고 스킬 파일(`.md`, 또는 `SKILL.md`가 든 `.zip`)을 끌어다 놓으면, AI가 대화하는 방식과
설계 정리의 단계가 그 스킬에 맞게 바뀌어요. 다른 사람이 만든 연구용 스킬(`SKILL.md`)도 그대로 쓸 수 있어요.
스킬은 연구노트 파일에 함께 저장돼서 다른 컴퓨터와 서버에서도 같은 스킬을 써요. **기본 스킬로 되돌리기**도 있어요.

스킬 형식은 맨 위에 선택적인 머리말이 있는 Markdown이에요. `sections`를 적으면 설계 정리가 그 단계로 바뀌고,
없으면 AI가 스킬에 맞는 단계를 정해요. 예시는 [`skills/data-flow/SKILL.ko.md`](skills/data-flow/SKILL.ko.md)이고,
스킬 패널의 **기본 스킬 파일 받기**로도 받을 수 있어요.

```markdown
---
name: my-skill
title: 화면에 보일 이름
description: 한 줄 설명
sections:
  - id: data
    title: 데이터셋
    hint: 이 단계에서 정할 것
---
AI에게 줄 지시 (대화 방식, 정리 방식)…
```

지금은 실험 설계 단계에서만 스킬을 바꿀 수 있어요. 실험, 결과 분석, 논문 작성 단계는 만들 때 같은 방식으로 바꿀 수 있게 할 예정이에요.

### 그 밖에

- **초기화**: 대화 칸의 **대화 비우기**(설계 정리와 아이디어는 남음), 아이디어 칸의 **아이디어 비우기**,
  설계 정리 위쪽의 **설계 초기화**(대화·정리·아이디어·참고자료를 지우고 시작 화면으로, 제목과 스킬은 유지).
  한 번 더 확인한 뒤 지우고, 바로 **되돌리기**할 수 있어요.
- **모델·추론 수준 고르기**: 맡길 AI 옆의 ⚙ 버튼에서 모델(예: Opus 5.5, Fable, GPT-6.2-Sol, 직접 입력)과 추론 수준(낮음~최대)을 고를 수 있어요.
  기본값은 Claude Code·Codex에 설정된 대로 쓰고, 고른 값은 이 화면에서 시작하는 요청에만 적용돼요(Claude Code는 `ANTHROPIC_MODEL`·`CLAUDE_CODE_EFFORT_LEVEL`,
  Codex는 `-m`·`-c model_reasoning_effort`). Codex 모델 목록은 Codex가 저장해 둔 목록(서버 도우미가 있으면 서버의 목록)을 따라요.
- 화면에서 고친 내용은 **Ctrl+S(⌘S)** 로 저장돼요. 파일은 사람이 읽기 쉬운 JSON이라 git으로 관리해도 좋아요.

## 서버에서 쓰기 (PC에서 원격 Orca 서버에 접속할 때)

GPU 서버에 Orca를 두고 PC의 Orca로 접속해 쓰는 경우예요. 이때 PC의 플러그인은 Orca의 제약으로 서버 프로젝트에
파일을 만들거나 Claude·Codex를 실행할 수 없어요. 그래서 다음처럼 동작해요.

1. **PC**: 평소처럼 Settings → Plugins에서 설치해요. 화면(연구노트, 대시보드, 패널)은 PC 쪽 플러그인이 그려요.
2. **서버(선택, 추천)**: 서버 터미널에서 한 번 실행하고, 출력된 `--approve` 명령으로 승인해요.

   ```bash
   orca plugin install koyeongmin/research-note
   ```

   서버 쪽 플러그인은 **서버 도우미**로 동작해요. 각 프로젝트의 `.rnote/project.rnote`를 지켜보다가, PC 화면에서 AI 버튼으로
   넣은 요청이 저장되면(Ctrl+S, 또는 Orca 설정의 자동 저장) 서버에서 Claude·Codex를 실행해요. 실행된 터미널은 PC 화면에서도
   보여요. 연결되면 연구노트 위쪽에 "서버 도우미 연결됨"이 표시돼요.
3. **새 프로젝트에서 처음 한 번**: 연구노트를 열었는데 비어 있거나 안 보이면, 패널에 안내되는 한 줄 명령을 그 프로젝트
   터미널에서 실행하고 "만든 뒤 열기"를 눌러요. 이미 연구노트가 있는 프로젝트는 다른 컴퓨터(노트북, 집 PC)에서도 바로 열려요.
   내용은 서버의 `.rnote/project.rnote`에 있으니 어느 컴퓨터에서든 이어서 쓸 수 있어요. 명령은 기존 파일을 절대 덮어쓰지 않아요.

서버 도우미가 없어도 모든 기능을 쓸 수 있어요. AI 요청은 요청문을 복사해 Claude·Codex 터미널에 붙여넣으면 돼요.
업데이트할 때는 PC와 서버 양쪽에서 업데이트해 주세요(서버: `orca plugin update`). 버전이 달라도 동작하도록 만들어져 있어요.

보안: 파일에 적힌 요청은 **최근 10분 안에 만들어지고** 서버 도우미의 **일회용 확인값**을 가진 것만 실행돼요. 그래서 git으로
들어온 남의 요청이나 오래된 요청은 실행되지 않아요. 에이전트는 평소의 권한 설정 그대로 Orca 터미널에서 실행돼요.

## 프로젝트에서 기록 시작하기

- **이 컴퓨터의 프로젝트**: 패널에서 **기록 시작하기**를 누르세요.
- **다른 컴퓨터(서버)의 프로젝트** (원격 Orca 서버에 붙어 있을 때): 서버 터미널의 프로젝트 폴더에서 한 번 실행하세요.

  ```bash
  git clone https://github.com/koyeongmin/research-note ~/research-note   # 한 번만
  python3 ~/research-note/python/rnote.py install . --lang ko
  ```

둘 다 `.rnote/` 폴더, 에이전트 안내문, `CLAUDE.md`·`AGENTS.md` 규칙(표시된 구역만), 대시보드 파일을 만들어요.
안내문과 규칙은 고른 언어(`--lang ko|en`, 패널에서는 지금 화면 언어)로 들어가요. 예전 이름(DL Version Tracker)의
`.dlvt/` 폴더가 있으면 기록을 그대로 두고 `.rnote/`로 옮겨요.

## 기록이 쌓이는 방식 (하이브리드)

1. **에이전트**: Claude·Codex는 작업 전에 `python .rnote/rnote.py list`로 이력을 보고, 코드를 바꾸면 `rnote.py new`로
   아이디어·변경 이유·변경 파일을, 결과가 나오면 `rnote.py update`로 상태와 해석을 남깁니다.
   자세한 규칙: [`templates/ko/AGENT_GUIDE.md`](templates/ko/AGENT_GUIDE.md)
2. **학습 코드**: 한 줄로 실제 모델 구조(torch.fx), 옵티마이저·데이터로더 설정, 지표가 자동 기록됩니다.

   ```python
   import sys; sys.path.insert(0, ".rnote"); import rnote
   run = rnote.log(model, hparams=config, example_input=x_batch,
                   optimizer=optimizer, dataloader=train_loader, loss_fn=criterion)
   for epoch in range(epochs):
       ...
       run.log(epoch=epoch, train_loss=tl, val_acc=acc)
   run.finish(best_val_acc=best)
   ```
3. **git**: 버전을 만들 때 이전 버전 이후의 코드 변경(diff stat, 바뀐 파일)이 자동으로 붙습니다.

기록은 `.rnote/versions/v001.json`, `.rnote/runs/<id>.json`에 평범한 JSON으로 저장되어 git으로 함께 관리할 수 있어요.
`dashboard.rnote`는 기록에서 다시 만들어지는 파일이라 `.rnote/.gitignore`로 제외돼요.

## 데모

```bash
python examples/make_demo.py ~/rnote-demo   # PyTorch 필요(CPU 가능), 약 20초
```

작은 CNN을 실제로 학습시키며 4개 버전(기준 → SE 블록 → 잔차+증강 → 채널 확장)을 남깁니다.

## 개발

```bash
orca plugin dev load . --approve <fingerprint>   # 처음 한 번 (요청 권한 확인 후)
orca plugin test . && orca plugin check .
node scripts/embed-assets.mjs                     # python/rnote.py 또는 templates/ 수정 후 (테스트가 확인)
```

화면 문구는 모두 [`src/i18n.ts`](src/i18n.ts)에 한국어·영어로 함께 넣어요. 한쪽만 있으면 타입 검사와 테스트가 실패해요.

## 제약

- torch.fx로 추적되지 않는 모델(조건 분기, 일부 Transformer)은 층을 실행 순서대로 잇습니다. 분기·잔차는 표시되지 않을 수 있어요.
- 원격 프로젝트는 대시보드를 통해 보기만 할 수 있어요. 상태·결과 수정은 서버의 `rnote.py update`로 해요.
- 결과 분석·논문 작성 단계는 아직 준비 중이에요.
