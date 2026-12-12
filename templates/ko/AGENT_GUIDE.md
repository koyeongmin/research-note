# 실험 버전 기록 규칙 (연구노트)

이 프로젝트는 "아이디어 → 수정 → 실험" 한 바퀴를 **버전** 하나로 `.rnote/versions/`에 기록한다.
사람이 나중에 "몇 번째 시도에서 무엇을 왜 바꿨고 결과가 어땠는지"를 볼 수 있도록, 에이전트는
아래 규칙을 지킨다. 명령은 프로젝트 루트에서 실행한다 (`python` 대신 `python3`를 써도 된다).

## 작업을 시작할 때

```bash
python .rnote/rnote.py list          # 버전별 한 줄 요약 (상태, 지표, 하이퍼파라미터 변화)
python .rnote/rnote.py show          # 최신 버전 상세 (show v003 으로 특정 버전)
```

이전에 실패한 시도를 반복하지 않도록 이력을 먼저 확인한다.

## 모델·데이터·학습 코드·하이퍼파라미터를 바꿨을 때

작업을 끝내기 전에 **새 버전**을 만든다. 한 요청에서 여러 파일을 고쳐도 하나의 의도면 버전 하나다.

```bash
python .rnote/rnote.py new --author claude \
  --title "짧은 제목 (예: SE 블록 추가)" \
  --idea "왜 이 변경을 시도하는가: 가설/동기" \
  --summary "무엇을 바꿨는가: 한두 문장" \
  --change "model.py: layer1 뒤에 SEBlock 추가" \
  --change "train.py: lr 1e-3 → 3e-4" \
  --hparam lr=0.0003 --hparam batch_size=64 \
  --flow "CIFAR-10 로드: 50k/10k" --flow "증강: RandomCrop(32,4) + HFlip" \
  --flow "모델: ResNet18-SE" --flow "손실: CrossEntropy + label smoothing 0.1"
```

- `--author`는 자신의 이름(`claude`, `codex` 등)으로 쓴다.
- `--hparam`은 **바뀐 값만** 줘도 된다 (나머지는 부모 버전에서 이어받는다). 값은 JSON으로 해석된다.
- `--flow`는 데이터가 지나가는 단계를 순서대로 적는다. 데이터 흐름이 바뀌지 않았으면 생략한다 (부모 것을 이어받는다).
- 학습 코드가 `rnote.log(...)`를 부르면 실제 신경망 구조·하이퍼파라미터·지표는 실행 시 자동 기록된다.
  학습 스크립트에 아직 없다면 추가한다:

  ```python
  import sys; sys.path.insert(0, ".rnote"); import rnote
  run = rnote.log(model, hparams=config, example_input=sample_batch_x,
                 optimizer=optimizer, dataloader=train_loader, loss_fn=criterion)
  for epoch in range(epochs):
      ...
      run.log(epoch=epoch, train_loss=train_loss, val_loss=val_loss, val_acc=val_acc)
  run.finish(best_val_acc=best)
  ```

- 학습 코드 없이 구조만 설계한 경우에는 구조를 직접 적을 수 있다:
  `--json '{"architecture": {"source": "agent", "nodes": [{"id": "conv1", "kind": "module", "type": "Conv2d", "label": "conv1", "params": 0, "detail": "3→64, k7 s2", "group": "stem"}], "edges": [["input", "conv1"]]}}'`

## 실험 결과가 나왔을 때

같은 버전을 갱신한다. 새 버전을 만들지 않는다.

```bash
python .rnote/rnote.py update v003 --status failed \
  --result "val_acc 0.81로 v002(0.84)보다 낮음. SE 블록이 작은 데이터셋에서 과적합하는 듯. 다음: dropout 추가" \
  --metric val_acc=0.81
```

- `--status`: `draft`(코드만 바뀜) · `running`(학습 중) · `success`(개선/목표 달성) · `failed`(악화/동작 안 함) · `abandoned`(중단)
- `--result`에는 결과 해석과 다음에 해볼 것을 적는다. 사람이 가장 많이 다시 읽는 칸이다.

## 하지 말 것

- `.rnote/versions/*.json`, `.rnote/runs/*.json`을 지우거나 과거 버전을 덮어쓰지 않는다.
- 버그 수정·리팩터링처럼 실험 의도가 없는 작은 변경은 새 버전 대신 최신 버전에 `update --change ...`로 덧붙인다.
