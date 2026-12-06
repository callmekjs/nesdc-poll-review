# 질문지 후보자 경력 사실 확인 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 질문지(_2)의 "이름 현/전 경력" 보기마다 AI 웹 검색으로 사실 여부를 확인하고, 서버가 근거 페이지를 직접 열어 근거 문장이 있는지 확인한 뒤 화면에 초록/주황/회색으로 보여 준다.

**Architecture:** 프로그램이 경력 줄을 뽑고(`lib/careers.mjs`), AI(OpenAI Responses API + web_search)가 줄마다 판정·근거·링크를 내면(`lib/ai.mjs`), 프로그램이 링크 본문에서 이름·근거 문장을 확인해 판정을 확정하거나 내린다(`lib/careers.mjs`). 서버는 검토 때 다른 AI 작업과 동시에 돌려 `ai.careerCheck`에 저장하고, 화면은 점검 항목 아래 상자로 그린다.

**Tech Stack:** Node 24 ESM, Express, 내장 fetch, Playwright(기존 공유 브라우저), node:assert 시험 스크립트(`npm test` 연결).

**Spec:** `docs/superpowers/specs/2026-12-06-candidate-career-check-design.md`

## Global Constraints

- 빨강 판정 금지. 상태는 `"확인됨"`(초록) / `"다르게 나옴"`(주황, 화면 문구 "확인 필요") / `"못 찾음"`(회색) / `"확인 못 함"`(회색, 키 없음·꺼짐·상한 초과·오류).
- 경력 줄 상한 30. 동시 요청 최대 8. 요청 하나 90초 상한.
- 끄기: 환경 변수 `NESDC_AI_CAREER_CHECK=0`. `OPENAI_API_KEY` 없으면 "확인 못 함".
- 웹 검색 도구: `tools: [{ type: "web_search", user_location: { type: "approximate", country: "KR" } }]`, 엔드포인트 `${BASE}/responses`, 모델은 `currentModel()`.
- 근거 페이지 열기는 `assertPublicUrl`(lib/urlguard.mjs)을 통과한 http(s) 주소만, 리다이렉트도 단계마다 검사.
- 사용자에게 보이는 글은 쉬운 한국어. 코드 주석에 날짜(2026-12-06)와 이유.

## Review Focus

1. 동명이인 페이지(이름은 있는데 다른 사람·다른 직책) → "확인됨"이 되면 안 됨: 근거 문장에 경력 핵심 낱말이 없으면 "못 찾음". (Task 2 시험)
2. AI가 근거 문장을 살짝 바꿔 적음(따옴표·띄어쓰기·말줄임표) → 공백·따옴표·말줄임표 무시하고 비교, 그 이상 다르면 "못 찾음". (Task 2 시험)
3. 링크가 내부망·사설 IP·파일·로그인 페이지 → 열지 않고 "못 찾음"(이유 기록). (Task 3 시험: `loadPage`가 `assertPublicUrl` 실패 시 null)
4. 질문지에 경력 줄이 없는 조사(대부분) → AI를 부르지 않고 상자도 숨김. (Task 1·4 시험)
5. AI 답이 JSON이 아니거나 요청에 없던 줄 번호 → 그 줄은 "확인 못 함", 다른 줄은 정상. (Task 3 시험)

---

### Task 1: 질문지에서 경력 줄 찾기

**Files:**
- Create: `webservice/lib/careers.mjs`
- Create: `test/fixtures/career-17070-questionnaire.txt` (17070 질문지 텍스트: `feedback-inbox/auto-20261206-150247-5bc079e5/사례_17070_094e10f5/review.json`의 `pdfs.questionnaire.pages[].text`를 `\n`으로 이어 저장)
- Test: `test/career_check_1206.test.mjs`

**Interfaces:**
- Produces: `findCareerLines(questionnaire) -> Array<{ id: string, question: string, election: string, name: string, party: string|null, tense: "현"|"전", career: string, raw: string }>` — `questionnaire`는 `{ pages: [{ text }] }`. `id`는 `"career-<순번>"`. 상한 30을 넘으면 31번째부터 `{ ..., overLimit: true }`.

- [ ] **Step 1: 실패하는 시험 작성** (`test/career_check_1206.test.mjs`)

```js
const lines = findCareerLines({ pages: [{ text: readFileSync(fixture, "utf8") }] });
assert.deepEqual(lines.map(l => [l.name, l.tense, l.career]), [
  ["강삼영", "현", "강원민주진보교육감단일후보(강삼영, 최승기 참여 단일화추진위선출)"],
  ["박현숙", "현", "한라대학교 조교수"],
  ["신경호", "현", "반전교조연대 단일후보(신경호,유대균,조백송,김익중 참여)"],
  ["최광익", "전", "강원도교육감직인수위원장"],
]);
assert.ok(lines.every(l => l.question === "문6" && /강원특별자치도교육감 선거/.test(l.election)));
// 정당+이름만("1) 더불어민주당 김동구")·'투표할 후보가 없다'·정당 보기는 제외
assert.equal(findCareerLines({ pages: [{ text: "문8. 이번 태백시장 선거에\n 1) 더불어민주당 김동구\n 2) 국민의힘 이상호\n 98) 투표할 후보가 없다" }] }).length, 0);
// 한 줄에 '현 …, 전 …' 두 경력 → 두 줄
assert.equal(findCareerLines({ pages: [{ text: "문3. 이번 ○○시장 선거에\n 1) 국민의힘 홍길동 현 ○○시의원, 전 ○○구청장" }] }).length, 2);
// 경력 줄이 없는 질문지
assert.deepEqual(findCareerLines({ pages: [{ text: "문1. 정당 지지도\n 1) 더불어민주당\n 2) 국민의힘" }] }), []);
assert.deepEqual(findCareerLines(null), []);
```

- [ ] **Step 2: 실행해 실패 확인** — `node test/career_check_1206.test.mjs` → `findCareerLines` 없음 오류.
- [ ] **Step 3: `findCareerLines` 구현** — 보기 줄 `^\s*\d{1,2}\)\s*(정당명\s+)?(한글 2~4자 이름)\s+(현|전)\s+(.+)$`; 정당명은 선택. 줄 앞쪽의 가장 가까운 `문\d+(-\d+)?\.` 머리를 `question`, 그 머리 문장에서 `이번 (.+?) 선거` 를 `election`. 경력 안의 `, (현|전) ` 으로 나눔(괄호 안 쉼표는 나누지 않음). `[PROG …]` 꼬리 제거. 같은 이름+경력은 한 번만.
- [ ] **Step 4: 실행해 통과 확인** — `node test/career_check_1206.test.mjs` → 통과.
- [ ] **Step 5: 커밋** — `git add webservice/lib/careers.mjs test/career_check_1206.test.mjs test/fixtures/career-17070-questionnaire.txt && git commit -m "후보자 경력 줄 찾기"`

### Task 2: 근거 확인(프로그램 판정 확정)

**Files:**
- Modify: `webservice/lib/careers.mjs`
- Test: `test/career_check_1206.test.mjs`

**Interfaces:**
- Consumes: Task 1의 경력 줄 객체.
- Produces: `groundCareerAnswer(line, answer, pageText) -> { status, quote, url, note, reason }` — `answer`는 AI 답 `{ verdict: "confirmed"|"different"|"not_found", quote, url, note }`, `pageText`는 그 링크 본문(못 열었으면 `null`). `status`는 Global Constraints의 네 값 중 하나.

- [ ] **Step 1: 실패하는 시험 추가**

```js
const line = { name: "박현숙", tense: "현", career: "한라대학교 조교수" };
const page = "… 한라대학교 사회복지학과 박현숙 조교수는 …";
const ok = groundCareerAnswer(line, { verdict: "confirmed", quote: "한라대학교 사회복지학과 박현숙 조교수", url: "https://a.kr/1", note: "" }, page);
assert.equal(ok.status, "확인됨");
// 공백·따옴표·말줄임표 차이는 허용
assert.equal(groundCareerAnswer(line, { verdict: "confirmed", quote: "“한라대학교  사회복지학과 박현숙 조교수…”", url: "https://a.kr/1" }, page).status, "확인됨");
// 페이지에 근거 문장 없음(지어냄) → 못 찾음
assert.equal(groundCareerAnswer(line, { verdict: "confirmed", quote: "박현숙 한라대 교수 임용", url: "https://a.kr/1" }, page).status, "못 찾음");
// 이름은 있지만 근거 문장에 경력 핵심 낱말(한라대·조교수) 없음(동명이인) → 못 찾음
assert.equal(groundCareerAnswer(line, { verdict: "confirmed", quote: "박현숙 원장", url: "https://a.kr/2" }, "강릉 박현숙 원장 인터뷰").status, "못 찾음");
// 다르게 나옴: 페이지에 이름+근거 있으면 유지, note 보존
const diff = groundCareerAnswer(line, { verdict: "different", quote: "박현숙 한라대학교 부교수", url: "https://a.kr/3", note: "조교수가 아니라 부교수" }, "… 박현숙 한라대학교 부교수 …");
assert.deepEqual([diff.status, diff.note], ["다르게 나옴", "조교수가 아니라 부교수"]);
// 페이지 못 엶 → 못 찾음 + 이유
assert.match(groundCareerAnswer(line, { verdict: "confirmed", quote: "x", url: "https://a.kr/4" }, null).reason, /열지 못/);
assert.equal(groundCareerAnswer(line, { verdict: "not_found", quote: "", url: "" }, null).status, "못 찾음");
```

- [ ] **Step 2: 실행해 실패 확인.**
- [ ] **Step 3: `groundCareerAnswer` 구현** — 비교는 공백·따옴표(“”‘’"')·말줄임표(…, ...)를 지운 뒤 포함 여부. 핵심 낱말 = 경력을 공백·괄호로 나눈 2글자 이상 토막에서 끝말(학교→'대학교'는 '대'로도 인정: `한라대학교`↔`한라대`)을 고려한 것 중 하나 이상이 근거 문장에 있을 것; "다르게 나옴"은 이름+근거 문장만 요구.
- [ ] **Step 4: 실행해 통과 확인.**
- [ ] **Step 5: 커밋** — `git commit -am "후보자 경력 근거 페이지 확인"`

### Task 3: AI 웹 검색 호출

**Files:**
- Modify: `webservice/lib/ai.mjs`
- Test: `test/career_check_1206.test.mjs`

**Interfaces:**
- Consumes: Task 1 `findCareerLines`, Task 2 `groundCareerAnswer`.
- Produces: `checkCareersWithAi(lines, { surveyDate, region }, { loadPage, request = fetchResponses }) -> Promise<{ state: "used"|"off"|"skipped"|"unavailable", model, items: Array<line & { status, quote, url, note, reason }>, usage, searches }>`.
  `loadPage(url) -> Promise<string|null>`(본문 글자), `request(body) -> Promise<응답 JSON>`(시험용 주입).

- [ ] **Step 1: 실패하는 시험 추가** — `request`에 가짜 응답을 넣어:
  - 줄 2개 중 하나는 `output_text`가 정상 JSON(`{"verdict":"confirmed","quote":…,"url":…,"note":""}`), 하나는 JSON 아님 → 결과 `items[0].status === "확인됨"`(가짜 `loadPage`가 근거 포함 본문 반환), `items[1].status === "확인 못 함"`.
  - `lines`가 빈 배열 → `state === "skipped"`, `request` 호출 0번.
  - `process.env.NESDC_AI_CAREER_CHECK = "0"` → `state === "off"`, 모든 줄 "확인 못 함".
  - 31번째 줄(`overLimit`) → AI 호출 없이 "확인 못 함", reason에 "30개".
  - `request`에 넘긴 body가 `tools[0].type === "web_search"`, `tools[0].user_location.country === "KR"`을 가짐.
- [ ] **Step 2: 실행해 실패 확인.**
- [ ] **Step 3: `checkCareersWithAi` 구현** — 줄마다 요청 1번(`splitIntoLanes`처럼 8개 동시), `AbortSignal.timeout(90000)`. 지시문: 사실 확인만, 근거 문장은 페이지 원문 그대로, 선관위·대학·기관·언론 순 우선, '현'은 조사일(`surveyDate`) 기준, JSON 한 덩어리로만 답. 답의 `url`은 `url_citation` 주석 중 하나와 같을 때만 인정(아니면 첫 인용 주소를 씀; 인용 없으면 "못 찾음"). `searches` = `web_search_call` 개수 합.
- [ ] **Step 4: 실행해 통과 확인.**
- [ ] **Step 5: 커밋** — `git commit -am "후보자 경력 AI 웹 검색"`

### Task 4: 서버 연결과 근거 페이지 열기

**Files:**
- Modify: `webservice/server.mjs` (reviewOneSurvey의 AI 단계 `Promise.all` 근처, `suggestion.pageRead` 저장 줄 근처)
- Test: `test/career_check_1206.test.mjs`

**Interfaces:**
- Consumes: Task 3 `checkCareersWithAi`, Task 1 `findCareerLines`.
- Produces: 검토 결과 `ai.careerCheck = { state, model, items, usage, searches, ms }` (경력 줄 없으면 `ai.careerCheck` 없음).

- [ ] **Step 1: 실패하는 시험 추가** — `server.mjs` 원문에서 `checkCareersWithAi(` 호출과 `suggestion.careerCheck =` 저장이 있는지, `loadCareerPage`가 `assertPublicUrl`을 부르는지 정규식으로 확인.
- [ ] **Step 2: 실행해 실패 확인.**
- [ ] **Step 3: 구현** — `loadCareerPage(url)`: `assertPublicUrl` 통과 후 `fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15000) })`로 최대 5번 리다이렉트를 단계마다 검사, HTML이면 `htmlToText`(server.mjs 기존 함수); 글자가 200자 미만이면 공유 브라우저(`getBrowser`)+`guardedGoto`로 다시 열어 `document.body.innerText`; 실패는 `null`. 경력 줄은 `findCareerLines(pdfs.questionnaire)`, `surveyDate`는 등록현황 조사일시 문자열, 다른 AI 작업과 같은 `Promise.all`에 `timed("ai_career", …)`로 넣는다.
- [ ] **Step 4: 실행해 통과 확인 후 `npm test` 전체 통과.**
- [ ] **Step 5: 커밋** — `git commit -am "검토 때 후보자 경력 확인 연결"`

### Task 5: 화면 상자

**Files:**
- Modify: `webservice/public/index.html` (`id="checklistBox"` 상자 바로 뒤, `renderFindings()`에서 함께 그림)
- Test: `test/career_check_1206.test.mjs`

**Interfaces:**
- Consumes: `current.ai.careerCheck`.

- [ ] **Step 1: 실패하는 시험 추가** — index.html에 `id="careerBox"`, `function renderCareers`, 링크가 `target="_blank" rel="noopener noreferrer"`, 칩 문구 "확인됨"/"확인 필요"/"못 찾음"이 있는지.
- [ ] **Step 2: 실행해 실패 확인.**
- [ ] **Step 3: 구현** — 제목 "후보자 경력 확인 (AI 인터넷 검색 · 참고용)" + 줄마다 `문항 · 이름 · 현/전 경력 | 칩 | 근거 문장 | 출처 링크`, "다르게 나옴"은 note를 칩 옆에, "못 찾음"·"확인 못 함"은 reason. 색: 초록=기존 good, 주황=새 `.ck-warn`(#b35900 계열), 회색=기존 review. `careerCheck` 없으면 숨김. 모든 값은 `esc()`.
- [ ] **Step 4: 실행해 통과 확인 후 임시 서버에 17070 결과(모의 careerCheck 포함)를 넣어 Playwright로 화면 캡처해 눈으로 확인.**
- [ ] **Step 5: 커밋** — `git commit -am "후보자 경력 확인 화면 상자"`

### Task 6: 실제 AI 시범(17070)과 보고

**Files:**
- Create: 스크래치패드 `career/run.mjs` (저장소에 넣지 않음)

- [ ] **Step 1:** 17070 질문지로 `findCareerLines` → `checkCareersWithAi`(실제 키, 서버와 같은 `loadCareerPage` 동작)를 1회 실행, 줄마다 상태·근거·링크·걸린 시간·토큰·검색 횟수 출력.
- [ ] **Step 2:** 근거 링크를 직접 열어 "확인됨"이 정말 맞는지 하나씩 확인(틀린 초록 0 확인).
- [ ] **Step 3:** 담당자에게 결과·시간·비용 보고 후 배포 승인 받기(배포는 승인 뒤에만).
