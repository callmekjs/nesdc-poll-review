# 보도기사 검토 웹서비스 (0단계 기초 프로토타입)

실제 기사 URL을 주면 헤드리스 브라우저(Playwright)로 그 페이지를 직접 열어서,
① 법정 기재사항(선거여론조사기준 제18조) 12개/5개 항목을 찾아 **빨간 네모**로
표시하고, ② 기사에 나온 수치를 결과표 데이터와 대조한 뒤, 전체 페이지
스크린샷 + 판정 결과를 보여준다.

[C:\NESDC_project\docs\ARTICLE_DISCOVERY.md](../docs/ARTICLE_DISCOVERY.md)에서 사람(Claude)이
브라우저로 직접 해보던 걸 자동화한 것이다.

## `viewer/`(오프라인 도구)와의 관계 — 중요

이건 **완전히 별개의 트랙**이다.

| | `viewer/index.html` | `webservice/` |
|---|---|---|
| 실행 환경 | 인터넷 없이, 설치 없이 (내부망 PC) | 인터넷 + Node 서버 + 실제 Chromium 필요 |
| 역할 | 표 데이터 검산(RULE-001~014), 보도기사 텍스트를 **사람이 붙여넣어** 검토 | 기사 **URL만 주면** 자동으로 열어서 분석·시각화 |
| 용도 | 실제 업무용(내부망 배포 대상) | 프로토타입 — "AI가 찾아서 보여주는" 흐름을 시험해보는 용도 |

`webservice/`는 내부망 PC에 배포할 수 없다(인터넷·설치가 필요하므로). 모니터링 요원의
인터넷이 되는 업무 PC에서, 기사 찾기·1차 확인 단계를 보조하는 도구로 쓰는 걸 염두에 두고
만들었다.

## 실행 방법

```powershell
cd webservice
npm install
npx playwright install chromium
npm start
```

브라우저에서 `http://localhost:4000` 접속 후, 기사 URL을 입력하고 "검사 실행"을 누르면 된다.
"결과표 데이터" 칸에 `../examples/17358_sample.json` 같은 bundle JSON을 올리면 수치
교차검증(RULE-102)도 함께 돈다.

## 구성

```text
server.mjs          Express 서버. POST /api/check { url, kind, wirelessPercentage?, tableValues? }
lib/highlight.mjs    핵심 로직 — Playwright로 페이지를 열고, engine/rules.mjs의 RULE-101/102를
                     돌린 뒤, 찾은 위치에 빨간 네모 오버레이를 그려 전체 페이지를 스크린샷한다
public/index.html    간단한 프런트엔드(폼 + 스크린샷/결과표 표시)
```

`engine/rules.mjs`(프로젝트 루트)를 그대로 가져다 쓴다 — 검산 로직은 두 트랙이 공유한다.

## 알려진 한계 (기초 프로토타입이라 아직 안 된 것)

- **인증·페이월이 있는 기사**는 못 연다(로그인 필요한 페이지 등).
- **봇 차단(WAF)**이 있는 사이트는 막힐 수 있다 — `docs/ARTICLE_DISCOVERY.md`에서 다룬
  `everynews.co.kr`은 일반 HTTP 요청은 막혔지만 실제 브라우저(Playwright)로는 열렸다. 더
  강한 차단을 쓰는 사이트는 여전히 막힐 수 있다.
- **URL을 미리 알아야 한다** — "최초/인용 보도를 검색해서 찾는" 단계(`docs/ARTICLE_DISCOVERY.md`
  참고)는 아직 자동화하지 않았다. 지금은 사람이 찾은 URL을 넣는 용도.
- **인증·속도 제한·동시 요청** 등 운영 환경에서 필요한 것들은 없다 — 혼자 로컬에서 써보는
  수준의 프로토타입이다.
- `tableValues` 업로드는 `docs/SCHEMA.md`의 bundle JSON 형식을 그대로 요구한다 — PDF에서
  자동으로 만들어주지 않는다(표 데이터는 여전히 사람이 입력하거나 `viewer/`에서 만든 JSON을
  가져와야 함).
