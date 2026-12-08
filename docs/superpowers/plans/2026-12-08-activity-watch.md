# 담당자 행동 기록 실시간 보기 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 화면 행동을 서버에 기록하고, 의견 전용 열쇠로 Claude가 기록과 최근 검토를 가져와 실시간으로 지켜본다.

**Architecture:** 화면의 작은 기록기가 5초마다 `POST /api/activity`로 보낸다. 서버는 SQLite `activity` 표에 7일 동안 둔다. 열쇠 통로 `GET /api/activity`·`POST /api/review-bundle`을 `scripts/watch-activity.mjs`가 3초마다 부르고, Claude는 그 출력을 Monitor로 읽는다.

**Tech Stack:** Node(express, node:sqlite), 기존 `lib/feedbackbundle.mjs`·`lib/zip.mjs`·`lib/feedbacktoken.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-08-activity-watch-design.md`

## Global Constraints

- 화면에 기록을 보여 주는 요소를 새로 만들지 않는다.
- 보관 7일, 화면 전송 5초·한 번에 최대 100건, detail 2KB 자르기, 지켜보기 3초 간격, 30분 무활동 자동 종료, review-bundle 한 번에 최대 10건, activity 조회 최대 500건.
- 비밀번호·입력 글자 기록 금지. 의견 글은 앞 40자만.
- 기록 전송 실패가 검토 흐름을 막지 않는다.

## Review Focus

- 기록 전송이 실패하거나 서버가 401을 줄 때 → 화면은 조용히 넘어가야 한다(401에 로그인 화면으로 튕기지 않기). Task 2 화면 시험에서 확인.
- 열쇠 없는 사용자가 `GET /api/activity` → 로그인 사용자는 쓸 수 있지만 로그인 안 한 요청은 401. Task 1 시험.
- 잘못된 형식(type 없음, 배열 아님, 100건 초과) → 400 또는 잘라서 저장, 서버 오류 없음. Task 1 시험.
- 같은 PDF 쪽을 빠르게 여러 번 → 1초 안 중복은 1건. Task 2 화면 시험.
- watch-activity를 껐다 켜기 → 커서 파일로 이어 읽어 같은 기록을 두 번 내지 않음. Task 3 시험.

---

### Task 1: 서버 기록 저장·열쇠 통로

**Files:**
- Create: `webservice/lib/activity.mjs`
- Modify: `webservice/server.mjs`, `webservice/lib/feedbacktoken.mjs`(ROUTES에 `GET /api/activity`, `POST /api/review-bundle`)
- Test: `test/activity.test.mjs`(npm test에 등록)

**Interfaces:**
- Produces: `createActivityStore(db, { now })` → `{ add(session, events) -> number, after(id, limit=500) -> { items, last }, prune(days=7) -> number }`; events 항목 `{ type:string, review_id?:string, detail?:object }`.
- `POST /api/activity` `{ session, events }` → `{ saved }`; `GET /api/activity?after=` → `{ items:[{id,at,session,type,review_id,detail}], last }`; `POST /api/review-bundle` `{ ids }` → zip(의견 없이, 묶음 형제 포함, 최대 10).

- [ ] 시험 작성: add/after 이어 읽기, detail 2KB 자르기, type 없는 항목 버림, 100건 초과 자름, prune가 8일 전 기록만 지움, 열쇠 경로 허용 목록에 두 경로 포함
- [ ] 실행해 실패 확인: `node test/activity.test.mjs`
- [ ] `lib/activity.mjs` 구현, 서버에 표·경로·시작 때와 하루 한 번 prune 연결, review-bundle은 기존 feedback-bundle 본문을 함수로 빼서 함께 씀
- [ ] 시험 통과 확인 + `npm test`
- [ ] 커밋

### Task 2: 화면 기록기

**Files:**
- Modify: `webservice/public/index.html`

**Interfaces:**
- Consumes: `POST /api/activity`
- Produces: 전역 `logActivity(type, detail = {}, reviewId = null)`

- [ ] 설계 표의 사건 12종을 해당 동작 지점에 연결(review_start, review_done, review_error, review_open, tab, select, pdf_view(1초 중복 제거), correction, note, ui_error, reload_prompt, page_open)
- [ ] 전송은 `plainFetch`(401에도 로그인 화면으로 보내지 않음), 5초 간격, 화면 떠날 때 `sendBeacon`
- [ ] 로컬 서버+프로그램용 브라우저로 검토 1건: 기록이 들어오는지, 새로 보이는 요소가 없는지, `/api/activity`를 막아도 검토가 끝나는지 확인
- [ ] 커밋

### Task 3: 지켜보기 스크립트·기억

**Files:**
- Create: `scripts/watch-activity.mjs`
- Modify: 기억 `feedback-inbox.md`
- Test: `test/activity.test.mjs`에 출력 줄 만들기 함수 시험

**Interfaces:**
- Consumes: Task 1 통로
- Produces: `describeEvent(item) -> string`(한국어 한 줄), 커서 파일 `feedback-inbox/.activity-cursor`, 꾸러미 폴더 `feedback-inbox/live-YYYYMMDD-HHMMSS/`

- [ ] describeEvent 시험(review_done 줄에 등록번호·초·색별 개수)
- [ ] 스크립트: 3초 폴링, 커서 이어 읽기, review_done이면 review-bundle 받아 `feedback-inbox.mjs`로 풀기, 30분 무활동 종료(`WATCH_IDLE_MS`로 시험 때 짧게)
- [ ] 로컬 서버에 대고 실행해 줄·꾸러미·종료 확인
- [ ] 커밋, 기억에 "지켜봐줘 → Monitor로 watch-activity" 절차 기록
