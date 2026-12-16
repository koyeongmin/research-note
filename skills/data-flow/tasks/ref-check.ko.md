---
title: {agent}에게 참고문헌 확인·정리
tip: {agent}가 연구하며 참고한 문헌이 실제로 있는지 확인하고, 저자·연도·학회와 비어 있는 용도(어디서 무엇에 참고했는지)를 채워요.
---
연구하며 참고한 문헌을 정리해 줘. (1) python .rnote/rnote.py ref --research 로 목록을 봐 줘. (2) 문헌마다 Semantic Scholar·arXiv·DOI로 실제로 있는지 확인하고 python .rnote/rnote.py ref add --title "..." --authors ... --year ... --venue ... --doi ... --arxiv ... --verified 로 서지 정보를 채워 줘(같은 문헌이면 새로 만들지 않고 채워져). 찾을 수 없는 문헌은 지우지 말고 알려 줘. (3) 용도가 빈 문헌은 .rnote/project.rnote 의 설계·아이디어와 버전 기록(python .rnote/rnote.py list, show <id>)에서 그 문헌을 어디서 무엇에 참고했는지 찾아 python .rnote/rnote.py ref use <id> --research --where "<연구 설계 / 아이디어 / v003 등>" --what "<무엇에 참고했는지 한 문장>" 으로 적어 줘. 찾을 수 없으면 비워 둬. (4) 같은 문헌이 두 번 있으면 알려 줘. 연구자가 직접 쓴 메모와 용도는 바꾸지 마. 대화창에는 확인한 수, 찾을 수 없는 문헌, 채운 용도를 짧게 알려 줘.
