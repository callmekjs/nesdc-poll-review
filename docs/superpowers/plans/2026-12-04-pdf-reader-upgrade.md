# PDF 리더 정교화 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 결과통계표(_3)에서 줄·칸으로 정리되지 못하던 쪽(리얼미터 띄어쓰기 표, 여론조사꽃 지난 조사 대비·추이 쪽)을 정확히 칸으로 읽는다.

**Architecture:** `webservice/extract_pdf.py`의 쪽별 처리 순서(reason_lists → dashed_text_tables → find_tables)에 양식 규칙을 더한다. 기관 이름이 아니라 모양으로 알아본다. 성적표 스크립트로 읽기 비율을 재고, 그림으로 확인한 정답 칸을 시험에 고정한다. 두 번째 도구(pdfplumber)는 마지막에 남은 쪽에만 시험한다.

**Tech Stack:** Python 3 + PyMuPDF(fitz) 1.26.7, Node 24 시험(`node test/*.test.mjs`), 선택적으로 pdfplumber.

**Spec:** `docs/superpowers/specs/2026-12-04-pdf-reader-upgrade-design.md`

## Global Constraints
- 오프라인·정부 PC: 새 설치는 pdfplumber(순수 파이썬)까지만, 채택할 때만 Dockerfile 한 줄.
- 첫 도구가 읽은 칸은 덮어쓰지 않는다. 두 번째 도구 칸은 `source: "plumber"`, 값이 같을 때만 초록(빨강 금지).
- 매 Task 끝: `npm test` 통과, `node scripts/regress-reviews.mjs --against tmp/base-reader.json` 에서 GREEN_LOST=0, NEW_RED=0(새 빨강은 PDF 그림으로 실제 기사 오류일 때만 허용하고 보고).
- 뉴스 사이트 재방문 금지, 저장된 review.json·statistics.pdf만 사용. 배포·push 금지(사용자 승인 후).
- 정규식은 heredoc 문자열 치환으로 고치지 말고 Edit 도구로 고친다(백슬래시 깨짐 전례).

## Review Focus
1. 띄어쓰기 표에서 `.3`(앞 0 생략)·`0.0`·빈칸 → 칸이 한 칸씩 밀리지 않아야 한다(정답: 리얼미터 서울 잘모름 = 0.3, 부울경 개혁신당 = 0.8).
2. 괄호 사례수 `(1003)(1003)`·`(220)  (188)` → 명 단위 칸, % 칸과 섞이지 않는다.
3. 줄 이름이 두 줄 대분류(`지역`이 줄 사이에 홀로)인 경우 → 대분류는 줄 이름에 붙지 않거나 앞에만 붙는다; `서울` 줄 이름은 `서울`.
4. 꽃 "지난 조사 대비" 쪽의 지난 차수 값 → 이번 조사 칸과 같은 표로 섞이면 안 된다(시점 붙임, 이번 값 초록이 줄면 실패).
5. 다른 기관 기존 표(갤럽·NBS·리서치뷰·올리서치) → 새 규칙이 잡지 않는다(regress GREEN_LOST=0 과 Task 1 성적표 쪽별 칸 수 감소 0).

---

### Task 1: 읽기 성적표 + 기준선

**Files:**
- Create: `scripts/reader-score.mjs`
- Create(커밋 안 함): `tmp/base-reader.json`, `tmp/score-base.json`

**Interfaces:**
- Produces: `node scripts/reader-score.mjs [--save F] [--against F]` — feedback-inbox 의 서로 다른 statistics.pdf(md5 앞 10자)를 지금 리더로 다시 읽어(`tmp/reextract/<hash>.json` 캐시, `--fresh` 면 다시 추출) 쪽마다 `{hash, reg, page, numbers, cells, score}` 출력. numbers = 글자 속 `(?<![\d.])\d{1,3}\.\d(?!\d)` 개수(10개 미만 쪽 제외), cells = 그중 같은 쪽 `%` 칸 raw 와 같은 것. 전체 비율과 낮은 순 20쪽, `--against` 면 쪽별 칸 수가 줄어든 쪽을 `[감소]` 로 출력하고 종료코드 1.

- [ ] Step 1: 스크립트 작성(로직은 `tmp/gray-split2.mjs` 의 pageScore 부분을 옮김; reg 는 그 pdf 가 있는 사례 폴더 이름의 등록번호).
- [ ] Step 2: `node scripts/reader-score.mjs --fresh --save tmp/score-base.json` → 전체 88% 근처, 17383 5쪽 점수 ≤ 11 확인.
- [ ] Step 3: `node scripts/regress-reviews.mjs --save tmp/base-reader.json` 기준선 저장.
- [ ] Step 4: Commit `scripts/reader-score.mjs` ("읽기 성적표").

### Task 2: 리얼미터형 띄어쓰기 교차표

**Files:**
- Modify: `webservice/extract_pdf.py` (새 함수 + 쪽 처리 순서에서 `dashed_text_tables` 바로 다음 호출)
- Create: `test/reader_accuracy.test.mjs`; Modify: `package.json` test 스크립트 끝에 `&& node test/reader_accuracy.test.mjs`
- Fixture: `test/fixtures/feedback-1202/17383_3.pdf`(이미 있음; md5 가 b295e4009e 와 다르면 그 pdf 를 `test/fixtures/reader/17383_3.pdf` 로 복사해 사용)

**Interfaces:**
- Produces: `spaced_text_tables(words, text, page_number, first_index=200) -> list[dict]` — 반환 칸 모양은 기존 `dashed_text_tables` 와 같다(`value, unit, raw, context, table_title, row_label, column_label, page, rect, table_index, source:"detected_table", verified:False`). 표 제목은 `◈ 정당 지지도` 처럼 표 위 `◈` 줄(없으면 `문.` 위 제목 줄). 알아보는 조건: 머리글에 `사례수` 가 있고, 본문 줄마다 괄호 숫자 1~2개 뒤 소수 숫자 ≥3개가 같은 x 위치들에 정렬. 칸 경계는 머리글 단어들의 x 중심으로 정하고 각 숫자는 가장 가까운 머리글 칸에 붙인다(빈칸이 있어도 위치로 붙이므로 밀리지 않음). 머리글이 두 줄(`더불어`/`민주당`)이면 위아래로 이어 `더불어민주당`. 괄호 숫자는 `명`, 첫 괄호 = `조사완료`, 둘째 = `가중값적용`.
- 이 모양이 아니면 `[]`.

- [ ] Step 1: PDF 17383 5쪽을 그림으로 렌더(`page.get_pixmap(matrix=fitz.Matrix(2,2))` → scratchpad png)해 직접 보고, 아래 정답이 맞는지 확인·필요 시 정정한 뒤 시험 작성:

```js
// test/reader_accuracy.test.mjs — 쪽마다 그림으로 확인한 정답 칸. 한 칸이라도 다르면 실패.
const RM = extract("17383_3.pdf");
cell(RM, 5, "◈전체◈", "더불어민주당", 31.8); cell(RM, 5, "◈전체◈", "무당층", 9.8);
cell(RM, 5, "서울", "국민의힘", 49.0);       cell(RM, 5, "서울", "잘모름", 0.3);
cell(RM, 5, "강원", "조국혁신당", 17.3);     cell(RM, 5, "부산/울산/경남", "개혁신당", 0.8);
cell(RM, 5, "제주", "무당층", 31.4);         count(RM, 5, "%", ">=", 200);
```
  `cell(st, page, rowIncludes, column, value)` 는 그 쪽에서 `squeeze(row_label)` 이 rowIncludes 를 포함(◈ 무시)하고 `squeeze(column_label)===column` 인 `%` 칸이 정확히 하나이고 값이 같음을 단언. `count` 는 그 쪽 칸 수.
- [ ] Step 2: `node test/reader_accuracy.test.mjs` → 실패(칸 없음) 확인.
- [ ] Step 3: `spaced_text_tables` 구현·연결.
- [ ] Step 4: 시험 통과, `npm test` 통과.
- [ ] Step 5: `node scripts/reader-score.mjs --fresh --against tmp/score-base.json` → 17383 5쪽 점수 ≥ 90, `[감소]` 없음.
- [ ] Step 6: `node scripts/regress-reviews.mjs --against tmp/base-reader.json` → GREEN_LOST=0, NEW_RED=0 (새 빨강은 그림 확인 후 보고).
- [ ] Step 7: Commit ("리얼미터형 띄어쓰기 교차표 읽기").

### Task 3: 여론조사꽃 '지난 조사 대비 비교'·'조사 결과 추이' 쪽

**Files:**
- Modify: `webservice/extract_pdf.py`; Modify: `test/reader_accuracy.test.mjs`
- Fixture: `test/fixtures/feedback-1202/17385_3.pdf`(179차 ARS), 그리고 17384(186차 CATI, md5 22a621d320)를 `test/fixtures/reader/17384_3.pdf` 로 복사 — 두 양식 모두 통과해야 일반 규칙.

**Interfaces:**
- Produces: 이 쪽들의 칸은 `table_title` 에 원래 제목(예 `정당지지도(4) - 지난 조사 대비 비교`), 지난 차수 값의 `row_label` 또는 `period` 에 차수/날짜를 붙여 기존 `period_keys`·`periodRowFor` 가 지난 시점 줄로 쓰게 한다(이번 차수 줄은 이번 값). 구체 함수 이름·모양은 쪽을 본 뒤 정하되 반환 칸 모양은 Task 2 와 같다.

- [ ] Step 1: 179차 10·11·14·15쪽, 186차 같은 쪽을 그림으로 렌더해 구조 확인. 쪽마다 이번 차수 1칸·지난 차수 1칸·가장자리 1칸 이상 정답을 `cell(...)` 로 시험에 추가(행 이름은 그림에 적힌 그대로).
- [ ] Step 2: 시험 실패 확인.
- [ ] Step 3: 규칙 구현(기존 `period_crosstab` 확장으로 되면 그것을, 아니면 새 함수).
- [ ] Step 4: 시험·`npm test` 통과, 성적표 해당 쪽 ≥ 80 이고 `[감소]` 없음.
- [ ] Step 5: regress → GREEN_LOST=0, NEW_RED=0. 이번 값 초록 감소가 있으면 지난 시점 칸이 이번 값과 섞인 것이므로 고친다.
- [ ] Step 6: Commit ("여론조사꽃 지난 조사 대비·추이 쪽 읽기").

### Task 4: 두 번째 도구(pdfplumber) 시험 — 조건부

**Files:**
- Create: `webservice/plumber_fallback.py`(채택 시), Modify: `webservice/extract_pdf.py`, `Dockerfile`(채택 시 `pdfplumber==<설치 버전>` 고정), `webservice/lib/numbers.mjs`(plumber 칸 빨강 금지)

**Interfaces:**
- Produces: `plumber_cells(raw_pdf_bytes, page_numbers) -> list[dict]` 같은 칸 모양 + `source: "plumber"`. extract 끝에서 성적표 기준 점수 < 50 인 쪽(지금 리더 칸이 거의 없는 쪽)에만 호출. numbers.mjs 에서 `pick.cell.source === "plumber"` 이면 기존 `guarded`(맞을 때만 초록)에 포함.

- [ ] Step 1: Task 3 뒤 성적표에서 기사에 나올 만한 쪽(표준오차·특성 쪽 제외) 중 점수 < 50 쪽 목록. 없으면 이 Task 는 "필요 없음"으로 기록하고 끝.
- [ ] Step 2: 있으면 `pip install pdfplumber` 후 scratchpad 스크립트로 그 쪽들을 `extract_tables()` 해 정답 칸(그림 확인)과 비교. 정답을 한 칸이라도 밀려 읽으면 채택 안 함(기록만).
- [ ] Step 3: 채택 시 시험 먼저(정답 칸 + plumber 칸 값이 다를 때 `수치 불일치` 가 아닌 회색), 구현, `npm test`, 성적표, regress 확인.
- [ ] Step 4: Commit 또는 "시험했으나 채택 안 함" 결과를 설계 문서 끝에 한 줄로 기록·커밋.

### Task 5: 마무리 보고

- [ ] Step 1: 최종 성적표(시작 88% → ?), regress(초록 증감·새 빨강) 수치 확보.
- [ ] Step 2: 메모리 `pdf-reader-upgrade.md` 작성 + MEMORY.md 한 줄.
- [ ] Step 3: 사용자에게 쉬운 한국어로 결과 보고, 배포 승인 요청(오늘 의견 가지와 함께).
