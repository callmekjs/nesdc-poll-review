# 선거여론조사 자동 검토 시스템 — 0단계: 통계표 검산 엔진

원본 요구사항·실제 검토 경험 인수인계 문서는 [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md)에 있습니다.
전체 개발 단계 계획은 [docs/ROADMAP.md](docs/ROADMAP.md)를 참고하세요.

이 저장소의 현재 상태: **PDF를 아직 읽지 않습니다.** 사람이 표를 구조화된 JSON으로 옮기면
(형식은 [docs/SCHEMA.md](docs/SCHEMA.md)), 그 숫자를 검산하는 규칙 엔진만 구현되어 있습니다.
PDF 추출은 1단계입니다.

## 왜 이렇게 만들었나

- **설치 없이 실행**: 엔진은 의존성이 전혀 없는 순수 JavaScript(`engine/rules.mjs`)입니다.
  Node.js로 CLI를 돌리거나(`node cli.mjs`), `viewer/index.html`을 브라우저로 더블클릭해서 열면
  인터넷 연결이나 설치 없이 바로 동작합니다.
- **AI가 숫자를 추측하지 않음**: 모든 판정은 반올림 구간(interval) 계산 등 검증 가능한 산술
  규칙으로만 내려집니다. `docs/REQUIREMENTS.md` §15의 금지사항(근거 없는 오류 판정 금지 등)을
  코드 수준에서 지키기 위한 구조입니다.
- **판정은 4단계**: 오류 확인 / 추가 확인 필요 / 정상·설명 가능 / **검사 불가**(원본 요구사항의
  3단계에 "데이터가 부족해 판정할 수 없음" 상태를 추가— 확신 없는 결과를 오류로 둔갑시키지 않기 위함).

## 빠른 시작

```powershell
node test/rules.test.mjs
```

```powershell
node cli.mjs examples/17324_sample.json --csv
```

브라우저 뷰어(파일 하나로 끝나는 오프라인 UI, JSON 붙여넣기/업로드 → 결과 표):

```powershell
Start-Process viewer\index.html
```

`viewer/index.html`은 `viewer/template.html` + `engine/rules.mjs`를 합쳐 자동 생성됩니다.
엔진 코드를 고치면 반드시 다시 빌드하세요:

```powershell
node viewer/build.mjs
```

## 디렉터리 구조

```text
engine/rules.mjs        핵심 규칙 엔진 (의존성 없음, Node·브라우저 공용 ES 모듈)
test/rules.test.mjs     README 실제 사례 + TEST-001~008 회귀 테스트
cli.mjs                 JSON 입력 → 콘솔 표 + JSON/CSV 결과 파일
examples/                입력 JSON 예시 3종 (17324, 16847, 임실군 사례)
viewer/template.html    뷰어 UI 원본 (사람이 수정하는 파일)
viewer/build.mjs        template.html + rules.mjs → index.html 빌드 스크립트
viewer/index.html       빌드 결과물 — 이 파일만 내부망 PC에 복사해서 쓰면 됨
scripts/serve.mjs       (개발용) 로컬 정적 서버 — 실사용에는 필요 없음
docs/SCHEMA.md          입력 JSON 형식 정의
docs/ROADMAP.md         단계별 개발 계획
docs/REQUIREMENTS.md    원본 인수인계 문서(실제 검토 사례, 규칙 설계 원문)
```

## 구현된 규칙

| 규칙 | 내용 | 비고 |
|---|---|---|
| RULE-001 | 조사완료 사례수 합계 (정확히 일치해야 함) | |
| RULE-002 | 가중 적용 사례수 합계 (반올림 구간 허용) | |
| RULE-003 | 행별 백분율 합계 ≈ 100% | 반올림 구간 + 경계값 근접 여부 표시 |
| RULE-004 | 소계 검산 (소계 = 구성항목 합) | |
| RULE-005 | 조건부 문항(분기) 사례수 검증 | |
| RULE-009 | 소표본 경고 (n<30, 통계적 주의 기준) | 법령 기준 아님 |
| RULE-010 | 가중치 집중도 (가중/완료 비율, 등록현황 가중값 범위 대조 선택적 지원) | |
| RULE-011 | 외부 조사 비교 (이표본 비율 z검정) | 단정하지 않고 "추가 확인 필요"로만 분류 |
| RULE-014 | 전체·권역 가중평균 역산 검증 | 검토 과정에서 추가 제안한 규칙(원본 문서에는 없음) |

**아직 구현하지 않음** (PDF/문서 구조 비교가 필요해 1단계 이후): RULE-006(문항 일치),
RULE-007(누락 문항), RULE-008(교차표 간 동일 집단 검증), RULE-012(지역 코드 검증),
RULE-013(선거결과 교차검증). 상세 이유는 `docs/ROADMAP.md` 참고.

## 테스트 현황

`node test/rules.test.mjs` 기준 20개 테스트 모두 통과. README(`docs/REQUIREMENTS.md`)의
TEST-001, 002, 003, 005, 006, 008과 실제 사례(17324 §4.4/§4.5, 16847 §5.2/§5.4/§5.5,
임실군 §6.3/§6.4)를 그대로 회귀 테스트로 옮겼습니다. TEST-004/007(문항 누락, 후보 명단 차이)은
문서 구조 비교가 필요해 1단계로 미뤘습니다.
