# DL Version Tracker (Orca 플러그인)

딥러닝 실험의 "아이디어 → 수정 → 실험" 한 바퀴를 **버전**으로 기록하고, 버전마다 신경망 구조·데이터 흐름·
하이퍼파라미터·변경 내용·학습 곡선을 보여줍니다. Claude와 Codex가 작업하며 남긴 기록이 바로 반영됩니다.

## 구성

| 위치 | 하는 일 |
|---|---|
| 오른쪽 사이드바 **DL 실험 기록** 패널 | 버전 타임라인, 선택한 버전 요약, 상태·결과 메모 수정, 프로젝트 설정 |
| 에디터 탭 **DL 실험 대시보드** (`.dlvt/dashboard.dlvt`) | 개요 · 신경망 구조도(이전 버전 대비 추가/변경/제거) · 데이터 흐름 · 버전별 하이퍼파라미터 표 · 학습 지표 차트 |
| 상태 표시줄 | 최신 버전과 상태 (`v004 · 학습 중`), 누르면 대시보드 |
| 프로젝트의 `.dlvt/dlvt.py` | 학습 코드용 라이브러리 + 에이전트용 CLI (표준 라이브러리만 사용) |

## 기록이 쌓이는 방식 (하이브리드)

1. **에이전트**: "기록 시작하기"가 `CLAUDE.md`·`AGENTS.md`에 규칙을 추가합니다(표시된 구역만). Claude·Codex는
   작업 전에 `python .dlvt/dlvt.py list`로 이력을 보고, 코드를 바꾸면 `dlvt.py new`로 아이디어·변경 이유·변경 파일을,
   결과가 나오면 `dlvt.py update`로 상태와 해석을 남깁니다. 자세한 규칙은 `templates/AGENT_GUIDE.md`.
2. **학습 코드**: 한 줄로 실제 모델 구조(torch.fx), 옵티마이저·데이터로더 설정, 지표가 자동 기록됩니다.

   ```python
   import sys; sys.path.insert(0, ".dlvt"); import dlvt
   run = dlvt.log(model, hparams=config, example_input=x_batch,
                  optimizer=optimizer, dataloader=train_loader, loss_fn=criterion)
   for epoch in range(epochs):
       ...
       run.log(epoch=epoch, train_loss=tl, val_acc=acc)
   run.finish(best_val_acc=best)
   ```
3. **git**: 버전을 만들 때 이전 버전 이후의 코드 변경(diff stat, 바뀐 파일)이 자동으로 붙습니다.

기록은 프로젝트의 `.dlvt/versions/v001.json`, `.dlvt/runs/<id>.json`에 평범한 JSON으로 저장되어 git으로 함께 관리할 수 있습니다.

## 데모로 먼저 보기

```bash
python examples/make_demo.py ~/dlvt-demo   # PyTorch 필요(CPU 가능), 약 20초
```

작은 CNN을 실제로 학습시키며 4개 버전(기준 → SE 블록 → 잔차+증강 → 채널 확장)을 남깁니다. 폴더를 Orca에서 열고
패널의 대시보드 버튼을 누르세요.

## 개발

```bash
orca plugin dev load . --approve <fingerprint>   # 처음 한 번 (요청 권한 확인 후)
orca plugin dev reload .                          # 코드 수정 후
orca plugin test . && orca plugin check .
node scripts/embed-assets.mjs                     # python/dlvt.py 또는 templates/ 수정 후 (테스트가 확인)
```

요청 권한: 워커 실행(Node.js), `storage:own`, `workspace:read`(열린 워크스페이스 경로 확인), `workspace:write`(대시보드 파일 열기).

## 제약 (1단계)

- 로컬 워크스페이스만 지원합니다 (SSH·WSL 워크스페이스는 아직).
- torch.fx로 추적되지 않는 모델(조건 분기, 일부 Transformer)은 층을 실행 순서대로 잇습니다. 분기·잔차는 표시되지 않을 수 있습니다.
- 앞으로: 2단계 패널에서 Claude/Codex에 바로 지시 + 에이전트 종료 시 자동 기록, 3단계 두 버전 나란히 비교.
