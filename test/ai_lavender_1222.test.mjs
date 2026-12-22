// 2026-12-22 담당자 결정 — AI가 '지난 시점·다른 조사·모르겠음'을 나눠 답한다.
// 지난 시점·다른 조사는 문장에 그 단서(숫자 바로 앞의 지난주·직전·한달 전·당시, 뒤의 →, 가장 가까운 다른 기관 이름)가 있을 때만 연보라.
// 단서가 없거나 '모르겠음'이면 회색 그대로.
import assert from "node:assert/strict";
import { applyAiCellPicks, buildAiTables } from "../webservice/lib/aicells.mjs";

const cell = (row, column, value) => ({ value, unit: "%", raw: String(value), table_title: "대통령 직무 평가", row_label: row, column_label: column,
  page: 3, rect: [10, 10, 20, 20], table_index: 0, table_id: "3:0", source: "detected_table" });
const tables = buildAiTables({ statistics: { table_values: [cell("전체", "긍정", 31), cell("전체", "부정", 60), cell("30대", "긍정", 23)] } });

function run(text, quote, kind, options = {}) {
  const start = text.indexOf(quote);
  assert.ok(start >= 0, quote);
  const f = { id: "number-0", item: "기사 수치", status: "추가 확인 필요", article: { start, end: start + quote.length, quote },
    pdf: null, detail: "대응하는 결과통계표 칸을 확정하지 못했습니다.", comparisonReason: "unresolved_cell" };
  const stats = applyAiCellPicks([f], [{ id: "number-0", kind, table_id: -1, row: "", column: "" }], tables, text, options);
  return { f, stats };
}
const lavender = r => r.f.outsidePdf === true && r.f.status === "추가 확인 필요";

// 지난 시점 + 단서 → 연보라
for (const [text, quote] of [
  ["한국갤럽 조사에서 한달 전 조사에서는 찬성 35%, 반대 42%였으나 찬성은 32%로 줄었다.", "42%"],
  ["중도층도 이번에는 야당 승리로 기울었다(37%:45%→34%:48%).", "37%"],
  ["직무 긍정률은 직전 조사 결과 40%에서 31%로 떨어졌다.", "40%"],
  ["취임 초 당시 긍정률 65%와 비교하면 크게 낮다.", "65%"],
]) {
  const r = run(text, quote, "past");
  assert.ok(lavender(r), `${quote} 연보라여야 함: ${r.f.detail}`);
  assert.equal(r.f.changeKind, "prior");
  assert.match(r.f.detail, /AI/);
}
// 다른 조사 + 가장 가까운 기관 이름이 다른 기관 → 연보라
{
  const r = run("한국갤럽 조사에서 긍정 31%였다. 앞서 여론조사공정 조사에서는 긍정 28%였다.", "28%", "other_survey", { ownNames: ["한국갤럽"] });
  assert.ok(lavender(r), r.f.detail);
  assert.equal(r.f.comparisonReason, "other_survey");
}
{ // 리얼미터는 기관 목록에 있다
  const r = run("리얼미터 조사에서는 긍정 36.5%로 나타났다.", "36.5%", "other_survey", { ownNames: ["한국갤럽"] });
  assert.ok(lavender(r), r.f.detail);
}

// 단서가 없으면 회색 그대로
for (const [text, quote, kind, options] of [
  ["12월 15~17일 조사에서 긍정은 31%였다.", "31%", "past", {}],                    // 날짜만으로는 아님
  ["지난 16일 발표된 조사에서 긍정은 31%였다.", "31%", "past", {}],                 // '지난 16일'은 이번 조사 날짜
  ["한국갤럽 조사에서 긍정 31%였다.", "31%", "other_survey", { ownNames: ["한국갤럽"] }], // 가까운 이름이 이번 조사 기관
  ["윤석열 전 대통령의 직무 부정률이 처음으로 60% 선에 달한 시점이다.", "60%", "past", {}],
  ["지난주 긍정 35%에서 31%로 떨어졌다.", "35%", "unsure", {}],                    // AI가 모르겠다고 하면 그대로
]) {
  const r = run(text, quote, kind, options);
  assert.ok(!r.f.outsidePdf, `${quote}(${kind}) 회색이어야 함: ${text}`);
}

// 이번 값인데 AI가 past라고 답해도, 숫자 바로 앞에 단서가 없으면(문장 앞쪽 '지난주'는 멀다) 회색
{
  const text = "지난주에는 큰 변화가 없었던 대통령 지지율이 여러 요인이 겹치며 이번 주 들어 크게 출렁이면서 30대에서 긍정 23%로 떨어졌다.";
  const r = run(text, "23%", "past");
  assert.ok(!r.f.outsidePdf, r.f.detail);
}

// 다시 묻기(rescue)도 같은 규칙. 연보라가 된 숫자는 회색 원인 기록에 남는다.
{
  const r = run("직무 긍정률은 직전 조사 결과 40%에서 31%로 떨어졌다.", "40%", "past", { allowRed: false, rescue: "gpt-5.4" });
  assert.ok(lavender(r));
  assert.equal(r.f.aiTrail.at(-1).result, "ai_past");
}
console.log("ai_lavender_1222 ok");
