// 회색 원인 이름표 시험(2026-12-17 담당자 "회색 원인 이름표부터 해봐").
// 이름표(grayCause)는 회색 숫자에만 붙고, 판정(status)·설명(detail)은 하나도 바꾸지 않는다.
import assert from "node:assert/strict";
import { buildAiTables, applyAiCellPicks } from "../webservice/lib/aicells.mjs";
import { labelGrayCauses, GROUP_LABELS } from "../webservice/lib/graycause.mjs";

const cell = (row, column, value, title = "차기 대선 적합도") => ({
  value, unit: "%", raw: String(value), table_title: title, row_label: row, column_label: column, page: 5,
  rect: [10, 10 + value, 20, 20 + value], table_index: 0, table_id: "5:0", source: "detected_table",
});
const statistics = { table_values: [cell("전체", "장동혁", 7.5), cell("전체", "조국", 7.5), cell("전체", "오세훈", 18.6), cell("전체", "한동훈", 13.4)] };
const tables = buildAiTables({ statistics });
const gray = (id, start, quote, reason = "unresolved_cell", extra = {}) => ({ id, item: "기사 수치", status: "추가 확인 필요",
  article: { start, end: start + quote.length, quote }, pdf: null, detail: "대응하는 결과통계표 칸을 확정하지 못했습니다. 직접 대조하세요.", comparisonReason: reason, ...extra });
const text = "장동혁 7.5% 조국 7.5% 오세훈 18.6% 한동훈 13.0%였다. 격차는 3.2%p다.";

// 1) AI 칸 고르기: 같은 칸을 두 숫자가 가리키면(값은 같음) 둘 다 회색으로 두고, 'AI 답을 프로그램이 버림'으로 이름표를 붙인다.
{
  const findings = [gray("number-0", 4, "7.5%"), gray("number-1", 12, "7.5%"), gray("number-2", 21, "18.6%"), gray("number-3", 31, "13.0%")];
  const t = tables[0];
  applyAiCellPicks(findings, [
    { id: "number-0", table_id: 0, row: "전체", column: "장동혁" }, { id: "number-1", table_id: 0, row: "전체", column: "장동혁" },
    { id: "number-3", table_id: 0, row: "전체", column: "한동훈" },
  ], tables, text);
  assert.equal(t.title, "차기 대선 적합도");
  const before = findings.map(f => [f.status, f.detail]);
  labelGrayCauses(findings, { statistics, articleText: text, aiUsed: true });
  assert.deepEqual(findings.map(f => [f.status, f.detail]), before, "이름표는 판정·설명을 바꾸지 않는다");
  assert.equal(findings[0].status, "추가 확인 필요");
  assert.equal(findings[0].grayCause.group, "ai_dropped");
  assert.equal(findings[0].grayCause.code, "near_number_same_cell");
  assert.equal(findings[1].grayCause.group, "ai_dropped");
  // 오세훈 18.6%는 AI가 답하지 않았다(다른 답은 왔음) → 'AI가 칸을 고르지 못함 — 답하지 않음'
  assert.equal(findings[2].grayCause.group, "ai_none");
  assert.equal(findings[2].grayCause.code, "no_answer");
  // 한동훈 13.0%: AI가 고른 칸 값(13.4)이 다르고, 결과표 어디에도 13.0이 없다 → '결과표에서 같은 값을 못 찾음'
  assert.equal(findings[3].grayCause.group, "no_value");
  assert.equal(findings[3].grayCause.sameValueCells, 0);
  assert.equal(findings[3].aiTrail.at(-1).result, "different_value");
}

// 2) 규칙 단계 이유: 어림값은 '비교하지 않기로 한 숫자', %p·어느 조사인지 모름은 'AI에게 묻지 않은 숫자', _3 없음은 따로.
{
  const findings = [
    gray("number-0", 0, "30%", "approximate_expression"), gray("number-1", 48, "3.2%p"),
    gray("number-2", 4, "7.5%", "unresolved_cell", { scope: "unknown" }), gray("number-3", 4, "7.5%", "statistics_unavailable"),
    { ...gray("number-4", 4, "7.5%"), status: "충족·일치" }, { ...gray("number-5", 4, "7.5%"), outsidePdf: true },
    gray("number-6", 4, "7.5%", "ambiguous_question"),
  ];
  labelGrayCauses(findings, { statistics, articleText: text, aiUsed: false });
  assert.deepEqual(findings.map(f => f.grayCause?.group ?? null),
    ["not_compared", "not_asked", "not_asked", "no_statistics", null, null, "rule_only"]);
  assert.equal(findings[1].grayCause.code, "not_percent");
  assert.equal(findings[2].grayCause.code, "scope_unknown");
  assert.equal(findings[6].grayCause.rule.code, "ambiguous_question");
  assert.equal(findings[6].grayCause.sameValueCells, 2);
}

// 3) 예전 기록(aiTrail 없음)은 설명 문장 끝의 AI 문장으로 짐작한다(guessed 표시).
{
  const old = gray("number-0", 4, "7.5%", "unresolved_cell", {
    detail: "대응하는 결과통계표 칸을 확정하지 못했습니다. 직접 대조하세요. AI가 고른 칸(차기 대선 적합도 / 전체 / 장동혁, 5쪽)을 가까운 다른 숫자도 가리키고 있어 직접 확인이 필요합니다.",
    aiCell: { quote: "7.5" } });
  const wrong = gray("number-1", 21, "18.6%", "unresolved_cell", {
    detail: "대응하는 결과통계표 칸을 확정하지 못했습니다. AI가 고른 칸(차기 대선 적합도 / 전체 / 한동훈, 5쪽)의 값은 13.4로 기사와 달라 직접 확인이 필요합니다.",
    aiCell: { quote: "13.4" } });
  const silent = gray("number-2", 12, "7.5%");
  labelGrayCauses([old, wrong, silent], { statistics, articleText: text, aiUsed: true });
  assert.equal(old.grayCause.group, "ai_dropped");
  assert.equal(old.grayCause.guessed, true);
  assert.equal(wrong.grayCause.group, "ai_wrong");
  assert.equal(silent.grayCause.code, "no_answer_or_no_cell");
}

// 4) '연결을 확신 못 함'은 설명 문장의 첫 의심으로 구체 이유를 붙인다.
{
  const f = gray("number-0", 21, "18.6%", "cell_connection_uncertain", { detail: "기사 18.6% ↔ 통계표 13.4 — 차이 5.2%. 표에 '전체' 행이 여러 번(다른 구분별로) 있어 어느 행인지 확실하지 않습니다." });
  labelGrayCauses([f], { statistics, articleText: text, aiUsed: false });
  assert.equal(f.grayCause.rule.guard, "duplicate_row");
}

// 5) 같은 사실 되풀이(1단계 고침): 다른 문장에서 같은 칸을 같은 값으로 다시 적으면 AI 답을 버리지 않는다.
//    '▣ 전체 ▣' 줄, '+잘함%'·'+잘못함%' 칸(한길리서치), '긍정평가·부정평가' 같은 뜻 말도 알아본다.
{
  const st = { table_values: [
    { ...cell("▣ 전체 ▣", "+잘함%", 29.8, "통계표"), rect: [1, 1, 2, 2] }, { ...cell("▣ 전체 ▣", "+잘못함%", 68.5, "통계표"), rect: [3, 3, 4, 4] },
  ] };
  const tb = buildAiTables({ statistics: st });
  const t = "그 결과 29.8%가 긍정적으로 평가했으며, 부정평가는 68.5%로 조사됐다. 지난달과 비교하면 긍정평가는 35.1%에서 29.8%로, 부정평가는 62.8%에서 68.5%로 올랐다.";
  const at = (q, from = 0) => t.indexOf(q, from);
  const fs2 = [gray("number-0", at("29.8%"), "29.8%"), gray("number-1", at("68.5%"), "68.5%"),
    gray("number-2", at("29.8%", at("29.8%") + 1), "29.8%"), gray("number-3", at("68.5%", at("68.5%") + 1), "68.5%")];
  applyAiCellPicks(fs2, [
    { id: "number-0", table_id: 0, row: "▣ 전체 ▣", column: "+잘함%" }, { id: "number-1", table_id: 0, row: "▣ 전체 ▣", column: "+잘못함%" },
    { id: "number-2", table_id: 0, row: "▣ 전체 ▣", column: "+잘함%" }, { id: "number-3", table_id: 0, row: "▣ 전체 ▣", column: "+잘못함%" },
  ], tb, t);
  assert.deepEqual(fs2.map(f => f.status), ["충족·일치", "충족·일치", "충족·일치", "충족·일치"]);
}
// 6) 다른 문장이어도 숫자 앞에 다른 칸 이름이 있으면(서로 다른 사실이 우연히 같은 값) 계속 버린다.
{
  const t = "조국은 7.5%였다. 장동혁도 7.5%를 얻었다.";
  const fs3 = [gray("number-0", t.indexOf("7.5%"), "7.5%"), gray("number-1", t.lastIndexOf("7.5%"), "7.5%")];
  applyAiCellPicks(fs3, [{ id: "number-0", table_id: 0, row: "전체", column: "장동혁" }, { id: "number-1", table_id: 0, row: "전체", column: "장동혁" }], tables, t);
  assert.deepEqual(fs3.map(f => f.status), ["추가 확인 필요", "추가 확인 필요"]);
  assert.equal(fs3[0].aiTrail.at(-1).result, "near_number_same_cell");
}

assert.ok(Object.keys(GROUP_LABELS).length >= 8);
console.log("graycause_1217 시험 통과");
