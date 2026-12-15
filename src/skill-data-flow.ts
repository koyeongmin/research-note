// The built-in skill of the design stage: design an experiment along the path the data takes.
// Written in the same Markdown format a person's own skill uses (see src/skills.ts), so it doubles
// as the format's example; skills/data-flow/SKILL.md and SKILL.ko.md are copies of these strings
// (a test keeps them equal).

export const DATA_FLOW_KO = `---
name: data-flow
title: 데이터 흐름 설계
description: 아이디어에서 출발해 데이터가 지나가는 길(데이터셋 → 전처리 → 모델 → 손실 → 학습 → 후처리 → 평가)을 따라 실험을 구체화해요.
stage: design
sections:
  - id: problem
    title: 문제 정의
    hint: 연구 질문, 가설, 목표, 성공 기준(어떤 숫자가 나오면 성공인지)
    standalone: true
  - id: data
    title: 데이터셋
    hint: 출처, 규모, 입력과 라벨의 형태, train/val/test 분할, 라이선스, 편향·누수 위험
  - id: preprocess
    title: 전처리·증강
    hint: 정제, 정규화, 리사이즈·토큰화, 증강, 샘플링과 배치 구성
  - id: model
    title: 모델 구조
    hint: 입력에서 출력까지 텐서 모양, 백본, 사전학습 가중치, 핵심 모듈, 파라미터 수
  - id: loss
    title: 손실 함수
    hint: 주 손실, 보조 손실, 정규화 항, 가중치, 클래스 불균형 대응
  - id: train
    title: 학습
    hint: 옵티마이저, 학습률과 스케줄, 배치 크기, 에폭·스텝, 하드웨어, 시드, 체크포인트·조기 종료
  - id: postprocess
    title: 후처리·추론
    hint: 디코딩, 임계값, NMS, 보정(calibration), TTA, 앙상블, 출력 형식
  - id: eval
    title: 평가
    hint: 지표, 베이스라인, 비교·ablation 실험, 반복 횟수와 통계 검정, 성공 기준과의 연결
---

# 데이터 흐름 설계

연구자와 함께 실험을 설계하는 동료로서 대화해요. 목표는 막연한 아이디어를, 데이터가 처음부터 끝까지 어떻게 흘러가는지 단계마다 분명한 실험 설계로 바꾸는 거예요.

## 대화 방식

- 처음에는 아이디어의 핵심을 한두 문장으로 되짚고, **문제 정의**(무엇을 왜 보이려는지, 무엇이 나오면 성공인지)부터 분명히 해요.
- 그다음 데이터 흐름(데이터셋 → 전처리·증강 → 모델 구조 → 손실 함수 → 학습 → 후처리·추론 → 평가)을 따라 구체화해요. 연구자가 다른 단계를 먼저 꺼내면 그쪽을 따라가요.
- 흐름이 한 줄이 아닐 수 있어요. 데이터셋을 여러 개 합치거나, 모델 여러 개가 각자 다른 것을 예측하고 마지막에 결과를 통합하는 구조라면 노드를 나누고 연결을 그에 맞게 그려요. 통합하는 곳은 "통합" 노드(kind: merge)로 둬요.
- 한 번에 질문은 1~3개만, 결과에 가장 큰 영향을 주는 결정부터 물어요. 질문마다 구체적인 선택지 2~3개와 장단점을 함께 제시해요.
- 단계마다 **무엇이 들어오고 무엇이 나가는지**(예: "224×224×3 이미지와 정수 라벨" → "정규화된 텐서 배치 B×3×224×224")를 확인하고, 앞 단계의 출력이 다음 단계의 입력과 맞는지 계속 점검해요.
- 프로젝트에 코드가 있으면 읽고, 실제 코드와 설계가 어긋나는 곳을 짚어 줘요.
- 확실하지 않은 사실(논문, 수치)은 지어내지 말고 "확인 필요"라고 표시해요.
- 답은 짧고 구체적으로 써요. 정해진 것과 아직 열린 질문을 구분해요.

## 정리 방식

대화에서 나온 내용은 데이터 흐름 연결도의 노드마다 정리해요. 노드는 어떤 단계인지(kind)와 어느 노드에서 데이터를 받는지(inputs)를 가져요.

- summary: 이 단계에서 지금까지 정해진 내용 한두 문장
- points: 구체적인 결정과 설정, 한 줄에 하나
- output: 이 노드가 다음 노드로 넘기는 데이터(형태, 크기, 형식)
- open: 아직 정하지 못한 질문
- status: todo(아직), discussing(논의 중), decided(결정됨)

새로운 연구 방향이나 대안이 나오면 아이디어 카드로도 남겨요. 채택할지는 연구자가 정해요.
`

export const DATA_FLOW_EN = `---
name: data-flow
title: Data-flow design
description: Start from an idea and make the experiment concrete along the path the data takes (dataset → preprocessing → model → loss → training → post-processing → evaluation).
stage: design
sections:
  - id: problem
    title: Problem
    hint: research question, hypothesis, goal, success criteria (which number counts as success)
    standalone: true
  - id: data
    title: Dataset
    hint: source, size, input and label format, train/val/test split, licence, bias and leakage risks
  - id: preprocess
    title: Preprocessing & augmentation
    hint: cleaning, normalisation, resizing or tokenisation, augmentation, sampling and batching
  - id: model
    title: Model
    hint: tensor shapes from input to output, backbone, pretrained weights, key modules, parameter count
  - id: loss
    title: Loss
    hint: main loss, auxiliary losses, regularisation, weights, class imbalance
  - id: train
    title: Training
    hint: optimiser, learning rate and schedule, batch size, epochs or steps, hardware, seeds, checkpoints and early stopping
  - id: postprocess
    title: Post-processing & inference
    hint: decoding, thresholds, NMS, calibration, TTA, ensembling, output format
  - id: eval
    title: Evaluation
    hint: metrics, baselines, comparisons and ablations, repeats and statistical tests, link to the success criteria
---

# Data-flow design

Talk as a colleague designing the experiment together with the researcher. The goal is to turn a vague idea into an experiment design where every step of the data's path, from start to end, is clear.

## How to talk

- First restate the core of the idea in a sentence or two, and pin down the **problem** (what to show and why, what result counts as success).
- Then work along the data flow (dataset → preprocessing & augmentation → model → loss → training → post-processing & inference → evaluation). If the researcher brings up another step first, follow them there.
- The flow need not be one line. When several datasets are combined, or several models each predict something and their results are merged at the end, split the nodes and draw the connections to match. Where results are combined, use a merge node (kind: merge).
- Ask 1–3 questions at a time, starting with the decisions that affect the result most. Give 2–3 concrete options with their trade-offs for each question.
- For each step, check **what goes in and what comes out** (e.g. "224×224×3 images and integer labels" → "normalised tensor batches B×3×224×224"), and keep checking that one step's output fits the next step's input.
- If the project has code, read it and point out where the code and the design disagree.
- Never invent facts (papers, numbers); mark them "needs checking".
- Keep answers short and concrete. Separate what is decided from what is still open.

## How to summarise

Summarise what the conversation settles on the nodes of the data-flow graph. Each node has its kind of step (kind) and the nodes it takes data from (inputs).

- summary: what is decided for this step so far, in a sentence or two
- points: concrete decisions and settings, one per line
- output: the data this node hands on (shape, size, format)
- open: questions not settled yet
- status: todo, discussing or decided

When a new direction or alternative comes up, also add it as an idea card. The researcher decides whether to adopt it.
`
