// 2026-12-23 전반 QA(회색 줄이기·틀린 초록 4개) 시험
import assert from "node:assert/strict";
import { foreignBlocks, guardForeignBlocks } from "../webservice/lib/foreignblock.mjs";
import { greenGaps } from "../webservice/lib/gapgreens.mjs";
import { compareNumbers } from "../webservice/lib/numbers.mjs";
import { topicStems } from "../webservice/lib/namedcells.mjs";

// 1) 다른 조사·지난 회차 괄호
const own = [{ month: 12, day: 20 }, { month: 12, day: 21 }];
const kinds = (text, sample = 1093) => foreignBlocks(text, sample, own).map(b => b.kind);
assert.deepEqual(kinds("한길리서치의 직전 조사(쿠키뉴스 의뢰, 12~14일 조사, 표본오차는 95% 신뢰수준에서 ±3.1%p)와 비교하면"), ["other_period"]);
assert.deepEqual(kinds("11월 2차 조사(폴리뉴스·KNA25 공동 의뢰, 11월 22~23일 조사, 무선 95.6%+유선 4.4% 자동응답 조사)와 견주면"), ["other_period"]);
assert.deepEqual(kinds("‘잘하고 있다’가 직전 11월 4주차 조사(11월 28~30일·2001명)대비 6.4%p 급락한 29.4%", 2001), ["other_period"]);
assert.deepEqual(kinds("12월 1주차 국정수행 평가 주간집계 결과(11월 30일~12월 4일 닷새간·전국 성인남녀 2510명·표본오차 95% 신뢰수준 ±2.0%포인트(p))에 따르면", 1000), ["other_survey"]);
// 이번 조사 설명 괄호는 건드리지 않는다
assert.deepEqual(kinds("한길리서치가 실시한 조사(12월 20~21일, 전국 성인남녀 1093명, 무선 ARS, 표본오차 95% 신뢰수준 ±3.0%p)에서"), []);
assert.deepEqual(kinds("한국갤럽 ‘12월 1주’ 조사(무선전화면접·표본오차 95% 신뢰수준에 ±3.1%포인트)에서"), []);
assert.deepEqual(kinds("‘공소 취소’ 응답은 서울(조사완료 사례수 204명) 50.1%"), []);
// 괄호 속 초록(신뢰수준 95%)은 연보라로, 지난 시점 줄과 맞은 초록은 그대로
{
  const text = "한길리서치의 직전 조사(쿠키뉴스 의뢰, 12~14일 조사, 표본오차는 95% 신뢰수준에서 ±3.1%p)와 비교하면 긍정평가는 29.8%에서 34.1%로 높아졌다.";
  const at = q => text.indexOf(q);
  const fs = [
    { id: "number-1", status: "충족·일치", article: { start: at("95%"), end: at("95%") + 3, quote: "95%" }, registrationField: "confidence", pdf: { role: "registration" } },
    { id: "number-2", status: "충족·일치", article: { start: at("34.1%"), end: at("34.1%") + 5, quote: "34.1%" }, pdf: { role: "statistics", row: "전체" } },
  ];
  const pdfs = { registration: { pages: [{ number: 1, method: "text", text: "조사일시 2026-12-20 14 시 ~ 2026-12-21 표본의 크기 전체 1093" }] } };
  guardForeignBlocks(fs, text, pdfs);
  assert.equal(fs[0].status, "추가 확인 필요"); assert.equal(fs[0].outsidePdf, true);
  assert.equal(fs[1].status, "충족·일치", "괄호 밖 숫자는 그대로");
}

// 2) 다른 조사 두 수치의 격차 %p는 연보라
{
  const text = "이 대통령 긍정평가는 35.3%를 기록했다. 부정평가는 61.5%로 긍정평가보다 26.2%포인트 높았다.";
  const f = (q, extra) => ({ id: `number-${q}`, article: { start: text.indexOf(q), end: text.indexOf(q) + q.length, quote: q }, ...extra });
  const fs = [f("35.3%", { status: "추가 확인 필요", outsidePdf: true, comparisonReason: "other_survey" }),
    f("61.5%", { status: "추가 확인 필요", outsidePdf: true, comparisonReason: "other_survey" }),
    f("26.2%포인트", { status: "추가 확인 필요", comparisonReason: "unresolved_cell" })];
  greenGaps(fs, text);
  assert.equal(fs[2].outsidePdf, true);
  assert.equal(fs[2].status, "추가 확인 필요", "초록·빨강 아님");
}

// 3) %p: 증감(늘어난·줄어)은 비해당, 기준값(10%p 넘게)은 어림
{
  const st = { pages: [{ number: 5, text: "" }], table_values: [["더불어민주당", 32.2], ["국민의힘", 42.7], ["무당층", 9.8]].map(([c, v], i) => ({ value: v, unit: "%", raw: String(v),
    context: `정당 지지도 / 전체 / ${c}`, table_title: "정당 지지도", row_label: "전체", column_label: c, page: 5, rect: [i, i, i + 1, i + 1], table_index: 0, source: "detected_table" })) };
  const text = "국민의힘 42.7%, 민주당 32.2%였다. 무당층은 1.6%p 늘어난 9.8%로 집계됐다. 국민의힘이 민주당을 10%p 넘게 앞섰다.";
  const fs = compareNumbers(text, { statistics: st });
  const by = q => fs.find(f => f.article?.quote === q);
  assert.equal(by("1.6%p").status, "비해당", by("1.6%p").detail);
  assert.equal(by("10%p").comparisonReason, "approximate_expression", by("10%p").detail);
}

// 4) 표 제목 주제 낱말: 조사는 떼되 두 글자 낱말('평가')은 지킨다
assert.deepEqual(topicStems("대통령 직무 수행 평가"), ["대통령", "직무", "수행", "평가"]);
console.log("qa_1223 ok");
