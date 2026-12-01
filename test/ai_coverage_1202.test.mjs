// 2026-12-02 담당자 의견("PDF 3개에 있는 숫자를 AI가 잘 못 잡는다", 디지털타임스 17385):
// ① 회색 숫자를 60개까지만 묻던 한도, ② 사람 수("국민의힘(422명)")는 묻지 않던 것,
// ③ "혁신 5.8%"·"개혁 6.6%"·"기타 정당 2.2%" 같은 줄임말을 정당 칸 안전장치가 알아보지 못하던 것.
import assert from "node:assert/strict";
import { AI_CONFIRM_LIMIT, aiConfirmTargets, buildAiTables, applyAiCellPicks } from "../webservice/lib/aicells.mjs";

const cell = (row, column, value, unit = "%", title = "정당지지도") => ({
  value, unit, raw: String(value), table_title: title, row_label: row, column_label: column, page: 8,
  rect: [10, 10 + value, 20, 20 + value], table_index: 0, table_id: "8:0", source: "detected_table",
});
const gray = (id, text, quote) => ({ id, item: "기사 수치", status: "추가 확인 필요", detail: "칸을 정하지 못했습니다.",
  comparisonReason: "unresolved_cell", article: { start: text.indexOf(quote), end: text.indexOf(quote) + quote.length, quote } });
const pdfs = { statistics: { table_values: [
  cell("전체", "국민의힘", 50.4), cell("전체", "조국혁신당", 5.8), cell("전체", "개혁신당", 6.6), cell("전체", "그외다른정당", 2.2),
  cell("국민의힘", "조사완료사례수", 417, "명"), cell("국민의힘", "가중값적용사례수", 422, "명"),
] } };

// ① 한도: 회색 % 숫자 70개를 모두 묻는다.
{
  const many = Array.from({ length: 70 }, (_, i) => gray(`number-${i}`, `${i}.5%`, `${i}.5%`));
  assert.ok(AI_CONFIRM_LIMIT >= 200);
  assert.equal(aiConfirmTargets(many).length, 70);
}

// ② 사람 수: AI 칸 고르기 대상이고(쪽 읽기 대상은 아님), 조사완료·가중값 중 같은 값의 칸이면 초록.
{
  const text = "지지정당별 ▲국민의힘(422명) 긍정 3.5% 부정 96.3%";
  const f = gray("number-0", text, "422명");
  assert.deepEqual(aiConfirmTargets([f]).map(x => x.id), ["number-0"]);
  assert.deepEqual(aiConfirmTargets([f], { counts: false }), []);
  assert.ok(!buildAiTables(pdfs)[0].columns.includes("조사완료사례수"), "그림 읽기용 표에는 사례수 없음");
  const tables = buildAiTables(pdfs, { counts: true });
  assert.ok(tables[0].columns.includes("가중값적용사례수"));
  applyAiCellPicks([f], [{ id: f.id, table_id: 0, row: "국민의힘", column: "조사완료사례수" }], tables, text);
  assert.equal(f.status, "충족·일치");
  assert.equal(f.pdf.column, "가중값적용사례수");
  assert.equal(f.expected, "422");
  // 숫자를 바꾸면(423명, 416명) 초록이 아니다.
  for (const wrong of ["423명", "416명"]) {
    const t = text.replace("422명", wrong), g = gray("number-0", t, wrong);
    applyAiCellPicks([g], [{ id: g.id, table_id: 0, row: "국민의힘", column: "조사완료사례수" }], tables, t);
    assert.equal(g.status, "추가 확인 필요", wrong);
  }
  // % 숫자는 사례수 칸과 맞추지 않는다.
  const p = gray("number-0", "국민의힘 422%", "422%");
  applyAiCellPicks([p], [{ id: p.id, table_id: 0, row: "국민의힘", column: "가중값적용사례수" }], tables, "국민의힘 422%");
  assert.equal(p.status, "추가 확인 필요");
}

// ③ 정당 줄임말: 숫자가 바로 붙은 '혁신'·'개혁'·'기타 정당'은 정당 이름으로 본다.
{
  const tables = buildAiTables(pdfs, { counts: true });
  const pick = (text, quote, column) => {
    const f = gray("number-0", text, quote);
    applyAiCellPicks([f], [{ id: f.id, table_id: 0, row: "전체", column }], tables, text);
    return f.status;
  };
  assert.equal(pick("민주 36.6% 국힘 50.4% 혁신 5.8% 순이었다.", "5.8%", "조국혁신당"), "충족·일치");
  assert.equal(pick("국힘 55.1% 개혁 6.6% 순이었다.", "6.6%", "개혁신당"), "충족·일치");
  assert.equal(pick("진보당 0.8%다. 기타 정당 0.4%p 줄어 2.2%였다.", "2.2%", "그외다른정당"), "충족·일치");
  // '개혁신당' 속 '혁신', 숫자가 바로 붙지 않은 '개혁'·'혁신'은 정당 이름이 아니다.
  assert.equal(pick("개혁신당 5.8%로 나타났다.", "5.8%", "조국혁신당"), "추가 확인 필요");
  assert.equal(pick("검찰 개혁 과제에 찬성한 비율은 6.6%였다.", "6.6%", "개혁신당"), "추가 확인 필요");
  assert.equal(pick("혁신 성장을 꼽은 응답이 5.8%였다.", "5.8%", "조국혁신당"), "추가 확인 필요");
}

console.log("ai_coverage_1202 tests passed");
