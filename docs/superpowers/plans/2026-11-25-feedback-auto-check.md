# 의견 자동 확인 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**목표:** 의견 전용 열쇠 + 가져오기 프로그램 + 평일 9시 예약 작업.
**설계:** `docs/superpowers/specs/2026-11-25-feedback-auto-check-design.md`
**기술:** Node 24 ESM, Express, `node:crypto`, Claude 앱 예약 작업.

## 지켜야 할 것
- 열쇠 원래 값은 저장소·대화에 남기지 않는다(지문만 코드에).
- 열쇠로 열리는 곳은 두 경로뿐, 꾸러미는 "새 의견만".
- 비밀번호가 없는 로컬 실행(APP_PASSWORD 없음)은 지금과 같다.

## 검토 때 볼 점
1. 열쇠로 `/api/reviews`, `/api/notes/counts` 외 GET, 꾸러미 `scope:"all"` 요청 → 막히거나 "새 의견만".
2. 틀린 열쇠·빈 열쇠·`Bearer` 뒤 공백 → 로그인 요구(401/리다이렉트).
3. 새 의견 0개 → 가져오기 프로그램은 zip을 만들지 않고 "새 의견 없음"으로 정상 종료.
4. 서버 연결 실패·열쇠 파일 없음 → 한국어 안내 후 실패 코드.

---

### 작업 1: 의견 전용 열쇠 (서버)
**파일:** 새 `webservice/lib/feedbacktoken.mjs`, 수정 `webservice/server.mjs:66-72, 489-491`, 테스트 `test/feedbacknotes.test.mjs`
**인터페이스:** `feedbackAgent(req, hashes = allowedHashes()) → boolean` — `Authorization: Bearer <43자 이상 base64url>`의 SHA-256이 허용 목록(코드 상수 + 환경변수 `FEEDBACK_TOKEN_SHA256` 쉼표 목록)에 있고 경로가 `GET /api/notes/counts` 또는 `POST /api/feedback-bundle`일 때만 true.
- [ ] 실패 테스트: 비밀번호 켠 서버(`APP_PASSWORD`, `FEEDBACK_TOKEN_SHA256`)에서 열쇠로 counts 200, 꾸러미 200(새 의견만, `scope:"all"`도 새 의견만), `/api/reviews` 401, 틀린 열쇠 401.
- [ ] 구현 → 통과 → 커밋.

### 작업 2: 의견 목록 표시
**파일:** `webservice/public/index.html` `renderNotes`
- [ ] "내려받음" → `Claude에게 전달됨 · <시각>`, "아직 안 내려받음" → `아직 전달 전`. 옆 브라우저로 확인 → 커밋.

### 작업 3: 가져오기 프로그램
**파일:** 새 `scripts/fetch-feedback.mjs`, 테스트 `test/feedbacknotes.test.mjs`
**동작:** 열쇠 = 환경변수 `FEEDBACK_TOKEN` 또는 `feedback-inbox/.token`; 주소 = `FEEDBACK_URL` 또는 운영 주소. counts → `fresh` 0이면 "새 의견 없음" 출력, 종료 0. 있으면 꾸러미를 `feedback-inbox/auto-YYYYMMDD-HHMM.zip`에 저장, `feedback-inbox.mjs` 실행. 마지막 줄 `NEW_NOTES=<수>`.
- [ ] 실패 테스트(작업 1의 테스트 서버 사용): 새 의견 2개 → zip 생성·풀림·`NEW_NOTES=2`; 다시 실행 → `NEW_NOTES=0`, zip 추가 없음; 열쇠 파일 없음 → 종료 1.
- [ ] 구현 → 통과 → 커밋.

### 작업 4: 열쇠 만들기·예약 작업 등록
- [ ] 열쇠 생성 → `feedback-inbox/.token`, 지문을 `feedbacktoken.mjs` 상수에 → 커밋(지문만).
- [ ] 예약 작업 `nesdc-feedback-auto` (평일 9:00) 등록. 지시문은 자체 완결: 가져오기 → 없으면 끝 → 있으면 worktree(`C:/NESDC_auto/<날짜>`, `webservice/node_modules`는 연결) 가지 `auto/feedback-<날짜>`에서 수정·검증(npm test, 판정 규칙) → 쉬운 한국어 보고 + 알림 → 배포는 승인 시 `git push origin HEAD:master`.

### 작업 5: 전체 확인
- [ ] `npm test` 통과, 로컬 서버로 열쇠 경로 확인, 화면 확인. 배포는 사용자 허락 후.
