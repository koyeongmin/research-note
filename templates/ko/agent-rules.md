<!-- rnote:start (연구노트가 관리하는 구역입니다) -->
## 실험 버전 기록 (연구노트)

이 프로젝트는 실험 이력을 `.rnote/`에 버전별로 기록한다.

- 작업 전에 `python .rnote/rnote.py list`로 지난 시도와 결과를 확인한다.
- 버전은 초안으로 열리고 학습을 시작하면 확정된다. 요청받은 변경은 학습을 시작할 때까지 모두 열린 초안(`python .rnote/rnote.py draft --show`)에 넣는다. 버전은 있는데 열린 초안이 없으면, 사람이 새 실험이나 코드 변경을 요청했을 때 코드를 고치기 전에 `python .rnote/rnote.py draft --title "..."`로 초안을 직접 연다(사람이 "새 버전 개발"로 열 수도 있다). 요청이 분명하지 않으면 먼저 묻는다. 초안을 버리는 일은 사람이 한다. 버전이 하나도 없으면 초안 없이 코드를 바로 준비한다(첫 학습을 시작하면 v001이 생긴다).
- 사람도 연구노트에서 초안을 직접 고친다(데이터 흐름 연결도, 하이퍼파라미터, 제목, 아이디어). 코드를 고치기 전에 `python .rnote/rnote.py draft --diff`로 그 내용을 읽고 코드를 맞춘다.
- 초안의 데이터 흐름 연결도는 코드와 같아야 한다. 코드를 바꾸면 `python .rnote/rnote.py flow --node '<JSON>'`으로 초안의 연결도 노드를 실제 코드가 하는 일로 고쳐 적는다(실험 설계 탭의 design.flow가 아니라). 사람이 고친 "반영 전" 노드도 코드에 넣은 뒤 이렇게 고쳐 적는다.
- 초안의 개요를 늘 최신으로 적는다. 대화에서 무엇을 해 볼지 정해지면 바로, 그리고 고칠 때마다 `python .rnote/rnote.py update <초안> --title "..." --idea "..." --summary "..." --change "파일: 무엇"`으로 적는다 (`--author`에는 자신의 이름).
- 학습은 사람이 대화에서 시작해 달라고 했을 때만 `python .rnote/rnote.py run --title "..." -- python train.py ...`로 시작한다. 요청받지 않았으면 `prepare`(같은 형식)로 준비하고(연구노트의 학습 시작 칸에 채워진다) 시작할지 묻는다. 짧은 시험은 `rnote.py run --trial ...`(버전에 붙지 않고 확정하지 않음). 실행이 끝날 때까지 붙잡고 기다리지 말고 `python .rnote/rnote.py job <id>`로 확인한다.
- 하이퍼파라미터는 config 파일 하나(예: `configs/train.yaml`)에 모으고 학습 코드가 그 파일을 읽게 한 뒤 `python .rnote/rnote.py config <경로>`로 등록한다. 사람이 연구노트에서 값을 보고 고친다.
- 실험 결과가 나오면 `python .rnote/rnote.py update <버전> --status ... --result ...`로 같은 버전을 갱신한다.
- 연구 중에 논문·자료를 참고했으면 `python .rnote/rnote.py ref add --title "..." --url "..." --research --where "<어디서>" --what "<무엇에>"`로 남긴다(확인한 문헌만). 논문은 `.rnote/PAPER_GUIDE.md`를 따라 올라온 LaTeX 양식에 맞춰 쓴다.
- 연구노트가 여러 개일 수 있다(논문마다 하나, `.rnote/notes.json`에 폴더 목록). 폴더에 있는 노트는 그 폴더가 하나의 프로젝트다: 그 노트의 일은 그 폴더 안에서 하고(`cd <폴더>` 뒤 `python .rnote/rnote.py ...`), 다른 노트의 폴더는 건드리지 않는다.
- 자세한 규칙과 예시: `.rnote/AGENT_GUIDE.md`
<!-- rnote:end -->
