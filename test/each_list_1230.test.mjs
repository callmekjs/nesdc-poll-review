// '각각' 순서 짝(2026-12-30 회색 정리 4차): 목록 숫자가 모두 차례대로 맞을 때만 초록.
import assert from "node:assert/strict";
import { greenEachLists } from "../webservice/lib/eachlist.mjs";
import { segments } from "../webservice/lib/numbers.mjs";

const cells = [["18~29세", "반대한다", 52], ["30대", "반대한다", 54], ["18~29세", "찬성한다", 30], ["30대", "찬성한다", 28]]
  .map(([row, column, value], k) => ({ page: 17, table_title: "한국은행 지방 이전", row_label: row, column_label: column, value, raw: String(value), unit: "%", rect: [17, k, value, 1] }));
const table = { title: "한국은행 지방 이전", cells, rows: ["18~29세", "30대"], columns: ["찬성한다", "반대한다"] };
const run = text => {
  const findings = [...text.matchAll(/\d+%/g)].map((m, i) => ({ id: `number-${i}`, status: "추가 확인 필요", comparisonReason: "unresolved_cell", article: { quote: m[0], start: m.index, end: m.index + m[0].length } }));
  greenEachLists(findings, [table], segments(text), text);
  return findings.map(f => f.status === "충족·일치" ? f.pdf.row : null);
};
assert.deepEqual(run("18~29세와 30대에서 '반대한다'는 응답이 각각 52%와 54%였다."), ["18~29세", "30대"]);
assert.deepEqual(run("18~29세와 30대에서 '반대한다'는 응답이 각각 54%와 52%였다."), [null, null], "차례가 바뀌면 초록 아님");
assert.deepEqual(run("18~29세와 30대에서 '반대한다'는 응답이 각각 52%와 55%였다."), [null, null], "하나라도 다르면 둘 다 그대로");
console.log("each_list_1230: 통과");
