<!-- rnote:start (연구노트가 관리하는 구역입니다) -->
## 실험 버전 기록 (연구노트)

이 프로젝트는 실험 이력을 `.rnote/`에 버전별로 기록한다.

- 작업 전에 `python .rnote/rnote.py list`로 지난 시도와 결과를 확인한다.
- 모델 구조, 데이터 처리, 학습 코드, 하이퍼파라미터를 바꾸는 작업을 마치면 `python .rnote/rnote.py new ...`로 버전을 남긴다 (`--author`에는 자신의 이름).
- 학습처럼 오래 걸리는 실행은 `python .rnote/rnote.py run --version <버전> --title "..." -- python train.py ...`로 시작한다 (따로 돌아가서 에이전트가 끝나도 계속된다). 끝날 때까지 붙잡고 기다리지 말고 `python .rnote/rnote.py job <id>`로 확인한다.
- 하이퍼파라미터는 config 파일 하나(예: `configs/train.yaml`)에 모으고 학습 코드가 그 파일을 읽게 한 뒤 `python .rnote/rnote.py config <경로>`로 등록한다. 사람이 연구노트에서 값을 보고 고친다.
- 실험 결과가 나오면 `python .rnote/rnote.py update <버전> --status ... --result ...`로 같은 버전을 갱신한다.
- 자세한 규칙과 예시: `.rnote/AGENT_GUIDE.md`
<!-- rnote:end -->
