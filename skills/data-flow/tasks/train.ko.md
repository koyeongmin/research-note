---
title: {agent}에게 학습 준비·시작 맡기기
tip: {agent}가 실험 설계대로 학습 코드를 확인·수정하고 버전을 남긴 뒤, 짧게 시험해 보고 학습을 시작해요. 학습이 끝날 때까지 기다리지는 않아요.
---
실험 설계(design.flow의 연결도와 각 노드에 정한 내용)대로 학습을 준비하고 시작해 줘. (1) 지금 코드가 설계와 맞는지 확인하고 다른 부분은 고쳐 줘. 학습 코드가 없으면 설계대로 만들어 줘. 학습 코드가 rnote.log로 구조·하이퍼파라미터·지표를 기록하는지도 확인해 줘. (2) 코드나 설정을 바꿨으면 python .rnote/rnote.py new로 버전을 남겨 줘. (3) 아주 짧게(몇 step, 작은 데이터) 돌려서 오류가 없는지 확인해 줘. 이 시험도 python .rnote/rnote.py run --title "짧은 시험" -- <짧게 도는 명령> 으로 돌리고 python .rnote/rnote.py wait <id> --minutes 5 로 결과를 봐 줘. rnote.py run은 연구노트에 정한 실행 환경(도커 이미지 등, project.rnote의 runner)을 그대로 따르니 학습과 같은 환경에서 시험돼. (4) python .rnote/rnote.py run --version <버전> --title "<짧은 제목>" --author {agent} -- <학습 명령> 으로 학습을 시작해 줘. 학습이 끝날 때까지 기다리지 말고, 1~2분 뒤 python .rnote/rnote.py job <id>로 잘 돌고 있는지만 확인해 줘. 대화창에는 바꾼 것, 버전, 실행 id, 학습 명령을 짧게 알려 줘. 설계에 정해지지 않아 정할 수 없는 게 있으면 시작하기 전에 먼저 물어봐 줘.
