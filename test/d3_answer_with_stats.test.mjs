// D3(2026-12-03 담당자 결정): 결과통계표(_3)가 있어도, _3으로 맞추지 못한(회색·연보라) % 숫자만 정답지와 대조한다.
// _3이 있을 때 정답지는 초록만 줄 수 있다(정답지는 다른 기사라 공식 근거가 아니다): 값이 다르면 회색으로 두고 정답지 값을 알려 준다.
import assert from "node:assert/strict";
import { tagAnswerSheets, answerTargets, applyAnswerPicks } from "../webservice/lib/answersheet.mjs";

const sheets = [{ id: "s1", title: "앞서 확인한 기사", parts: [{ origin: "text", label: "기사 글",
  text: "지난 10월 말 조사에서 이 대통령 지지율은 30.3%였다. 국민의힘은 지난 조사 22.1%였다. 민주당 41.2%." }] }];
const { numbers } = tagAnswerSheets(sheets);
const article = "지난 10월 말(30.3%)보다 올랐다. 국민의힘은 지난 조사 22.4%에서 올랐다. 민주당 41.2%, 약 40% 수준, 다른 조사 12.5%. 지원론 16.5%, 격차 3.3%p, 기타 9.9%.";
const make = (quote, extra = {}) => {
  const start = article.indexOf(quote);
  return { id: `number-${start}`, item: "기사 수치", status: "추가 확인 필요", comparisonReason: "unresolved_cell", detail: "회색.",
    article: { start, end: start + quote.length, quote }, ...extra };
};
const findings = [
  make("30.3%", { comparisonReason: "other_survey", changeKind: "prior", outsidePdf: true }), // 연보라
  make("22.4%", { outsidePdf: true, changeKind: "prior" }),
  make("41.2%", { status: "충족·일치", comparisonReason: undefined }), // _3로 이미 초록 → 대상 아님
  make("40%", { comparisonReason: "approximate_expression" }), // 어림값 → 대상 아님
  make("12.5%", { scope: "other", comparisonReason: "other_survey", status: "비해당" }), // 다른 조사 탭 → 대상 아님
  make("16.5%", { comparisonReason: "cell_connection_uncertain" }), // _3에 같은 값(무당층 줄)이 있음 → 대상 아님(시민일보 거짓 초록)
  make("3.3%p"), // 연보라 아닌 %p → 대상 아님
  make("9.9%"), // _3 어디에도 없는 값 → 대상
];
// 결과통계표 % 칸: 41.2(민주당)와 16.5(무당층 줄)가 있다.
const opts = { withStatistics: true, statisticsCells: [{ value: 41.2, unit: "%" }, { value: 16.5, unit: "%" }, { value: 22.4, unit: "%" }] };
// 1) 대상: 회색·연보라 % 숫자만
assert.deepEqual(answerTargets(findings, numbers, opts).map(f => f.article.quote), ["30.3%", "22.4%", "9.9%"]);
// 2) _3이 없을 때 쓰는 기본 대상(statistics_unavailable)은 그대로
assert.deepEqual(answerTargets(findings, numbers).map(f => f.article.quote), []);

// 3) 같으면 초록, 다르면 회색 유지(빨강 금지)
const rid = raw => numbers.find(n => n.raw === raw).rid;
const stats = applyAnswerPicks(findings, [{ id: findings[0].id, ref: rid("30.3%") }, { id: findings[1].id, ref: rid("22.1%") }], sheets, numbers, article, opts);
assert.equal(findings[0].status, "충족·일치");
assert.ok(findings[0].answerConfirmed);
assert.equal(findings[1].status, "추가 확인 필요", "_3이 있을 때 정답지와 다르면 빨강이 아니라 회색");
assert.match(findings[1].detail, /정답지.*22\.1%/);
assert.equal(stats.confirmed, 1);
assert.equal(stats.mismatched, 0);
assert.equal(stats.held, 1);
// 4) 이미 초록인 숫자를 AI가 골라도 바뀌지 않는다
applyAnswerPicks(findings, [{ id: findings[2].id, ref: rid("30.3%") }], sheets, numbers, article, opts);
assert.equal(findings[2].status, "충족·일치");
assert.ok(!findings[2].answerConfirmed);
console.log("D3 _3 있을 때 정답지 시험 통과");
