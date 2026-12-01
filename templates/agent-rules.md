<!-- dlvt:start (DL Version Tracker가 관리하는 구역입니다) -->
## 실험 버전 기록 (DL Version Tracker)

이 프로젝트는 실험 이력을 `.dlvt/`에 버전별로 기록한다.

- 작업 전에 `python .dlvt/dlvt.py list`로 지난 시도와 결과를 확인한다.
- 모델 구조, 데이터 처리, 학습 코드, 하이퍼파라미터를 바꾸는 작업을 마치면 `python .dlvt/dlvt.py new ...`로 버전을 남긴다 (`--author`에는 자신의 이름).
- 실험 결과가 나오면 `python .dlvt/dlvt.py update <버전> --status ... --result ...`로 같은 버전을 갱신한다.
- 자세한 규칙과 예시: `.dlvt/AGENT_GUIDE.md`
<!-- dlvt:end -->
