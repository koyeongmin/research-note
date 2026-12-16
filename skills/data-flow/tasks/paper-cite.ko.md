---
title: {agent}에게 인용 채우기
tip: {agent}가 본문에 남은 [CITATION NEEDED]마다 알맞은 문헌을 찾아 인용하고, arXiv로 적힌 문헌 중 학회·저널에 출판된 것은 출판본 형식으로 바꾼 뒤 PDF를 다시 만들어요.
---
논문의 인용을 채우고 바로잡아 줘. (1) 논문 작성 탭의 스킬(python .rnote/rnote.py skill paper)에서 인용 부분을 읽고, python .rnote/rnote.py paper --check 로 남은 [CITATION NEEDED], .bib에 없는 키, arXiv로 인용한 문헌을 확인해 줘. (2) [CITATION NEEDED]마다 그 문장을 읽고 무엇을 뒷받침해야 하는지 정한 뒤 python .rnote/rnote.py cite "<제목 또는 찾을 내용>" 으로 찾아 줘. 그 문장을 실제로 뒷받침하는 문헌이면 cite "<정확한 제목 또는 DOI>" --add 로 넣고 표시를 \cite{<키>}로 바꿔 줘. 맞는 문헌이 없으면 표시를 남겨 두고, 인용이 필요 없는 표현으로 고칠지 대화창에서 물어봐 줘. 문헌이 말하지 않은 내용을 그 문헌으로 뒷받침하지 마. (3) python .rnote/rnote.py cite --fix 로 출판본이 있는 arXiv 문헌을 학회·저널 형식으로 바꿔 줘(키는 그대로). (4) .bib에 없는 키는 cite "<제목>" --add --key <키> 로 채워 줘. (5) python .rnote/rnote.py paper --refs 로 인용을 참고문헌 탭에 맞추고, 새 인용의 용도를 python .rnote/rnote.py ref use <키> --paper --where "<섹션>" --what "<무엇을 위해 인용했는지>" 로 적어 줘. (6) python .rnote/rnote.py paper --compile 로 PDF를 다시 만들어 줘. 대화창에는 채운 인용, 출판본으로 바꾼 문헌, 남은 표시와 그 이유를 짧게 알려 줘.
