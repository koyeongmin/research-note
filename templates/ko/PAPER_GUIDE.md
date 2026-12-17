# 논문 작성 안내 (연구노트)

연구노트의 **논문 작성 탭**에서 논문을 쓸 때 따르는 규칙이다. 논문은 연구자가 올린 LaTeX 양식에 맞춰 프로젝트의
논문 폴더(기본 `paper/`)에 LaTeX로 쓴다. 이 안내는 아래 "출처"의 공개 스킬들을 참고해 이 프로젝트에 맞게 새로 정리했다.

이 안내는 논문 작성 탭의 기본 스킬이다. 연구자가 탭에서 이 스킬을 고쳤거나 다른 작성 스킬을 올렸으면
(`python .rnote/rnote.py skill paper` 로 읽는다) 글 쓰는 방법은 그 스킬을 따르고, 다른 스킬을 올린 경우에도 이 안내의
2절(양식), 5절(숫자), 6절(인용)은 그대로 지킨다.

## 1. 먼저 읽을 것

```bash
python .rnote/rnote.py paper            # 양식, 언어, 학회, 학회 규칙, 작성 스킬, 초안 구성, 섹션 상태
python .rnote/rnote.py paper --setup    # 올라온 LaTeX 양식을 논문 폴더에 푼다 (이미 있는 파일은 그대로)
python .rnote/rnote.py analysis         # 버전별 주요 지표, 판정, 해석, 전체 해석
python .rnote/rnote.py list             # 버전 목록과 결과
python .rnote/rnote.py show <버전>       # 버전의 아이디어, 바꾼 것, 하이퍼파라미터, 결과
python .rnote/rnote.py ref              # 연구하며 참고한 문헌과 용도
python .rnote/rnote.py paper --check    # 논문에 남은 것: [CITATION NEEDED] 표시, arXiv로 인용한 문헌, PDF, 분량
python .rnote/rnote.py paper --pages    # 지난 컴파일의 분량: 최대 페이지에 드는 쪽수, 섹션마다 목표와 실제 쪽수
```

연구 설계는 `.rnote/project.rnote`의 `design`(데이터 흐름 연결도 `design.flow`, 아이디어 `design.ideas`)에 있다.

## 2. LaTeX 양식을 지킨다

- 양식의 메인 파일(`\documentclass`가 있는 .tex)과 함께 온 안내(README, 예제 논문, guidelines)를 먼저 읽는다.
- 문서 클래스, 스타일 파일(.sty/.cls/.bst), 여백·글꼴·줄간격 설정은 바꾸지 않는다. 학회가 정한 옵션(익명 심사용
  `review`/`anonymous`, 최종본용 `final` 등)은 학회 규칙과 연구자의 지시에 따른다.
- 예제 본문은 우리 내용으로 바꾸되, 양식이 요구하는 부분(체크리스트, 윤리 선언, 재현성 항목 등)은 지우지 않는다.
- 섹션은 양식이 허락하면 `sections/<id>.tex`로 나눠 `\input`으로 넣는다. 그림은 `figures/`, 참고문헌은 양식의 .bib에 둔다.
- 쪽수 제한, 익명성(저자 이름·소속·감사의 글·자기 인용 표현), 필수 섹션은 `rnote.py paper`의 학회 규칙을 따른다.
- `python .rnote/rnote.py paper --compile`(latexmk, 또는 pdflatex + bibtex)로 컴파일해 오류와 쪽수를 확인한다. 만든 PDF는
  연구노트에 기록되어 "최종본 보기" 버튼으로 열린다.

### 분량: 최대 페이지는 반드시, 섹션 쪽수는 느슨하게

- **최대 페이지**(`rnote.py paper` 첫 부분)는 반드시 지킨다. 기본으로 참고문헌과 부록은 세지 않고, 연구자가 "참고문헌도
  셈", "부록도 셈"을 켰으면 그것도 센다. 최대 페이지에 드는 부분은 첫 쪽부터 참고문헌(또는 부록)이 시작하기 전까지이고,
  참고문헌이 쪽 중간에서 시작하면 그 쪽까지 센다.
- 섹션마다 적힌 쪽수는 **대략적인 목표**다. 1쪽이면 0.5–1.5쪽, 긴 섹션은 ±25% 안에서 내용에 맞게 늘이거나 줄인다. 목표가 없는
  섹션은 내용에 맞게 쓴다. 섹션 목표를 맞추느라 최대 페이지를 넘기면 안 된다.
- 다 쓰면 `paper --compile`로 컴파일하고, 출력되는 분량(또는 `paper --pages`)을 확인한다. 최대 페이지를 넘었으면 끝내지 말고
  줄인 뒤 다시 컴파일한다. 줄이는 순서: 같은 말을 반복하는 문장과 군더더기 → 목표보다 긴 섹션 → 본문에 꼭 필요하지 않은
  자세한 내용(증명, 추가 실험, 하이퍼파라미터 표)은 부록으로 → 그림·표 크기 조정.
- 여백, 글꼴 크기, 줄간격, `\vspace` 음수 값처럼 양식을 바꿔 쪽수를 맞추지 않는다(2절). 심사에서 탈락 사유가 된다.
- 부록은 `\appendix` 뒤에 둔다. 연구노트가 부록이 시작하는 곳을 그렇게 알아본다.
- 최대 페이지보다 많이 짧으면(예: 9쪽 제한에 6쪽) 연구자에게 알리고, 빠진 내용이 없는지 초안 구성과 비교한다.

## 3. 이야기부터 잡는다

- 논문이 말하려는 **주장 하나**와 그것을 받치는 **기여 2~4개**를 정한다. 기여마다 근거(표, 그림, 버전 비교)를 짝지어 둔다.
  근거가 없는 기여는 넣지 않는다.
- 독자가 첫 쪽(제목, 초록, 그림 1, 서론)만 읽어도 무엇을 왜 했고 무엇을 보였는지 알 수 있게 한다.
- 논문 작성 탭의 **① 초안 구성**이 이야기의 뼈대다. 섹션 순서와, 섹션마다 꼭 넣을 내용(개조식), 넣을 참고문헌이 있다.
  `rnote.py paper`로 읽고, `--section '{"id": "abstract", "add_points": ["..."], "refs": ["<id 또는 키>"]}'`와 `--order`로 정리한다.
  연구자가 적은 줄은 지우거나 고치지 않는다. 핵심 주장과 기여는 `--plan`에 짧게 남긴다.
- 논문을 쓸 때는 초안 구성의 섹션을 그 순서대로 쓰고, 섹션마다 적힌 내용을 빠짐없이 문단으로 담고(개조식을 그대로 옮기지 않는다),
  적힌 참고문헌을 그 섹션에서 인용한다. 초안 구성에 없는 주장은 더하지 않는다. 담지 못한 내용은 연구자에게 알린다.
- 섹션 상태는 `--section '{"id": "intro", "status": "draft", "note": "..."}'`로 남긴다.
  상태는 `todo`(아직) · `outline`(개요) · `draft`(초안) · `polished`(다듬음).

섹션별로:

- **초록**: 문제 → 방법의 핵심 → 가장 중요한 결과(숫자) → 의미, 네다섯 문장.
- **서론**: 문제와 왜 중요한지 → 기존 방법의 구체적 한계 → 우리의 핵심 생각 → 결과 요약 → 기여 목록.
- **관련 연구**: 갈래별로 묶고, 문헌마다 무엇을 했는지와 우리와 무엇이 다른지를 쓴다. 인용만 나열하지 않는다.
- **방법**: 처음 읽는 사람이 재현할 수 있게. 기호는 처음 나올 때 정의하고, 데이터 흐름(입력 → 처리 → 출력, 텐서 모양)을 그대로 따른다.
- **실험**: 설정(데이터, 분할, 지표, 기준 방법, 하이퍼파라미터, seed 수) → 주요 결과 → 어블레이션 → 분석. 결과 분석 탭의 판정과 해석을 근거로 쓴다.
- **결론**: 보인 것, 한계, 다음 일. 새 주장을 더하지 않는다.

## 4. 문단과 문장

- 문단 하나에 메시지 하나. 첫 문장이 그 메시지를 말한다.
- 다 쓴 섹션은 역개요로 확인한다. 각 문단의 첫 문장만 이어 읽었을 때 논리가 서야 한다. 섹션의 주장에 연결되지 않는 문단은 고치거나 뺀다.
- 문장 사이 관계(원인, 대조, 결과, 구체화)가 드러나게 잇는다. 아는 정보에서 새 정보로 가고, 강조할 내용은 문장 끝에 둔다.
- 용어는 하나로 정해 끝까지 같은 말을 쓴다. 같은 대상을 여러 말로 바꿔 부르지 않는다.
- 주어와 동사를 가깝게 두고, 한 문장에 생각 하나만 담는다.

## 5. 숫자는 기록에서만

- 논문의 모든 숫자는 `rnote.py analysis`, `show`, `runs`의 기록에서 가져온다. 지어내거나 반올림을 바꿔 차이를 키우지 않는다.
- 여러 seed면 "평균 ± 표준편차 (n seeds)"로 쓰고, 표 안의 자릿수를 맞춘다.
- 차이가 seed 간 표준편차 안이면 "개선"이라고 쓰지 않는다. 통계 검정을 하지 않았으면 "significantly"를 쓰지 않는다.
- 동사는 근거보다 세지 않게: 한 데이터셋의 결과로 "일반화된다", "입증한다"고 쓰지 않는다.
- 기록에 없는 실험이 필요하면 쓰지 말고 연구자에게 어떤 실험이 더 필요한지 말한다.
- 결과 그림과 표는 손으로 그리거나 숫자를 옮겨 적지 않는다. `rnote.py figure <curves|compare|samples>` / `table <results|hparams>`가
  기록에서 만든 결과물(`figures/auto/`, `tables/auto/`)을 쓴다. 섹션에 적힌 결과물은 그림이면 `figure` 환경에
  `\includegraphics`, 표면 `table` 환경에 `\input`으로 넣고, 캡션과 `\label`은 기록을 보고 직접 쓴다. 자동 표는 `\hline`만
  쓰므로 패키지가 더 필요 없고, 굵은 값은 지표별 최고값이다. "갱신 필요"인 결과물은 `rnote.py artifacts --refresh`로 먼저 다시 만든다.

## 6. 인용은 실제로 있는 것만, 출판된 형태로

- AI가 만든 참고문헌은 틀리는 일이 많다. **확인하지 않은 문헌은 절대 인용하지 않는다.**
- 문헌은 `rnote.py cite`로 찾고 확인한다. doi.org, OpenAlex, OpenReview, arXiv에서 논문을 찾아 출판된 곳의 형식에 맞춘
  BibTeX를 보여 준다.

  ```bash
  python .rnote/rnote.py cite "Batch Normalization: Accelerating Deep Network Training"   # 제목, 제목의 단어, DOI, arXiv id
  python .rnote/rnote.py cite "<정확한 제목 또는 DOI>" --add   # 논문의 .bib과 참고문헌 탭에 넣는다. 알려 준 키로 \cite 한다
  python .rnote/rnote.py cite --check                         # 출판본이 있는데 arXiv로 인용한 문헌, 남은 표시
  python .rnote/rnote.py cite --fix                           # 그 문헌을 출판본으로 바꾼다 (키는 그대로)
  ```

- **출판본으로 인용한다.** 학회나 저널에 실린 논문은 arXiv 프리프린트가 아니라 그 출판본으로 인용한다. 학회 논문은
  `@inproceedings`에 공식 학회명(`booktitle`), 연도, 쪽수를, 저널 논문은 `@article`에 저널명, 권, 호, 쪽수, DOI를 쓴다.
  arXiv(`journal = {arXiv preprint arXiv:XXXX.XXXXX}`)는 출판본이 없을 때만 쓴다. 학회 정보가 저자가 arXiv에 적은 것에서
  왔으면 `cite`가 알려 준다. 그때는 연도와 쪽수를 학회 페이지에서 확인한다.
- .bib 전체를 한 가지 형식(같은 학회명 표기, 같은 필드, 같은 저자 표기)으로 맞추고, 모양은 양식의 .bst에 맡긴다.
  본문에서 참고문헌 모양을 손으로 만들지 않는다.
- **찾아보기 전에 포기하지 않는다.** 인용이 필요한 주장마다 문장을 쓰기 전에 `rnote.py cite "<뒷받침할 내용>"`으로 찾는다
  (필요하면 여러 표현으로). `\textbf{[CITATION NEEDED: 무엇]}`은 확인할 수 있는 문헌이 그 주장을 뒷받침하지 않을 때만 남기는
  마지막 수단이고, 남긴 것은 모두 연구자에게 알린다. 문헌이 말하지 않은 내용을 그 문헌으로 뒷받침하지 않는다.
  뒷받침할 문헌이 없으면 주장을 낮추거나 뺀다.
- 참고문헌 탭에 이미 있는 문헌(연구하며 참고한 것)을 먼저 쓴다.
- 인용 뒤에는 그 문헌이 무엇을 했는지 쓴다. `[3-9]`처럼 몰아서 붙이지 않는다.
- 쓰고 나면 `python .rnote/rnote.py paper --refs`로 인용을 참고문헌 탭에 맞추고, 인용마다 용도를 적는다:
  `python .rnote/rnote.py ref use <키> --paper --where "Introduction" --what "잔차 연결을 처음 제안한 논문으로 인용" --verified`

## 7. AI 티를 없앤다

학술 글에는 이미 맞는 사람의 문체가 있다. 중립적이고 정확하며("we"), 모든 주장이 근거에 묶여 있다. 그 문체를 흐트러뜨리지
않으면서 아래 버릇을 걷어낸다. **숫자, 결과, 인용, 주장의 세기는 바꾸지 않는다**(근거보다 센 주장을 근거에 맞추는 것만 예외).

고칠 것:

- **부풀린 말**: novel, groundbreaking, pivotal, crucial, remarkable, unprecedented, paves the way, sheds light on,
  "plays a vital role". 근거가 없는 significantly, substantially, robust, comprehensive.
- **AI가 즐겨 쓰는 말**: delve, underscore, intricate, tapestry, landscape(비유), realm, showcase, foster, seamless,
  leverage(그냥 "use"면 될 때), "serves as"(→ "is").
- **상투적 시작**: "In recent years, deep learning has achieved remarkable success", "With the rapid development of",
  "In this paper, we" 반복, 각 섹션 첫 문장이 제목을 되풀이하는 것.
- **상투적 기여 문구**: "To the best of our knowledge, we are the first" (확인하지 않았으면 쓰지 않는다), 모든 기여를 같은 틀로 나열.
- **꾸민 구조**: "not only X but also Y", "It is worth noting that", "Notably,", 굳이 셋으로 맞춘 나열, 문장 끝에 붙인
  "-ing" 꼬리("..., highlighting the importance of"), 대시(—)와 콜론으로 터뜨리는 문장, 혼잣말 같은 질문, 한 줄짜리 마무리 문장.
- **흐린 얼버무림**: "may potentially", "could possibly", 겹친 한정어. 불확실하면 무엇이 불확실한지 구체적으로 쓴다.
- **형식 장식**: 본문의 굵은 글씨, 본문 섹션의 글머리표 나열, 장식용 소제목.
- **대화 흔적**: "Here is", "I hope this helps", 지식 한계 언급 같은 채팅 문장.

지킬 것(과하게 고치지 않는다):

- 방법·실험 기술의 관습적인 수동태, "we", 실제 불확실성을 나타내는 조심스러운 표현, 분야의 표준 용어와 정형화된 구성
  (Related Work, Ablation 등).
- 연구자가 직접 쓴 문장의 뜻과 결론.

다듬는 순서: (1) 고칠 곳을 먼저 목록으로 찾는다(위치, 유형, 고칠 방향). (2) 같은 구조와 내용을 유지한 채 고친다.
(3) 무엇을 고쳤는지 종류별로 짧게 보고한다.

## 8. 한국어로 쓸 때

`rnote.py paper`의 언어가 한국어면:

- 번역투를 피한다: "~에 있어서", "~를 통해"(남용), "~하는 것이 가능하다"(→ "~할 수 있다"), "~에 대해", "~로 인해".
- 피동 남용("~되어진다", "~되었다고 보여진다")을 능동으로 바꾼다.
- 접속사(또한, 그리고, 따라서)를 문장마다 붙이지 않는다. "다양한", "효과적인", "중요한" 같은 빈말 대신 구체적으로 쓴다.
- 영어 병기는 처음 한 번만. 문장 끝 리듬이 모두 같지 않게 한다.

## 9. 마치며

- 섹션 상태를 `rnote.py paper --section`으로 갱신하고, `rnote.py paper --refs`로 인용을 맞추고, 용도가 빈 인용을 채운다.
- 출판본이 있는 arXiv 문헌을 바꾸고(`rnote.py cite --fix`), PDF를 만든다(`rnote.py paper --compile`).
- 대화창에는 쓴 섹션, 컴파일 결과(오류, 쪽수), 남은 [CITATION NEEDED], 더 필요한 실험을 짧게 알린다.

## 출처

이 안내는 다음 공개 스킬을 참고해 새로 정리했다(모두 MIT 또는 Apache-2.0).

- Orchestra-Research/AI-Research-SKILLs — `ml-paper-writing` (MIT): ML 학회 논문 구성, 인용 확인 원칙
- Master-cai/Research-Paper-Writing-Skills (MIT): 문단당 메시지 하나, 역개요, 주장-근거 대조
- google-research/paper-orchestra (Apache-2.0), Ar9av/PaperOrchestra (MIT): 아이디어·실험 기록에서 시작하는 작성 흐름
- AIScientists-Dev/academic-humanizer (MIT): 학술 글의 AI 티와 지켜야 할 관습, 주장-근거 맞추기
- blader/humanizer (MIT): AI 글쓰기 패턴 목록(위키백과 "Signs of AI writing" 기반)
- epoko77-ai/im-not-ai (MIT): 한국어 AI 문체 패턴
