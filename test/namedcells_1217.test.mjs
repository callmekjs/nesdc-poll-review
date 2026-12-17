// 이름으로 찾은 칸 시험(2026-12-17 회색 2단계, lib/namedcells.mjs).
// 숫자 바로 앞의 줄 이름·칸 이름이 가리킨 칸 값이 기사 값과 정확히 같을 때만 초록. 빨강은 만들지 않는다.
import assert from "node:assert/strict";
import { greenNamedCells } from "../webservice/lib/namedcells.mjs";

let k = 0;
const cell = (title, row, column, value, table_id) => ({ value, unit: "%", raw: String(value), table_title: title, row_label: row, column_label: column,
  page: 5, rect: [k, k, k + 1, ++k], table_id, source: "detected_table" });
const gray = (text, quote, nth = 0, reason = "unresolved_cell") => {
  let at = -1; for (let i = 0; i <= nth; i++) at = text.indexOf(quote, at + 1);
  return { id: `number-${nth}${quote}`, item: "기사 수치", status: "추가 확인 필요", article: { start: at, end: at + quote.length, quote }, pdf: null,
    detail: "대응하는 결과통계표 칸을 확정하지 못했습니다.", comparisonReason: reason };
};

// 1) "중도층에서는 민주당 46.8%, 국민의힘 34.3%": 정당 이름은 칸, 줄은 '중도'. '국민의힘' 줄(지지정당별)이 있어도 칸 이름 자리라 줄로 보지 않는다.
{
  const st = { table_values: [
    cell("정당 지지도", "전체", "더불어민주당", 35.2, "8:0"), cell("정당 지지도", "중도", "더불어민주당", 46.8, "8:0"),
    cell("정당 지지도", "중도", "국민의힘", 34.3, "8:0"), cell("정당 지지도", "국민의힘", "국민의힘", 95.1, "8:0"),
    cell("정당 지지도", "국민의힘", "더불어민주당", 1.2, "8:0"),
  ] };
  const text = "정당 지지도를 보면 중도층에서는 민주당 46.8%, 국민의힘 34.3%로 나타났다.";
  const fs = [gray(text, "46.8%"), gray(text, "34.3%")];
  const stats = greenNamedCells(fs, st, text);
  assert.equal(stats.green, 2);
  assert.deepEqual(fs.map(f => [f.status, f.pdf.row, f.pdf.column]), [["충족·일치", "중도", "더불어민주당"], ["충족·일치", "중도", "국민의힘"]]);
  assert.ok(fs[0].namedCell && /하나뿐/.test(fs[0].detail));
}
// 2) 값이 다르면 그대로 회색(빨강 없음).
{
  const st = { table_values: [cell("정당 지지도", "중도", "더불어민주당", 46.8, "8:0")] };
  const text = "중도층에서는 민주당 45.8%였다.";
  const f = gray(text, "45.8%");
  greenNamedCells([f], st, text);
  assert.equal(f.status, "추가 확인 필요");
}
// 3) 같은 줄·칸 이름의 칸이 여러 표(문항)에 있고 값이 다르면 어느 표인지 모르므로 회색 — 값이 우연히 맞는 표를 고르지 않는다.
{
  const st = { table_values: [cell("국정 평가", "40대", "잘못함", 56.9, "7:0"), cell("정부 신뢰", "40대", "잘못함", 55.9, "9:0")] };
  const text = "40대에서 잘못함 응답은 55.9%였다.";
  const f = gray(text, "55.9%");
  greenNamedCells([f], st, text);
  assert.equal(f.status, "추가 확인 필요");
}
// 4) 칸은 숫자 앞에 가장 가까이 나온 이름: "개혁신당은 2.8%, 진보당은 0.8%, 기타 정당은 2.2%"의 2.2를 1.2로 바꿔도 '진보당' 칸에 붙지 않는다.
{
  const st = { table_values: [cell("정당 지지도", "전체", "진보당", 1.2, "8:0"), cell("정당 지지도", "전체", "개혁신당", 2.8, "8:0"), cell("정당 지지도", "기타", "그외다른정당", 1.2, "8:0")] };
  const text = "개혁신당은 2.8%, 진보당은 0.8%, 기타 정당은 1.2%였다.";
  const f = gray(text, "1.2%");
  greenNamedCells([f], st, text);
  assert.equal(f.status, "추가 확인 필요");
}
// 5) 100%·비율 칸, 다른 조사 숫자, 어림값은 보지 않는다.
{
  const st = { table_values: [cell("표", "전체", "비율(%)", 100, "6:0"), cell("정당 지지도", "전체", "국민의힘", 26, "8:0")] };
  const text = "세부 응답 비율 합계는 100%와 다를 수 있다. 국민의힘 26%였다.";
  const a = gray(text, "100%"), b = { ...gray(text, "26%"), scope: "other" }, c = gray(text, "26%", 0, "approximate_expression");
  greenNamedCells([a, b, c], st, text);
  assert.deepEqual([a, b, c].map(f => f.status), ["추가 확인 필요", "추가 확인 필요", "추가 확인 필요"]);
}
// 6) 조원씨앤아이 '▣ 전체 ▣'·한길리서치 '+잘함%' 표기: "직무수행평가는 긍정 29.4%, 부정 68.3%"
{
  const jowon = { table_values: [cell("대통령 국정 평가", "▣ 전체 ▣", "긍정(합)", 29.4, "10:0"), cell("대통령 국정 평가", "▣ 전체 ▣", "부정(합)", 68.3, "10:0")] };
  const text = "직무수행평가는 긍정 29.4%, 부정 68.3%를 기록했다.";
  const fs = [gray(text, "29.4%"), gray(text, "68.3%")];
  greenNamedCells(fs, jowon, text);
  assert.deepEqual(fs.map(f => f.status), ["충족·일치", "충족·일치"]);
  const hangil = { table_values: [cell("통계표", "전체", "+잘함%", 29.8, "5:0"), cell("통계표", "전체", "+잘못함%", 68.5, "5:0")] };
  const t2 = "부정평가는 62.8%에서 68.5%로 올랐다.";
  const g = gray(t2, "68.5%");
  greenNamedCells([g], hangil, t2);
  assert.equal(g.status, "충족·일치");
}
console.log("namedcells_1217 ok");
