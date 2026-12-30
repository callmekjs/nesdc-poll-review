// 집단별 응답 짝 나열(2026-12-30 회색 정리 5차): 나열한 숫자가 모두 같은 칸 차례로 맞을 때만 초록.
import assert from "node:assert/strict";
import { greenGroupPairs } from "../webservice/lib/grouppairs.mjs";
import { segments } from "../webservice/lib/numbers.mjs";

const TITLE = "중지된 이재명 재판 진행 의견";
const data = [
  ["서울", 204, 50.3, 28.0, 19.3], ["경기·인천", 315, 51.7, 21.0, 22.9], ["강원·제주", 41, 64.9, 20.1, 12.6],
  ["만30대", 124, 66.0, 18.8, 13.4], ["만40대", 171, 47.7, 36.1, 13.8],
];
const cols = ["지금바로다시진행해야한다", "임기후진행해야한다", "공소자체를취소해야한다"];
let k = 0;
const all = data.flatMap(([row, n, ...vals]) => [
  { page: 27, table_title: TITLE, table_id: "27:1", row_label: row, column_label: "조사완료사례수", value: n, raw: String(n), unit: "", rect: [k++, 0, 0, 0] },
  ...vals.map((v, j) => ({ page: 27, table_title: TITLE, table_id: "27:1", row_label: row, column_label: cols[j], value: v, raw: v.toFixed(1), unit: "%", rect: [k++, j, 0, 0] })),
]);
const pctCells = all.filter(c => c.unit === "%");
const table = () => ({ title: TITLE, cells: pctCells, rows: data.map(d => d[0]), columns: cols });

const run = text => {
  const findings = [...text.matchAll(/\d+(?:\.\d+)?%/g)].map((m, i) => ({ id: `number-${i}`, status: "추가 확인 필요", comparisonReason: "unresolved_cell", article: { quote: m[0], start: m.index, end: m.index + m[0].length } }));
  greenGroupPairs(findings, [table()], segments(text), text, all);
  return findings.map(f => f.status === "충족·일치" ? `${f.pdf.row}/${f.pdf.column}` : null);
};

const lead = "‘즉각 재개’와 ‘공소 취소’ 응답은 ";
assert.deepEqual(run(lead + "서울(204명) 50.3%와 19.3%, 경기·인천(315명) 51.7%와 22.9%였다."),
  ["서울/지금바로다시진행해야한다", "서울/공소자체를취소해야한다", "경기·인천/지금바로다시진행해야한다", "경기·인천/공소자체를취소해야한다"]);
assert.deepEqual(run("연령별로는 30대(124명) 66.0%와 13.4%, 40대(171명) 47.7%와 13.8%였다."),
  ["만30대/지금바로다시진행해야한다", "만30대/공소자체를취소해야한다", "만40대/지금바로다시진행해야한다", "만40대/공소자체를취소해야한다"], "30대 ↔ 만30대");
assert.deepEqual(run(lead + "서울(204명) 50.3%와 19.3%, 경기·인천(315명) 51.7%와 22.8%였다."), [null, null, null, null], "하나라도 다르면 문장 전체 그대로");
assert.deepEqual(run(lead + "서울(204명) 19.3%와 50.3%, 경기·인천(315명) 51.7%와 22.9%였다."), [null, null, null, null], "토막마다 차례가 다르면 아님");
assert.deepEqual(run(lead + "서울(200명) 50.3%와 19.3%, 경기·인천(315명) 51.7%와 22.9%였다."), [null, null, null, null], "사람 수가 사례수와 다르면 아님");
assert.deepEqual(run(lead + "서울(204명) 50.3%와 19.3%였다."), [null, null], "토막 하나뿐이면(확인된 차례 없이) 아님");
assert.deepEqual(run(lead + "서울(204명) 50.3%와 19.3%, 경기·인천(315명) 51.7%와 22.9%였다. 강원·제주는 64.9%와 12.6%였지만 사례수가 적다."),
  ["서울/지금바로다시진행해야한다", "서울/공소자체를취소해야한다", "경기·인천/지금바로다시진행해야한다", "경기·인천/공소자체를취소해야한다",
    "강원·제주/지금바로다시진행해야한다", "강원·제주/공소자체를취소해야한다"], "같은 문단 토막 하나짜리 문장은 확인된 차례로");
assert.deepEqual(run(lead + "서울(204명) 50.3%와 19.3%, 경기·인천(315명) 51.7%와 22.9%였다. 강원·제주는 64.9%와 12.7%였지만 사례수가 적다.").slice(4), [null, null],
  "확인된 차례라도 값이 다르면 그대로");
assert.deepEqual(run(lead + "서울(204명) 50.3%와 19.3%, 경기·인천(315명) 51.7%와 22.9%, 강원·제주(41명) 64.9%와 12.9%였다."),
  ["서울/지금바로다시진행해야한다", "서울/공소자체를취소해야한다", "경기·인천/지금바로다시진행해야한다", "경기·인천/공소자체를취소해야한다", null, null],
  "셋 중 둘이 맞으면 맞은 집단만 초록, 다른 집단은 회색(빨강 아님)");
assert.deepEqual(run(lead + "서울(204명) 50.3%와 19.3%, 경기·인천(315명) 51.7%와 22.8%, 강원·제주(41명) 64.9%와 12.9%였다."), [null, null, null, null, null, null],
  "맞는 집단이 절반 이하면 아무것도 바꾸지 않음");
console.log("group_pairs_1230: 통과");
