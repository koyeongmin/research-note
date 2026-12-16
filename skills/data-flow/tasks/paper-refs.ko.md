---
title: {agent}에게 논문 인용 정리
tip: {agent}가 논문에서 인용한 문헌을 참고문헌 탭에 맞추고, 비어 있는 용도(어느 섹션에서 무엇을 위해 인용했는지)를 채워요.
---
논문에서 인용한 문헌을 정리해 줘. 논문 글은 고치지 마. (1) python .rnote/rnote.py paper --refs 로 논문 폴더의 \cite를 참고문헌 탭에 맞춰 줘. .bib에 없는 키, 용도가 빈 인용이 나와. (2) 용도가 빈 인용마다 그 문장을 읽고 python .rnote/rnote.py ref use <키> --paper --where "<섹션>" --what "<무엇을 위해 인용했는지 한 문장>" 으로 적어 줘. (3) 제목·저자·연도·학회가 비어 있거나 확인되지 않은 문헌은 python .rnote/rnote.py cite "<제목 또는 DOI>" 로 확인해 python .rnote/rnote.py ref add --key <키> --authors ... --year ... --venue ... --verified 로 채워 줘. 찾을 수 없는 문헌은 표시하지 말고 알려 줘. (4) .bib에 없는 키가 있으면 확인한 정보로 .bib 항목을 만들어도 되는지 물어봐 줘. 대화창에는 채운 용도의 수, 확인하지 못한 문헌을 짧게 알려 줘.
