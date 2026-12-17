---
title: {agent}에게 논문용 그림·표 맡기기
tip: {agent}가 결과와 초안 구성을 보고, 주장마다 근거가 될 그림·표를 학습 기록에서 만들어 논문 섹션에 넣어요.
---
논문에 쓸 그림과 표를 학습 기록에서 만들어 줘. 코드와 버전은 바꾸지 마. (1) python .rnote/rnote.py analysis 와 paper 로 결과, 가설 판정, 초안 구성(섹션마다 꼭 넣을 내용)을 확인하고, python .rnote/rnote.py artifacts 로 이미 만든 결과물을 봐 줘. (2) 주장마다 근거가 될 결과물을 골라 만들어 줘: 주 결과표(python .rnote/rnote.py table results --versions v008,v010 --metric <지표>), 가설을 가르는 비교(figure compare 나 table results 를 대조 버전들로), 학습 곡선(figure curves --metric <지표>), 예측 샘플(figure samples --name <run.log_image 이름>), 부록의 하이퍼파라미터 표(table hparams). --title 로 무엇을 보이는지 짧게 적어 줘. 같은 것을 또 만들지 말고, 갱신 필요로 나오는 것은 python .rnote/rnote.py artifacts --refresh 로 다시 만들어 줘. matplotlib이 없어 그림을 만들 수 없으면 그렇다고 알려 주고 표만 만들어 줘. (3) 만든 결과물을 넣을 섹션에 python .rnote/rnote.py paper --section '{"id": "<섹션 id>", "figs": ["<결과물 id>", ...]}' 로 넣어 줘. figs는 목록 전체를 바꾸니 이미 있는 것도 함께 적어 줘. (4) 대화창에는 만든 결과물과 각각이 받치는 주장, 넣은 섹션, 만들지 못한 것을 짧게 알려 줘.
