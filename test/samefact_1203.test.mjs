// 같은 사실을 두 번 적은 숫자(2026-12-03 담당자 결정): 서로 다른 문장에서 각자 숫자 앞에 같은 이름이 있으면 둘 다 초록.
// 이름이 다르거나 한 문장에 나란히 있으면("장동혁 7.5% 조국 7.5%") 계속 겹침(회색).
import assert from "node:assert/strict";
import { buildAiTables, applyAiCellPicks } from "../webservice/lib/aicells.mjs";
import { tagAnswerSheets, applyAnswerPicks } from "../webservice/lib/answersheet.mjs";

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

// 2) 정답지
const sheets = [{ id: "s", title: "앞선 기사", parts: [{ origin: "text", label: "기사 글", text: "정당 지지율은 국민의힘 38.5%, 민주당 34.8%였다. 장동혁 7.5% 조국 7.5%." }] }];
const { numbers } = tagAnswerSheets(sheets);
const rid = raw => numbers.find(n => n.raw === raw).rid;
const answerRun = (text, pairs) => {
  let from = 0;
  const findings = pairs.map(([q], n) => { const s = text.indexOf(q, from); from = s + q.length;
    return { id: `number-${n}`, status: "추가 확인 필요", comparisonReason: "statistics_unavailable", detail: "", article: { start: s, end: s + q.length, quote: q } }; });
  applyAnswerPicks(findings, findings.map((f, n) => ({ id: f.id, ref: pairs[n][1] })), sheets, numbers, text);
  return findings.map(f => f.status);
};
assert.deepEqual(answerRun("정당 지지율은 국민의힘 38.5%였다. 국민의힘 지지율은 39.4%에서 38.5%로 내려갔다.",
  [["38.5%", rid("38.5%")], ["38.5%", rid("38.5%")]]), [G, G]);
assert.deepEqual(answerRun("중도층, 민주 38.7% 대 국힘 34.8%\n중도층에서 국민의힘 34.8%였다.",
  [["34.8%", rid("34.8%")], ["34.8%", rid("34.8%")]]).slice(0, 2), [Y, Y], "34.8은 정답지에서 '민주당' 숫자라 '국힘' 문장과 이름이 맞지 않는다");
const [a, b] = numbers.filter(n => n.raw === "7.5%");
assert.deepEqual(answerRun("장동혁 7.5% 조국 7.5%.", [["7.5%", a.rid], ["7.5%", a.rid]]), [Y, Y]);
console.log("같은 사실 두 번 언급 시험 통과");
