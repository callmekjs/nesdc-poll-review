// D2(2026-12-03 담당자 결정): AI가 고른 칸의 값이 기사와 다를 때, 아래를 모두 만족하면 빨강.
//  ① 같은 문장에서 그 숫자 바로 앞에 나온 마지막 줄 이름이 AI가 고른 줄과 같다("60대도 8.1%포인트 하락한 38.3%")
//  ② 같은 문장·앞 문장의 다른 숫자가 같은 표·같은 열의 칸과 규칙으로 정확히 일치(초록)했다("50대 … 43.4%")
//  ③ 그 표 어디에도 기사 값과 같은 칸이 없다
//  ④ % 숫자다(사람 수는 D4에 따라 빨강 금지), 숫자 뒤에 "에서/→"(지난 값)가 붙지 않았다
// 하나라도 어긋나면 지금처럼 회색.
import assert from "node:assert/strict";
import { buildAiTables, applyAiCellPicks } from "../webservice/lib/aicells.mjs";

const cell = (row, column, value) => ({ value, unit: "%", raw: String(value), table_title: "국정운영 평가", row_label: row,
  column_label: column, page: 12, rect: [10, value, 20, value + 5], table_index: 0, table_id: "12:0", source: "detected_table" });
const rows = [["18~29세", 28.4, 71.6], ["30대", 27.6, 72.4], ["50대", 43.4, 55.7], ["60대", 38.6, 61.4], ["70세이상", 42.8, 56.6]];
const pdfs = { statistics: { table_values: rows.flatMap(([r, y, n]) => [cell(r, "잘하고있다", y), cell(r, "잘못하고있다", n)]) } };
const tables = buildAiTables(pdfs);

const green = (text, quote, row, column = "잘하고있다") => {
  const start = text.indexOf(quote);
  const c = pdfs.statistics.table_values.find(v => v.row_label === row && v.column_label === column);
  return { id: `number-g${start}`, status: "충족·일치", article: { start, end: start + quote.length, quote },
    pdf: { role: "statistics", page: 12, rect: c.rect, tableId: "12:0", row, column } };
};
const gray = (text, quote, from = 0, extra = {}) => {
  const start = text.indexOf(quote, from);
  return { id: "number-9", item: "기사 수치", status: "추가 확인 필요", article: { start, end: start + quote.length, quote },
    pdf: null, detail: "대응하는 결과통계표 칸을 확정하지 못했습니다.", comparisonReason: "unresolved_cell", ...extra };
};
const pick = (row = "60대", column = "잘하고있다") => [{ id: "number-9", table_id: 0, row, column }];
const run = (text, findings, picks = pick()) => { const stats = applyAiCellPicks(findings, picks, tables, text); return { f: findings.at(-1), stats }; };

// 1) 담당자 사례 두 개 → 빨강
{
  const text = "연령별로는 긍정평가가 줄었다. 특히 50대에서 10.0%포인트 떨어진 43.4%를 기록했으며 60대도 8.1%포인트 하락한 38.3%로 집계됐다.";
  const { f, stats } = run(text, [green(text, "43.4%", "50대"), gray(text, "38.3%")]);
  assert.equal(f.status, "수치 불일치", f.detail);
  assert.equal(f.expected, "38.6");
  assert.equal(stats.red, 1);
  assert.match(f.detail, /43\.4%.*50대/);
}
{
  const text = "연령별 긍정·부정평가는 18~29세 28.4%·71.6%, 30대 27.6%·72.4%, 50대 43.4%·55.7%, 60대 38.3%·61.4%, 70세 이상 42.8%·56.6%였다.";
  const { f } = run(text, [green(text, "43.4%", "50대"), gray(text, "38.3%")]);
  assert.equal(f.status, "수치 불일치", f.detail);
}
// 2) 앞 문장의 초록도 근거가 된다
{
  const text = "50대 긍정평가는 43.4%였다. 60대는 38.3%로 집계됐다.";
  assert.equal(run(text, [green(text, "43.4%", "50대"), gray(text, "38.3%")]).f.status, "수치 불일치");
}

// ---- 회색 유지
// ② 근거 초록이 없음
{
  const text = "60대도 8.1%포인트 하락한 38.3%로 집계됐다.";
  const { f, stats } = run(text, [gray(text, "38.3%")]);
  assert.equal(f.status, "추가 확인 필요"); assert.equal(stats.mismatched, 1);
}
// ② 근거 초록이 다른 열(잘못하고있다)
{
  const text = "50대 부정 55.7%, 60대 38.3%였다.";
  assert.equal(run(text, [green(text, "55.7%", "50대", "잘못하고있다"), gray(text, "38.3%")]).f.status, "추가 확인 필요");
}
// ② 근거 초록이 두 문장 앞
{
  const text = "50대 긍정평가는 43.4%였다. 다른 이야기다. 60대는 38.3%로 집계됐다.";
  assert.equal(run(text, [green(text, "43.4%", "50대"), gray(text, "38.3%")]).f.status, "추가 확인 필요");
}
// ① 숫자 앞 마지막 줄 이름이 AI가 고른 줄과 다름(줄 이름 없음 포함)
{
  const text = "50대 43.4%, 70세 이상은 38.3%였다.";
  assert.equal(run(text, [green(text, "43.4%", "50대"), gray(text, "38.3%")]).f.status, "추가 확인 필요");
  const text2 = "50대 43.4%였고 전체로는 38.3%였다.";
  assert.equal(run(text2, [green(text2, "43.4%", "50대"), gray(text2, "38.3%")]).f.status, "추가 확인 필요");
}
// ③ 표 어딘가에 기사 값과 같은 칸이 있음(30대 27.6을 60대로 고른 경우)
{
  const text = "50대 43.4%, 60대 27.6%였다.";
  assert.equal(run(text, [green(text, "43.4%", "50대"), gray(text, "27.6%")]).f.status, "추가 확인 필요");
}
// ④ 지난 값("60대는 46.4%에서 38.3%로")·사람 수·회색 사유가 시점/다른 조사
{
  const text = "50대 43.4%, 60대는 39.3%에서 38.3%로 내려갔다.";
  assert.equal(run(text, [green(text, "43.4%", "50대"), gray(text, "39.3%")]).f.status, "추가 확인 필요");
  const text3 = "50대 43.4%, 60대 38.3%였다.";
  assert.equal(run(text3, [green(text3, "43.4%", "50대"), gray(text3, "38.3%", 0, { comparisonReason: "cell_location_unverified" })]).f.status, "수치 불일치");
  assert.equal(run(text3, [green(text3, "43.4%", "50대"), gray(text3, "38.3%", 0, { scope: "unclear" })]).f.status, "추가 확인 필요");
}
// 반올림 안의 차이는 원래도 초록·회색 처리(값 같음) — 38.6 그대로면 초록
{
  const text = "50대 43.4%, 60대 38.6%였다.";
  assert.equal(run(text, [green(text, "43.4%", "50대"), gray(text, "38.6%")]).f.status, "충족·일치");
}
console.log("D2 AI 칸 빨강 시험 통과");
