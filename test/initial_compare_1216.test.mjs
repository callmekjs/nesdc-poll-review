import assert from "node:assert/strict";
import { initialNumbers, labelsBefore, matchInitialByRule, maskedCandidates, applyInitialPicks, initialSummary, markUnmatched } from "../webservice/lib/initialcompare.mjs";

const initial = "리얼미터 조사에서 국민의힘은 45.0%, 더불어민주당은 31.5%였다. 60대에서 긍정평가는 37.0%였다. 무당층은 12.1%로 집계됐다. 전주 대비 2.1%p 하락했다.";
const article = "국힘 45.0%, 민주당 31.5%로 나타났다. 60대 긍정평가 38.0%였다. 조국혁신당 3.1%. 무당층 12.1%.";
const at = q => article.indexOf(q);
const f = (id, q) => ({ id, status: "추가 확인 필요", article: { quote: q, start: at(q), end: at(q) + q.length } });

// 증감(%p)은 숫자로 보지 않는다
assert.deepEqual(initialNumbers(initial).map(n => n.raw), ["45.0%", "31.5%", "37.0%", "12.1%"]);
assert.ok(labelsBefore(article, at("45.0%")).has("국민의힘")); // 국힘 = 국민의힘

const findings = [f("number-1", "45.0%"), f("number-2", "31.5%"), f("number-3", "38.0%"), f("number-4", "3.1%"), f("number-5", "12.1%"),
  { id: "number-6", status: "충족·일치", article: { quote: "45.0%", start: 0, end: 5 } }, // 초록은 비교하지 않음
  { ...f("number-7", "12.1%"), outsidePdf: true }];                                         // 연보라는 비교하지 않음
const left = matchInitialByRule(findings, article, initial);
assert.equal(findings[0].initialCompare.state, "same");
assert.equal(findings[1].initialCompare.state, "same");   // 민주당 = 더불어민주당
assert.equal(findings[4].initialCompare.state, "same");
// 60대·긍정평가가 최초 기사에 하나뿐이면 프로그램이 바로 '다름'(최초 37.0%)
assert.equal(findings[2].initialCompare.state, "differ");
assert.equal(findings[2].initialCompare.value, "37.0%");
assert.deepEqual(left.map(x => x.id), ["number-4"]); // 짝을 못 찾은 숫자만 2단계로
assert.equal(findings[5].initialCompare, undefined);
assert.equal(findings[6].initialCompare, undefined);

// 우연히 같은 값(이름이 안 겹침)은 같음으로 하지 않는다
{
  const a2 = "서울 31.5%"; const g = [{ id: "number-9", status: "추가 확인 필요", article: { quote: "31.5%", start: 3, end: 8 } }];
  assert.equal(matchInitialByRule(g, a2, initial).length, 1);
}

// 후보 값은 가린다
const cands = maskedCandidates(initial);
assert.equal(cands.length, 4);
assert.ok(!/37\.0/.test(cands[2].before + cands[2].after));

// AI 답 적용: 38.0%→후보 2(37.0%) 다름, 3.1%→-1 없음
const stats = applyInitialPicks(findings, [{ id: "number-4", index: -1 }], initial, left, article);
assert.deepEqual(stats, { same: 0, differ: 0, absent: 1 });
assert.deepEqual(initialSummary(findings), { same: 3, differ: 1, absent: 1 });
// 판정(색)은 그대로
assert.ok(findings.slice(0, 5).every(x => x.status === "추가 확인 필요"));

// AI 없이: 남은 숫자는 프로그램이 짝을 못 찾음
{ const g = [f("number-3", "38.0%")]; markUnmatched(g, g); assert.deepEqual(g[0].initialCompare, { state: "absent", via: "rule" }); }
// AI가 이름이 하나도 겹치지 않는 숫자와 짝지으면 '다름'이 아니라 '없음'(무당층 12.1% ← 60대 긍정 37.0%)
{
  const a3 = "조국혁신당 지지층 5.5%"; const g = [{ id: "number-8", status: "추가 확인 필요", article: { quote: "5.5%", start: a3.indexOf("5.5%"), end: a3.length } }];
  applyInitialPicks(g, [{ id: "number-8", index: 2 }], initial, g, a3);
  assert.equal(g[0].initialCompare.state, "absent");
}
console.log("initial compare ok");
// 목록 모양: "긍정·부정평가는 ▲서울(29.3%, 67.7%) ▲경기·인천(31.0%, 66.7%)" — 서울 긍정 28.3%는 프로그램이 바로 '다름: 29.3%'
{
  const { matchInitialByRule: m } = await import("../webservice/lib/initialcompare.mjs");
  const ini = "지역별 긍정·부정평가는 ▲서울(29.3%, 67.7%) ▲경기·인천(31.0%, 66.7%)로 집계됐다.";
  const art = "서울에서는 긍정평가가 28.3%로 30%를 밑돌았으며 부정평가는 67.7%에 달했다.";
  const g = ["28.3%", "67.7%"].map((q, k) => ({ id: "number-" + k, status: "추가 확인 필요", article: { quote: q, start: art.indexOf(q), end: art.indexOf(q) + q.length } }));
  m(g, art, ini);
  assert.deepEqual(g.map(x => [x.initialCompare?.state, x.initialCompare?.value]), [["differ", "29.3%"], ["same", "67.7%"]]);
  console.log("initial list ok");
}
// 같은 사실로 짝을 찾았는데 값이 같으면 '같음'(다름이 아님)
{
  const { matchInitialByRule: m } = await import("../webservice/lib/initialcompare.mjs");
  const ini = "지역별 긍정·부정평가는 ▲대전·세종·충남북(31.5%, 64.7%)로 집계됐다.";
  const art = "대전·세종·충청 지역에서도 긍정평가가 31.5%에 그친 반면 부정평가는 64.7%였다.";
  const g = [{ id: "number-1", status: "추가 확인 필요", article: { quote: "64.7%", start: art.indexOf("64.7%"), end: art.indexOf("64.7%") + 5 } }];
  m(g, art, ini);
  assert.equal(g[0].initialCompare.state, "same");
  console.log("initial same-value ok");
}
// "부정평가는"의 '는'만 떼고 '가'는 남긴다(17410 쿠키뉴스↔매일경제, 띄어 쓴 "부정 평가는"과 같은 말)
{
  const { labelsBefore: lb } = await import("../webservice/lib/initialcompare.mjs");
  const t = "부정평가는 68.5%";
  assert.ok(lb(t, t.indexOf("68.5")).has("부정평가"));
  console.log("initial josa ok");
}
