<!-- rnote:start (연구노트가 관리하는 구역입니다) -->
## 실험 버전 기록 (연구노트)

이 프로젝트는 실험 이력을 `.rnote/`에 버전별로 기록한다.

- 작업 전에 `python .rnote/rnote.py list`로 지난 시도와 결과를 확인한다.
- 버전은 초안으로 열리고 학습을 시작하면 확정된다. 새 버전은 사람이 연구노트의 "새 버전 개발"로 연다. 에이전트는 `rnote.py new`로 버전을 만들지 않고, 열린 초안(`python .rnote/rnote.py draft --show`)에서 코드를 고친다. 초안이 없으면 사람에게 묻고 `rnote.py draft`로 연다.
- 초안의 개요를 늘 최신으로 적는다. 대화에서 무엇을 해 볼지 정해지면 바로, 그리고 고칠 때마다 `python .rnote/rnote.py update <초안> --title "..." --idea "..." --summary "..." --change "파일: 무엇"`으로 적는다 (`--author`에는 자신의 이름).
- 학습은 직접 시작하지 않는다. `python .rnote/rnote.py prepare --title "..." -- python train.py ...`로 준비하면(연구노트의 학습 시작 칸에 채워진다) 사람이 설정을 확인하고 시작한다. 사람이 그 실행을 시작하라고 분명히 말했을 때만 `rnote.py run`으로 시작한다. 짧은 시험은 `rnote.py run --trial ...`(버전에 붙지 않고 확정하지 않음). 실행이 끝날 때까지 붙잡고 기다리지 말고 `python .rnote/rnote.py job <id>`로 확인한다.
- 하이퍼파라미터는 config 파일 하나(예: `configs/train.yaml`)에 모으고 학습 코드가 그 파일을 읽게 한 뒤 `python .rnote/rnote.py config <경로>`로 등록한다. 사람이 연구노트에서 값을 보고 고친다.
- 실험 결과가 나오면 `python .rnote/rnote.py update <버전> --status ... --result ...`로 같은 버전을 갱신한다.
- 자세한 규칙과 예시: `.rnote/AGENT_GUIDE.md`
<!-- rnote:end -->
