# 구조 설명서 (2026-12-28)

처음 보는 사람이 "어디를 고치면 되는지", "고친 뒤 무엇으로 확인하는지"를 바로 찾도록 쓴 한 장짜리 지도다.
기능 요구사항은 `docs/REQUIREMENTS.md`, 예전 계획은 `docs/ROADMAP.md`에 있다.

## 1. 한 번의 검토가 흐르는 길

```text
[화면 public/index.html + review.js]
   │  PDF(_1 등록현황·_2 질문지·_3 결과통계표) + 기사 주소/본문
   ▼
[server.mjs  POST /api/reviews]
   ├─ PDF 읽기 ── extract_pdf.py (PyMuPDF·Tesseract) ── 읽은 결과는 저장해 다시 씀
   ├─ 기사 읽기 ── Playwright 브라우저 + lib/articletext.mjs(본문만 남기기) + lib/articleimages.mjs(그림)
   ├─ 규칙 검토 ── lib/review.mjs
   │     ├─ 법정 기재사항 ① ~ ⑫ ── lib/fields.mjs
   │     └─ 기사 숫자 ↔ PDF 숫자 ── lib/numbers.mjs (아래 2장)
   │           + 보조 규칙: namedcells·gapgreens·groupcells·articlegrid·foreignblock·surveys·pollscope …
   ├─ AI 확인(회색만, 초록으로 올릴 때도 프로그램이 칸 값을 다시 확인) ── lib/ai.mjs·aicells·aiimages·aipages·aired·careers
   ├─ 저장 ── SQLite(history.sqlite) + lib/storage.mjs(같은 파일은 한 부만)
   └─ 기록 ── lib/aibudget.mjs(AI 비용 장부·하루 상한) · lib/errorlog.mjs(오류 기록장) · lib/activity.mjs(행동 기록)
   ▼
[화면] 초록(일치)·빨강(숫자 틀림)·주황(누락 의심)·회색(자동 대조 못 함)·연보라(PDF에 없는 정보)
```

원칙: **판정은 프로그램이 한다. AI는 후보를 고르거나 글을 읽을 뿐이고, AI가 고른 칸도 프로그램이 값을 다시 맞춰 본다.**
AI 때문에 빨강이 생기는 일은 없다(초록으로 올리거나 회색으로 내리기만).

## 2. 숫자 대조 (lib/numbers.mjs)

`compareNumbers()`는 세 단계를 차례로 부른다.

| 단계 | 함수 | 하는 일 |
|---|---|---|
| ① 준비 | `prepareNumberCheck` | 결과표를 표 단위로 묶기, 표 이름이 기사 어디에 나오는지, 문장 나누기, 기사 숫자 뽑기, 다른 조사·다른 날짜 문장 찾기 |
| ② 숫자 하나 | `compareOneNumber` | 숫자마다 어느 표·줄·칸인지 고르고 값 비교 → 초록·빨강·회색과 이유(comparisonReason) |
| ③ 마무리 | `finishNumberCheck` | 이웃 숫자로 나중에 정하는 빨강, 지난 시점·다른 조사·사람 이름·나열 표 거르기, 여러 조사 기사 나누기 |

규칙마다 붙은 날짜 주석("2026-12-14 위키트리 17400 …")은 **그 규칙이 생긴 실제 기사**다. 지우지 말 것 —
규칙을 바꾸기 전에 그 기사가 여전히 맞게 나오는지 확인하는 단서다.

## 3. 파일 지도

| 곳 | 맡은 일 |
|---|---|
| `webservice/server.mjs` | 서버 시작, 로그인·보안 머리말, 기사 읽기, 검토 접수(`/api/reviews`), AI 나중에 돌리기, 검토 기록 열기 |
| `webservice/routes/auto.mjs` | 자동·반자동 모드: 등록현황으로 기사 찾기(네이버·AI 웹 검색·최초 공표 글) |
| `webservice/routes/feedback.mjs` | 담당자 수정·완료 표시·의견(노트)·의견 꾸러미 |
| `webservice/routes/sheet.mjs` | 구글 시트 '공표' 탭 기록 (쓰기·지우기는 담당자 단추 + 확인 창 뒤에만) |
| `webservice/routes/records.mjs` | 행동 기록·검토 꾸러미·오류 기록장·AI 비용 장부·정확도 |
| `webservice/lib/*.mjs` | 판정 규칙과 도구 (각 파일 첫 줄에 설명) |
| `webservice/extract_pdf.py` | PDF 글자·표 칸 읽기 |
| `webservice/public/review.js` | 화면 주 코드(결과 표시·PDF 보기·기사 색칠·수정·의견) |
| `webservice/public/automode.js`·`sheetlog.js`·`accuracy.js` | 자동 모드 화면·시트 기록 화면·정확도 |
| `scripts/` | 점검 도구(아래 4장) |
| `test/` | 시험 100여 개. `*.test.mjs`는 `npm test`가 저절로 찾는다 |

## 4. 고친 뒤 확인하는 법

| 무엇을 | 명령 | 통과 기준 |
|---|---|---|
| 시험 전부 | `npm test` (또는 `npm test -- 이름일부`) | 모두 통과. GitHub에 올리면 자동으로도 돈다(`.github/workflows/test.yml`) |
| 판정 회귀 | `node scripts/regress-reviews.mjs --save tmp/base.json` → 고친 뒤 `--against tmp/base.json` | 초록 감소 0·새 빨강 0 (규칙을 고친 경우 새 초록만) |
| 구조만 바꾼 경우 | 위 `--save`를 전후로 두 번 하고 파일 비교(`cmp`) | 바이트까지 같음 |
| PDF 리더를 고친 경우 | `--reextract` 를 붙여 위와 같이 | 같음 |
| 비슷한 표현 찾기 | `node scripts/regress-reviews.mjs --grep "정규식"` | 의견 하나 고칠 때 저장 기사 전체에서 같은 표현을 먼저 본다 |

## 5. 운영 중 문제 찾기

| 무엇이 | 어디서 |
|---|---|
| 서버 안 오류(AI 단계 실패·그림 받기·PDF 읽기·처리 못 한 오류) | `/data/errors.json` ← `GET /api/errors` ← `node scripts/health-check.mjs` ⑤ |
| 검토 실패·기사 못 읽음 비율, 저장 공간 | `node scripts/health-check.mjs` ①~④ (평일 아침 예약 작업이 돌림) |
| AI 비용(날짜별·기능별) | `node scripts/ai-cost.mjs` · 하루 상한 `NESDC_AI_DAILY_LIMIT_USD`(10달러) |
| 담당자 의견 | `node scripts/feedback-inbox.mjs` |

읽는 주소들은 로그인 대신 **의견 전용 열쇠**로만 열린다(`lib/feedbacktoken.mjs`의 허용 목록).

## 6. 바꾸면 안 되는 약속

- 빨강은 "숫자가 틀림"일 때만. 확실하지 않으면 회색.
- AI는 초록을 만들 수 있지만 프로그램이 칸 값을 다시 확인한 것만. AI가 빨강을 만들지 않는다.
- 구글 시트는 담당자가 단추를 누르고 확인 창까지 눌렀을 때만 쓴다. 남의 줄은 지우지 않는다.
- 비용을 줄이려고 초록이 줄어드는 변경은 담당자 결정 없이 하지 않는다.
