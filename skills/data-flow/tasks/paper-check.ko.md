---
title: {agent}에게 주장·인용 점검
tip: {agent}가 논문의 주장마다 기록에 근거가 있는지, 숫자가 기록과 맞는지, 인용이 실제로 있는 문헌인지 점검해 고칠 곳을 알려 줘요.
---
논문을 점검해 줘. 글은 고치지 말고 고칠 곳만 알려 줘. (1) 논문 작성 탭의 스킬을 python .rnote/rnote.py skill paper 로 읽어 줘. (2) 주장-근거: 논문의 주장(초록, 서론의 기여, 실험 결과 문장)마다 python .rnote/rnote.py analysis/show/runs 의 기록에서 근거를 찾아 줘. 숫자가 기록과 다른 곳, 근거가 없는 주장, 근거보다 센 표현(차이가 seed 표준편차 안인데 개선이라고 쓴 것, 검정 없는 significantly 등)을 찾아 줘. (3) 인용: python .rnote/rnote.py paper --refs 로 인용을 맞추고, .bib의 문헌마다 python .rnote/rnote.py cite "<제목 또는 DOI>" 로 제목·저자·연도·학회가 맞는지 확인해 줘. 학회·저널에 출판된 문헌을 arXiv로 인용한 곳(cite --check 가 보여 줘), 남은 [CITATION NEEDED]도 알려 줘. 맞으면 python .rnote/rnote.py ref use <키> --paper --verified 로 표시하고, 틀린 정보는 고쳐 달라고 알려 줘. 찾을 수 없는 문헌은 꼭 알려 줘. 인용한 문장이 그 문헌의 내용과 맞는지도 봐 줘. (4) 양식·학회 규칙: python .rnote/rnote.py paper --compile 후 출력되는 분량(최대 페이지에 드는 쪽수, 섹션마다 목표와 실제 쪽수)과 익명성, 필수 섹션, 체크리스트를 확인해 줘. 최대 페이지를 넘었으면 가장 심각한 문제로 알리고 어디를 줄일지 제안해 줘. 대화창에는 심각한 순서로 고칠 곳 목록(위치, 문제, 근거, 고칠 방향)을 알려 줘.
