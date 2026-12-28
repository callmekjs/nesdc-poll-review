// 같은 사실을 두 번 적은 숫자(2026-12-03 담당자 결정): 서로 다른 문장에서 각자 숫자 앞에 같은 이름이 있으면 둘 다 초록.
// 이름이 다르거나 한 문장에 나란히 있으면("장동혁 7.5% 조국 7.5%") 계속 겹침(회색).
import assert from "node:assert/strict";
import { buildAiTables, applyAiCellPicks } from "../webservice/lib/aicells.mjs";

// 1) AI 칸 확인
const cell = (row, column, value, y) => ({ value, unit: "%", raw: String(value), table_title: "정당 지지도", row_label: row, column_label: column,
  page: 5, rect: [10, y, 20, y + 5], table_index: 0, table_id: "5:0", source: "detected_table" });
const pdfs = { statistics: { table_values: [cell("전체", "더불어민주당", 31.8, 10), cell("전체", "국민의힘", 42.6, 20),
  cell("전체", "장동혁", 7.5, 30), cell("전체", "조국", 7.5, 40), cell("서울", "더불어민주당", 27.9, 50)] } };
const tables = buildAiTables(pdfs);
const gray = (text, quote, n, from = 0) => { const start = text.indexOf(quote, from);
  return { id: `number-${n}`, status: "추가 확인 필요", comparisonReason: "unresolved_cell", detail: "", article: { start, end: start + quote.length, quote } }; };
const run = (text, quotes, columns) => {
  let from = 0;
  const findings = quotes.map((q, n) => { const f = gray(text, q, n, from); from = f.article.end; return f; });
  applyAiCellPicks(findings, findings.map((f, n) => ({ id: f.id, table_id: 0, row: "전체", column: columns[n] })), tables, text);
  return findings.map(f => f.status);
};
const G = "충족·일치", Y = "추가 확인 필요";
assert.deepEqual(run("민주당 지지율은 지난주 대비 3.8%p 하락한 31.8%로 집계됐다. 리얼미터 조사 기준으로 민주당 지지율이 31.8%를 기록했다.",
  ["31.8%", "31.8%"], ["더불어민주당", "더불어민주당"]), [G, G]);
assert.deepEqual(run("국힘 42.6% vs 민주 31.8%\n국민의힘 지지율은 42.6%, 민주당 지지율은 31.8%였다.",
  ["42.6%", "31.8%", "42.6%", "31.8%"], ["국민의힘", "더불어민주당", "국민의힘", "더불어민주당"]), [G, G, G, G]);
// 한 문장에 나란히 → 겹침
assert.deepEqual(run("장동혁 7.5% 조국 7.5%로 같았다.", ["7.5%", "7.5%"], ["장동혁", "장동혁"]), [Y, Y]);
// 다른 문장이지만 이름이 다름(뒤 숫자 앞 이름은 '조국') → 겹침
assert.deepEqual(run("장동혁 대표는 7.5%였다. 조국 대표도 7.5%였다.", ["7.5%", "7.5%"], ["장동혁", "장동혁"]), [Y, Y]);
// 다른 줄(서울) 이름이 한쪽에만 있음 → 겹침
assert.deepEqual(run("민주당은 31.8%였다. 서울에서 민주당은 31.8%였다.", ["31.8%", "31.8%"], ["더불어민주당", "더불어민주당"]), [Y, Y]);

// 지지정당별 줄에 '국민의힘'이 있어도, 열 이름으로 쓴 '국민의힘'을 줄 이름으로 다시 읽지 않는다(2026-12-03 17385 41.8%).
{
  const t2 = buildAiTables({ statistics: { table_values: [cell("전체", "국민의힘", 41.8, 10), cell("국민의힘", "국민의힘", 90.1, 20), cell("강원·제주", "국민의힘", 38.9, 30)] } });
  const text = "국힘 41.8%· 민주 36.6%\n지역별로는 강원·제주에서 하락했다. 정당 지지도에서는 국민의힘이 41.8%로 오차범위 내 접전이었다.";
  const a1 = gray(text, "41.8%", 0), a2 = gray(text, "41.8%", 1, a1.article.end);
  applyAiCellPicks([a1, a2], [a1, a2].map(f => ({ id: f.id, table_id: 0, row: "전체", column: "국민의힘" })), t2, text);
  assert.deepEqual([a1.status, a2.status], [G, G], a2.detail);
}

// NBS(케이스탯 양식) 긍정·부정 합계 칸 'T2 (①+②)'·'B2 (③+④)'와 '긍정 평가'·'부정 평가' 줄(국정 평가별 집단)이 함께 있는 표(2026-12-28 17424).
// 제목·첫 문단·본문에서 "긍정 평가 36%"를 되풀이해도 같은 사실이다. 다른 줄(30대) 이름이 붙은 문장은 계속 겹침.
{
  const nbs = (row, column, value, y) => ({ ...cell(row, column, value, y), table_title: "국정운영 평가", table_id: "8:0" });
  const t3 = buildAiTables({ statistics: { table_values: [nbs("전체", "T2 (①+②)", 36, 10), nbs("전체", "B2 (③+④)", 56, 20),
    nbs("긍정 평가", "T2 (①+②)", 100, 30), nbs("부정 평가", "B2 (③+④)", 100, 40), nbs("30대", "T2 (①+②)", 36, 50)] } });
  const text = "이재명 대통령 국정운영 긍정 평가 36%…취임 이후 최저\n이재명 대통령의 국정운영 긍정 평가가 36%로 집계됐다. 부정 평가는 56%였다. 합친 부정 평가는 56%였다.";
  let from = 0; const fs = ["36%", "36%", "56%", "56%"].map((q, n) => { const f = gray(text, q, n, from); from = f.article.end; return f; });
  applyAiCellPicks(fs, fs.map((f, n) => ({ id: f.id, table_id: 0, row: "전체", column: n < 2 ? "T2 (①+②)" : "B2 (③+④)" })), t3, text);
  assert.deepEqual(fs.map(f => f.status), [G, G, G, G], fs.map(f => f.detail).join(" / "));
  const text2 = "국정운영 긍정 평가는 36%였다. 30대 긍정 평가도 36%였다.";
  const a = gray(text2, "36%", 0), b = gray(text2, "36%", 1, a.article.end);
  applyAiCellPicks([a, b], [a, b].map(f => ({ id: f.id, table_id: 0, row: "전체", column: "T2 (①+②)" })), t3, text2);
  assert.deepEqual([a.status, b.status], [Y, Y]);
}

console.log("같은 사실 두 번 언급 시험 통과");
