# 기사 끝 자르기 + 갤럽 684호 결과표 읽기 보강 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 매일경제 17380 기사처럼 기사 끝 뒤에 붙은 글은 빼고 읽는다. 갤럽 684호 결과표에서는 이번 조사 값을 바른 칸으로 읽는다. 이 과정에서 '이유' 나열 문장의 거짓 빨강을 막는다.

**Architecture:** 세 가지를 고친다.
- `webservice/lib/articletext.mjs`에 글자 기반 끝 자르기 함수를 더하고, 기사를 읽는 세 경로(주소·HTML·PDF)에 같은 함수를 적용한다.
- `webservice/lib/numbers.mjs`의 칸 대조에서는 "이유" 문장의 숫자가 직무 평가 칸으로 가지 못하게 막는다.
- `webservice/extract_pdf.py`의 기존 갤럽 처리(`period_crosstab`, `keep_current_period`)를 날짜 범위 줄·붙은 표까지 넓히고, 좌우 이유 목록 읽기를 새로 더한다.

**Tech Stack:** Node 24(ESM, `node:assert`, `node:sqlite`), Python + PyMuPDF(`extract_pdf.py`).

**Spec:** `docs/superpowers/specs/2026-11-27-article-tail-gallup684-design.md`

## Global Constraints

- 거짓 빨강 0. 이번 작업에서 판정은 회색→초록, 빨강→회색 방향으로만 바뀔 수 있다. 새 빨강은 진짜 오류일 때만 허용한다.
- 기사↔PDF 숫자는 정확히 같을 때만 초록이다. ±4 허용은 쓰지 않는다.
- 기존 사례의 초록이 줄면 안 된다. 기사 끝 자르기로 사라지는 숫자는 예외로 따로 센다.
- 실제 언론사에 반복 접속하지 않는다. 기사 글은 의견 꾸러미 review.json에서 가져온다.
- 코드 주석과 사용자에게 보이는 문구는 기존처럼 한국어로 쓰고, 날짜(2026-11-27)와 사례(17380)를 적는다.
- 배포(master push)는 담당자 승인 후에 한다. 이 계획에는 포함하지 않는다.

## Review Focus

1. 'AI 해설'·'AI 요약' 같은 버튼 글이 **기사 맨 위**(제목 바로 아래)에 있는 기사에서 본문을 잘라 버리면 안 된다 → Task 3 시험.
2. 안내 문구가 문장 일부("매일경제 AI 서비스를 이용해")로 나오면 자르지 않는다 → Task 3 시험.
3. 기존 17369 양식(주차 줄 '11월 3주')의 갤럽 결과표 동작은 그대로여야 한다 → Task 4에서 `real_17369` 통과.
4. 이유 표가 있는 정상 문장("긍정 평가 이유는 '외교'(29%)")은 여전히 초록이어야 한다. 막는 것은 직무 평가 칸으로 가는 길뿐이다 → Task 2·4 시험.
5. 저장 HTML·기사 PDF로 올린 경우도 주소와 똑같이 잘라야 한다 → Task 3에서 세 경로 모두 같은 함수를 쓰고, 정답지 주소 읽기(`captureUrl` 공유)도 함께 적용된다.

---

### Task 1: 17380 시험 자료와 기준 기록

**Files:**
- Create: `test/fixtures/17380/17380_3.pdf` — `feedback-inbox/auto-20261127-193014-63b29414/사례_17380_567a7bef/statistics.pdf`를 복사한다.
- Create: `test/fixtures/17380/mk_article.txt` — 같은 사례 review.json의 `article.text`. 덧붙은 글까지 포함한 원문 그대로 둔다.
- Create: `test/fixtures/17380/registration.json` — 같은 review.json의 `pdfs.registration`. 17369의 registration.json과 같은 `{pages:[…]}` 형식이다.
- Create(커밋 안 함): scratchpad `regress-saved.mjs`

**Interfaces:**
- Produces: 위 시험 자료 세 개, 그리고 `node regress-saved.mjs <출력.json>`.
  - 읽는 대상: `webservice/data/history.sqlite`의 reviews 92건, `feedback-inbox/*/사례_*`.
  - 하는 일: 각 검토의 statistics PDF를 **현재 코드의** `extract_pdf.py`로 다시 추출한다(sha256으로 중복 제거). 저장된 `article.text`로 `reviewSources`를 다시 돌린다.
  - 출력: 검토별 `{ id, numbers: [{start, quote, status}] }`.

- [ ] **Step 1:** 시험 자료 세 개를 만든다. `mk_article.txt`에 "매일경제 AI 서비스"가 들어 있는지, 길이가 10,595자인지 확인한다.
- [ ] **Step 2:** 기준 기록 스크립트를 쓰고, 고치기 **전에** 백그라운드로 실행해 `baseline.json`을 만든다. 끝 줄에 처리한 검토 수와 총 숫자 수가 나오면 통과다.
- [ ] **Step 3:** 커밋한다: `git add test/fixtures/17380 && git commit -m "시험 자료: 17380 갤럽 684호 결과표·매경 기사"`

### Task 2: "이유" 나열 문장 보호 (거짓 빨강 방지)

**Files:**
- Modify: `webservice/lib/numbers.mjs` — 칸을 고른 뒤 판정하는 부분(현재 1320~1345행 부근, `comparable`·`viaMeaning` 판정 직전)
- Create: `test/real_17380.test.mjs` (이 Task에서는 판정 부분만), `package.json` test 스크립트에 추가

**Interfaces:**
- Produces: 새 회색 사유 `comparisonReason: "reason_list"`. 문구는 "평가 이유를 나열한 문장이라 직무 평가 칸과 비교하지 않았습니다. 직접 대조하세요."

- [ ] **Step 1: 실패하는 시험을 쓴다** (`test/real_17380.test.mjs`)
  - 17380_3.pdf를 `extract_pdf.py`로 추출한다. 방법은 real_17369와 같다.
  - 다음 두 문단을 `reviewSources({article:{text}, pdfs:{registration, questionnaire:{pages:[]}, statistics}, kind:"citation"})`에 넣는다. 원문 두 문단을 그대로 쓴다.
    - "대통령 직무 수행 긍정 평가자에게 그 이유를 물은 결과 ‘외교’(29%), …(이상 3%) 등을 꼽았다."
    - "부정 평가자는 그 이유로 ‘경제/민생’(22%), …‘독재/독단’(이상 3%) 등을 선택했다."
```js
const red = findings.filter(f => f.status === "수치 불일치");
assert.equal(red.length, 0, red.map(f => `${f.article.quote}: ${f.detail}`).join("\n"));
const at14 = findings.find(f => f.article?.quote === "14%");
assert.notEqual(at14.pdf?.column, "잘못하고있다");
```
- [ ] **Step 2:** 실행해서 실패를 확인한다: `node test/real_17380.test.mjs`. 기대 결과는 14% 수치 불일치(통계표 50%)로 FAIL이다.
- [ ] **Step 3: 고친다.** 조건은 세 가지가 모두 맞을 때다.
  - 숫자가 있는 문장에 `/이유/`가 있다.
  - 고른 칸의 표 제목에 '이유'가 없다.
  - 칸 이름이 직무 평가 칸(`/^(잘하고있다|잘못하고있다|잘한다|잘못한다|긍정(평가)?|부정(평가)?)$/`)이다.

  이때 그 칸으로 판정하지 않고 `reason_list` 회색으로 둔다. 이유 표 칸으로 가는 길은 막지 않는다.
- [ ] **Step 4:** `node test/real_17380.test.mjs && node test/aipages.test.mjs && node test/real_17369.test.mjs && node test/statsformats.test.mjs`가 모두 통과해야 한다.
- [ ] **Step 5:** 커밋한다: `"이유 나열 문장의 숫자를 직무 평가 칸과 비교하지 않음(17380 거짓 빨강 방지)"`

### Task 3: 기사 끝 덧붙은 글 잘라 내기

**Files:**
- Modify: `webservice/lib/articletext.mjs` — `TAIL_MARKERS`, `trimArticleTail` 추가
- Modify: `webservice/server.mjs`
  - `captureUrl`: 결과의 `text`를 자르고, 잘린 위치 뒤의 그림(`offset > text.length`)은 뺀다.
  - `readSavedHtml`
  - `readArticle`의 PDF 분기
- Test: `test/real_17380.test.mjs`에 추가

**Interfaces:**
- Produces: `trimArticleTail(text: string) -> { text: string, cutAt: number | null }`
  - `cutAt`은 원문에서 자른 위치다. 자르지 않았으면 `null`이다.
- Produces: `TAIL_MARKERS: string[]`
  - 값: `["매일경제 AI 서비스", "AI 해설", "AI 해설 기사", "에디터 픽 추천기사", "매경에서 선정한 주요뉴스", "많이 본 뉴스", "나만의 AI 비서"]`
  - 비교는 공백을 뺀 줄 전체가 같을 때만 한다.
- 자르는 조건: 그 줄 앞의 글이 공백을 빼고 300자 이상이고, `%`를 하나 이상 담고 있을 때. 그런 줄 중 첫 줄의 시작에서 자르고 끝 공백을 지운다.

- [ ] **Step 1: 실패하는 시험을 쓴다.**
```js
const mk = readFileSync(join(FIX, "mk_article.txt"), "utf8");
const cut = trimArticleTail(mk);
assert.ok(cut.text.endsWith("자세한 내용은 중앙여론조사심의위원회 홈페이지에서 확인할 수 있다."));
assert.ok(cut.cutAt > 1400 && cut.cutAt < 1600);
assert.equal(pollScope(cut.text, segments(cut.text), ownPollNames({ registration })).multi, false);
// Review Focus 1·2: 맨 위 버튼 글, 문장 속 문구, 문구 없음은 자르지 않는다.
const top = "제목\nAI 해설\n" + mk.slice(0, mk.indexOf("매일경제 AI 서비스"));
assert.equal(trimArticleTail(top).cutAt, null);
assert.equal(trimArticleTail(mk.replace("매일경제 AI 서비스", "매일경제 AI 서비스를 이용해 요약했다")).text.includes("에디터 픽"), false); // 다음 줄 문구에서 잘림
assert.deepEqual(trimArticleTail("본문 40%였다."), { text: "본문 40%였다.", cutAt: null });
```
- [ ] **Step 2:** 실행해서 실패를 확인한다. 기대 결과는 `trimArticleTail` 없음으로 FAIL이다.
- [ ] **Step 3:** `articletext.mjs`에 함수와 목록을 넣고, `server.mjs`의 세 경로에 적용한다. 정답지 주소 읽기(`answerFromInput`→`captureUrl`)는 자동으로 같이 적용된다.
- [ ] **Step 4:** `node test/real_17380.test.mjs && node test/articletext.test.mjs && node test/webservice.test.mjs`가 통과해야 한다.
- [ ] **Step 5:** Task 2 시험 문단 대신 **잘린 전체 기사**로 `reviewSources`를 돌려 수치 불일치가 0인지 시험에 추가하고 통과시킨다. 이 단계에서 1번 의견의 거짓 빨강이 막혔는지 확인된다.
- [ ] **Step 6:** 커밋한다: `"기사 끝 뒤에 붙은 AI 해설·추천기사를 잘라 냄(17380 매경)"`

### Task 4: 갤럽 684호 결과표 읽기 보강

**Files:**
- Modify: `webservice/extract_pdf.py` — `PERIOD`/`WEEK_ROW`(222·229행), `period_crosstab`(280~376), `keep_current_period`(379~399), 이유 목록 읽기 함수 추가
- Test: `test/real_17380.test.mjs`에 추가

**Interfaces:**
- Produces: 아래 이름과 값의 칸(`source: "detected_table"`, `rect` 있음). 표 제목은 정규식으로 찾는다.
  - 15쪽 `/비상계엄/` 표, 줄 `전체`: `내란이다` 57, `내란아니다` 31
  - 15쪽 `/한덕수/` 표, 줄 `전체`: `잘된판결` 31, `잘못된판결` 46
  - 16쪽 `/조희대/` 표, 줄 `전체`: `찬성` 35, `반대` 42. 줄 `서울`: `찬성` 36, `반대` 45
  - 11쪽 `/긍정 평가 이유/` 표, 줄 `전체`: `외교` 29, `경제/민생` 10, `부동산정책` 1
  - 11쪽 `/부정 평가 이유/` 표, 줄 `전체`: `경제/민생` 22, `도덕성문제/본인재판회피` 16, `부동산정책` 14
  - 칸 이름은 공백을 뺀다. 이유 항목 이름 뒤의 `(+5)`·`(-3)` 증감 표시는 칸 이름에서 뺀다.

- [ ] **Step 1: 실패하는 시험을 쓴다.**
  - 위 값마다 `find(page, titleRe, row, column)`의 개수가 1, 값이 일치, `rect[0] > 0`인지 확인한다.
  - 15·16쪽에 줄 이름이 `/^\d{4}년|^\d{1,2}월/`인 칸이 없어야 한다(지난 조사 줄은 빼고, 이번 조사 줄은 `전체`로 바꾼다).
  - 15쪽 `전체` 줄에 71·64 값이 없어야 한다.
  - 잘린 매경 기사 판정을 확인한다.
    - 초록이어야 하는 숫자: 57%(두 군데), 31%(내란 아니다), 46%, 31%(잘된 판결), 42%, 35%, 29%, 10%, 22%, 16%, 14%
    - 71%, 64%는 초록도 빨강도 아니어야 한다.
    - 수치 불일치는 0이어야 한다.
- [ ] **Step 2:** 실행해서 실패를 확인한다. 기대 결과는 15쪽 `내란이다` 칸 0개로 FAIL이다.
- [ ] **Step 3: 고친다.**
  - 날짜 범위 줄("2024년 12월 10~12일", "11월 24~26일", "11월 4주(24~26일)")을 기간 줄로 인식한다.
  - 표마다 이번 조사 기간 줄을 `전체`로 남기고 나머지 기간 줄은 버린다. 이번 조사 기간은 1쪽 '조사기간'(2026년 11월 24~26일) 또는 표의 마지막 기간 줄로 정한다.
  - 15쪽처럼 옆으로 붙은 두 문항은 '사례수' 칸 묶음별로 나눈다. 기존 18쪽 처리와 같은 원리다.
  - 11쪽 이유 목록은 두 머리글('대통령 직무 수행 긍정/부정 평가 이유')의 x 위치로 좌우를 가른다. 그다음 줄마다 "항목 이름 … 숫자%"를 칸으로 만든다.
- [ ] **Step 4:** `node test/real_17380.test.mjs && node test/real_17369.test.mjs && node test/aipages.test.mjs && node test/statsformats.test.mjs`가 모두 통과해야 한다.
- [ ] **Step 5:** 커밋한다: `"갤럽 684호 결과표: 날짜 줄·붙은 표·좌우 이유 목록 읽기"`

### Task 5: 전체 재확인

**Files:** 없음(확인만). 결과는 담당자에게 보고하고, 메모리(`red-green-number-check`, 필요하면 새 메모)에 적는다.

- [ ] **Step 1:** `npm test`가 통과해야 한다. 마지막 줄까지 오류가 없어야 한다.
- [ ] **Step 2:** `node regress-saved.mjs after.json`을 실행하고 `baseline.json`과 비교한다(같은 start·quote끼리). 통과 기준은 다음과 같다.
  - 초록→회색/빨강이 0건이다.
  - 새 빨강은 각각 PDF를 직접 확인해 진짜 오류일 때만 허용한다. 하나라도 거짓이면 해당 Task로 돌아간다.
  - 잘려서 사라진 숫자는 따로 센다.
- [ ] **Step 3:** 17380 사례 2건의 본문 숫자 판정을 전후로 비교해 보고한다(초록·회색·빨강 개수).
- [ ] **Step 4:** 정확도를 계산한다. 기존 방식대로 하며, 90% 이상이어야 한다.
