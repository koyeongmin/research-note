---
title: {agent}와 논문 구성 잡기
tip: {agent}가 설계·실험 기록·결과 분석을 읽고 논문의 주장, 기여와 근거, 섹션별 개요를 잡아 논문 구성에 적어요. 본문은 아직 쓰지 않아요.
---
논문의 구성을 잡아 줘. 본문은 아직 쓰지 마. (1) .rnote/PAPER_GUIDE.md 를 읽고 따라 줘. (2) python .rnote/rnote.py paper 로 양식·학회·언어·학회 규칙을 보고, python .rnote/rnote.py analysis, list, show <id>, ref 로 설계, 버전별 결과와 해석, 참고한 문헌을 확인해 줘. 양식이 올라와 있으면 python .rnote/rnote.py paper --setup 으로 풀고 메인 파일과 안내를 읽어 줘. (3) 논문의 주장 하나와 기여 2~4개를 정하고, 기여마다 근거가 되는 버전·표·그림을 짝지어 줘. 근거가 모자라면 어떤 실험이 더 필요한지 적어 줘. (4) python .rnote/rnote.py paper --plan - 로 구성(제목 후보, 주장, 기여와 근거, 그림·표 계획, 더 필요한 실험)을 적어 줘. (5) 섹션마다 python .rnote/rnote.py paper --section '{"id": "...", "title": "...", "status": "outline", "note": "이 섹션이 말할 것, 문단별 메시지, 쓸 근거"}' 로 개요를 남겨 줘. 양식에 정해진 섹션이 있으면 그 구성을 따라 줘. 대화창에는 주장과 기여, 더 필요한 실험을 짧게 알려 주고, 구성을 확인해 달라고 해 줘.
