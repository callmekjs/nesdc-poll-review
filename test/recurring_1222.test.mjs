// 2026-12-22 담당자 결정: 되풀이되던 문제 가~라를 구조로 고침.
import { screenSource, squeezeCode } from "./serversource.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compareNumbers } from "../webservice/lib/numbers.mjs";
import { surveySpans, surveyProfile } from "../webservice/lib/surveys.mjs";

const cell = (title, row, column, value, page = 7) => ({ value, unit: "%", raw: String(value), table_title: title, row_label: row, column_label: column,
  context: `${title} / ${row} / ${column}`, page, rect: [page, value, page + 1, value + 1], source: "detected_table", table_id: `${page}:0` });
const registration = { pages: [{ text: "조사일시 2026-12-18 2026-12-19 조사일수 2일" }] };
const approval = { table_values: [cell("국정 평가", "전체", "긍정평가", 29.4), cell("국정 평가", "전체", "부정평가", 68.3)] };
const one = (text, quote) => compareNumbers(text, { statistics: approval, registration }).find(x => x.article?.quote === quote);

// 가: 어림 표현은 화면에서 '못 읽은 회색'과 따로 보인다(판정은 그대로), 자동 모드 목록의 회색 수에서도 뺀다.
const html = screenSource(), code = screenSource({ compact: true });
assert.ok(code.includes(squeezeCode("function approxNum(f){return f.status==='추가 확인 필요'&&!outsidePdf(f)&&f.comparisonReason==='approximate_expression';}")));
assert.ok(code.includes(squeezeCode("approxNum(f)?'approx'")));
assert.match(html, /<span class="mark approx">어림 표현<\/span>/);
const auto = squeezeCode(readFileSync(new URL("../webservice/public/automode.js", import.meta.url), "utf8"));
assert.match(auto, /x\.comparisonReason!=='approximate_expression'/);

// 다 ①: 소수점 없는 10 단위 숫자 + 아래로·위로·까지 오르내림은 기준선(어림 표현). 소수점 있는 값은 예전대로.
assert.equal(one("이 대통령 긍정 평가가 30% 아래로 떨어졌다.", "30%").comparisonReason, "approximate_expression");
assert.equal(one("이 대통령 긍정 평가가 40%까지 올랐다.", "40%").comparisonReason, "approximate_expression");
assert.equal(one("이 대통령 긍정 평가가 29.4%까지 떨어졌다.", "29.4%").status, "충족·일치");
// 다 ②: 빨강 안전장치 — 낱말 목록에 없는 지난 시점 표현("석 달 앞서")이 앞에 있으면 빨강으로 단정하지 않는다.
const guarded = one("석 달 앞서 실시한 같은 기관 조사에서는 긍정 평가가 35.2%였다.", "35.2%");
assert.notEqual(guarded.status, "수치 불일치", JSON.stringify(guarded));
// 지난 시점과 견준 이번 값(보다·대비)은 그대로 빨강이다 — 진짜 빨강을 놓치지 않는다.
assert.equal(one("이 대통령 평가는 직전 조사보다 떨어진 긍정 31.2%였다.", "31.2%").redGuard, undefined); // 안전장치는 끼어들지 않음(회색은 기존 규칙)
assert.equal(one("이 대통령 긍정 평가는 31.2%였다.", "31.2%").status, "수치 불일치");

// 나: 함께 검토한 다른 조사 PDF의 % 값 목록을 조사 구분에 붙인다(다른 조사가 모두 결과표를 가졌을 때만).
const pdf = (agency, number, values) => ({ registration: { pages: [{ text: `등록번호 ${number} 조사의뢰자 ${agency} 조사기관명 ${agency}` }] },
  statistics: { table_values: values.map(v => cell("국정 평가", "전체", "긍정평가", v)) } });
const own = surveyProfile(pdf("코리아정보리서치", "17412", [29.1, 70.4]));
const sibling = surveyProfile(pdf("조원씨앤아이", "17409", [29.4, 68.3]));
assert.deepEqual(own.percents, [29.1, 70.4]);
const text = "코리아정보리서치 조사에서 긍정 29.1%였다. 조원씨앤아이 조사에서는 긍정 29.4%였다.";
const spans = surveySpans(text, own, [sibling]);
assert.deepEqual(spans.siblingPercents.get(29.4), ["17409"]);
assert.ok(spans.ownPercents.has(70.4));
assert.equal(surveySpans(text, own, [{ ...sibling, percents: null }]).siblingPercents, undefined); // 결과표 없는 다른 조사가 있으면 쓰지 않음

// 라: 비슷한 표현을 저장 기사 전체에서 찾는 도구(--grep).
const regress = readFileSync(new URL("../scripts/regress-reviews.mjs", import.meta.url), "utf8");
assert.match(regress, /const grep = arg\("--grep"\)/);
console.log("recurring_1222 ok");
