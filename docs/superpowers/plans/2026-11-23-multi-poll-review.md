# 한 기사에 여러 조사 검토 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `_1`, `_2`, `_3` 칸에 PDF를 여러 개 넣고, 조사별 탭으로 판정과 AI 확인을 나눈다.

**Architecture:** 기사 문장을 조사별 구간으로 나누는 `surveys.mjs`를 만들고, 조사마다 기존 검토를 한 번씩 실행해 검토 기록을 따로 저장한다. 기록은 `group`으로 묶어 탭으로 보여 준다.

**Tech Stack:** Node.js, Express, `node:sqlite`, PyMuPDF, PDF.js, 단일 HTML 화면.

**Spec:** `docs/superpowers/specs/2026-11-23-multi-poll-review-design.md`

## Global Constraints

- 화면 문구와 오류는 한국어로 쓴다.
- 조사 4개, 업로드 합계 45MB까지 받는다. PDF 동시 추출은 3개까지다.
- 다른 조사·불분명 구간의 숫자는 초록·빨강으로 판정하지 않는다.
- 조사 1개 검토의 판정은 근거 없이 바뀌면 안 된다.
- AI에는 그 조사의 PDF와 그 조사 구간의 기사 글만 보낸다.
- 담당자 승인 전에는 저장(commit)·배포하지 않는다. 실제 PDF는 저장소에 넣지 않는다.

## Review Focus

1. 기사에 조사방법이 하나만 있고 등록과 다른 경우: 진짜 오류이므로 빨강을 유지한다.
2. 기사가 다른 방법을 지난 조사로만 언급한 경우: 두 조사 기사로 오인하지 않는다.
3. 넣은 조사 중 하나가 기사에 전혀 없는 경우: 기사에 나온 조사만 판정한다.
4. 파일 이름에 번호가 없는 PDF: 어느 조사인지 고르기 전에는 시작하지 않는다.
5. 묶음 일부 저장 실패: 일부 탭만 남지 않게 전부 취소한다.

---

### Task 1: 파일 묶기

**Files:** Create `webservice/public/surveygroups.mjs`; Test `test/multisurvey.test.mjs`

**Interfaces:** `fileNumber(name) -> string|null`, `groupSurveyFiles(files, assignments) -> { surveys, problems, unassigned }`, `surveyProblems(surveys) -> string[]`, `SURVEY_LIMITS`.

- [ ] 번호 맞춤, 번호 없는 파일, 다른 번호, 중복, 한도 시험 작성 후 실패 확인
- [ ] 구현 후 통과 확인

### Task 2: 기사 구간 나누기와 판정 연결

**Files:** Create `webservice/lib/surveys.mjs`; Modify `webservice/lib/review.mjs`, `numbers.mjs`, `accuracy.mjs`; Test `test/multisurvey.test.mjs`

**Interfaces:** `surveyProfile(pdfs)`, `surveySpans(text, own, siblings) -> { active, at(index), ownText }`, `reviewSources({ ..., siblings })`, `compareNumbers(text, pdfs, locate, spans)`, 다른 조사 숫자의 `comparisonReason: "other_survey"`.

- [ ] 두 조사 문장 분리, 조사 1개 입력, 혼합 방법, 지난 조사 언급, 진짜 방법 오류 시험 작성 후 실패 확인
- [ ] 구현 후 전체 시험 통과 확인

### Task 3: 서버 묶음 검토와 AI 분리

**Files:** Modify `webservice/server.mjs`, `webservice/lib/ai.mjs`, `webservice/lib/aiimages.mjs`; Test `test/multisurvey.test.mjs`

**Interfaces:** 요청 `surveys: [{ registration, questionnaire, statistics? }]`, 결과 `group: { id, members }`.

- [ ] 그림 조사 구분 시험 작성 후 실패 확인
- [ ] 조사별 검토, 전부 저장 또는 전부 취소, AI 분리 구현

### Task 4: 입력 목록과 조사별 탭

**Files:** Modify `webservice/public/index.html`

- [ ] 파일 추가·`✕`·묶음 확인·조사별 탭 구현
- [ ] 실제 파일 선택 창 흐름으로 확인

### Task 5: 실제 사례 검증

- [ ] 17372·17373 실제 PDF로 탭별 판정 확인
- [ ] 저장 기사 전체의 조사 1개 결과를 이전 코드와 비교
- [ ] `npm test`와 옆 브라우저 확인
