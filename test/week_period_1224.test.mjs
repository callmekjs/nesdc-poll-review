// 주차 시점(2026-12-24): "6월 4주 조사에서 41%"·"12월 1주(40%)"·"둘째 주 35%"는 지난 시점, 이번 조사 주는 이번 값.
import assert from "node:assert/strict";
import { articlePeriod } from "../webservice/lib/numbers.mjs";
const own = { dates: [{ year: 2026, month: 12, day: 15 }, { year: 2026, month: 12, day: 16 }, { year: 2026, month: 12, day: 17 }] }; // 12월 3주
const past = before => { const p = articlePeriod(before, own); return Boolean(p && !p.current); };
assert.ok(past("최근 6개월 추이를 보면 6월 4주 조사에서 민주당은 "));
assert.ok(past("직전 조사인 12월 1주("));
assert.ok(past("긍정 평가는 지난 12월 2주 차 조사에서 "));
assert.ok(past("10월 넷째 주에는 찬성 "));
assert.ok(past("긍정률은 12월 첫째 주 40%에서 둘째 주 "));          // 달 생략 주차는 앞의 달
assert.ok(past("무당층 28%로 나타났다. 전주(민주당 "));             // 괄호 속 이름
// 이번 조사 주·비교 표현은 지난 시점이 아니다
assert.ok(!past("12월 첫째 주 40%, 둘째 주 35%, 셋째 주 "));
assert.ok(!past("한국갤럽의 이번 12월 3주차 조사 결과 40대에서 "));
assert.ok(!past("12월 2주 대비 "));
assert.ok(!past("12월 2주보다 4%p 오른 "));
// 그림·표 이름표(periodRowName 쪽)에는 주차 계산을 쓰지 않는다
assert.equal(articlePeriod("12월 2주", own, { weeks: false }), null);
console.log("week_period_1224 ok");
