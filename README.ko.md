# 연구노트 (Orca 플러그인)

[English](README.md) · **한국어**

연구의 "아이디어 → 수정 → 실험" 한 바퀴를 **버전**으로 기록하고, 버전마다 신경망 구조·데이터 흐름·
하이퍼파라미터·변경 내용·학습 곡선을 보여줍니다. Claude와 Codex가 작업하며 남긴 기록이 바로 반영됩니다.
화면은 한국어와 영어를 지원하고, 패널과 대시보드 오른쪽 위 버튼으로 바꿀 수 있어요.

## 설치

Orca **Settings → Plugins**의 설치 칸에 저장소 주소를 넣으세요.

```
https://github.com/koyeongmin/research-note
```

명령줄로는 `orca plugin install koyeongmin/research-note` 입니다. Windows에서는 [Git](https://git-scm.com/download/win)이
설치되어 있어야 해요. 요청 권한은 워커 실행(Node.js), `storage:own`, `workspace:read`(열린 워크스페이스 확인),
`workspace:write`(대시보드 파일 열기)입니다.

## 구성

| 위치 | 하는 일 |
|---|---|
| 오른쪽 사이드바 **연구노트** 패널 | 버전 타임라인, 선택한 버전 요약, 상태·결과 메모 수정, 프로젝트 설정, 언어 전환 |
| 에디터 탭 **연구노트 대시보드** (`.rnote/dashboard.rnote`) | 개요 · 신경망 구조도(이전 버전 대비 추가/변경/제거) · 데이터 흐름 · 버전별 하이퍼파라미터 표 · 학습 지표 차트 |
| 상태 표시줄 | 최신 버전과 상태 (`v004 · 학습 중`), 누르면 대시보드 |
| 프로젝트의 `.rnote/rnote.py` | 학습 코드용 라이브러리 + 에이전트용 CLI (표준 라이브러리만 사용) |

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
