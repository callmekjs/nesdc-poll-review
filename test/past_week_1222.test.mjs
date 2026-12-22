// 2026-12-22 담당자 결정 — "전주(42.1%)", "지난주 35%", "전주 41.7%에서"처럼 지난주 값은 회색 대신 지난 시점(연보라).
// "전주보다 0.5%p 상승", "전주 대비 -0.01%"처럼 지난주와 비교한 이번 값·증감은 지난 시점이 아니다.
import assert from "node:assert/strict";
import { articlePeriod } from "../webservice/lib/numbers.mjs";

const own = { dates: [{ year: 2026, month: 12, day: 15 }, { year: 2026, month: 12, day: 17 }] };
const past = before => { const p = articlePeriod(before, own); return Boolean(p && !p.current); };

for (const before of [
  "40대 긍정평가는 28.5%로 전주(",                 // 코리아정보리서치 17412
  "부정평가는 50.5%로 전주(",
  "지지율은 지난주 ",                             // 갤럽 17414
  "직무 수행 긍정 평가는 31%로 전주(",
  "민주당은 전주 ",                               // 리얼미터 17385 "전주 41.7%에서"
  "긍정평가는 전주 ",                             // "전주 37.3%보다"
  "30대의 국정운영 긍정평가는 지난 주 ",
]) assert.ok(past(before), `지난 시점이어야 함: ${before}`);

for (const before of [
  "긍정평가는 전주보다 ",                          // "전주보다 0.5%p"
  "94주 연속 상승 멈춰(11.30 기준 전주 대비 ",
  "전주보다 소폭 하락한 ",
  "전주 시민의 ",                                 // 지명 전주
  "전북 전주에서 ",
]) assert.ok(!past(before), `지난 시점이 아니어야 함: ${before}`);

console.log("past_week_1222 ok");
