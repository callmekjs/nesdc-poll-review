// 집단 사람 수(2026-12-30 회색 정리): "▲민주당(356명)" ↔ 결과표 더불어민주당 줄 사례수 칸.
import assert from "node:assert/strict";
import { greenSampleCounts } from "../webservice/lib/samplecount.mjs";

const cell = (row, column, value) => ({ page: 8, table_title: "국정운영 평가", row_label: row, column_label: column, value, raw: String(value), unit: "명", rect: [8, row.length, value, 1] });
const table = [cell("더불어민주당", "조사완료사례수", 340), cell("더불어민주당", "가중값적용사례수", 356), cell("국민의힘", "조사완료사례수", 426), cell("국민의힘", "가중값적용사례수", 410)];
const run = text => {
  const findings = [...text.matchAll(/\d+명/g)].map((m, i) => ({ id: `number-${i}`, status: "추가 확인 필요", comparisonReason: "unresolved_cell", article: { quote: m[0], start: m.index, end: m.index + m[0].length } }));
  greenSampleCounts(findings, table, text);
  return findings.map(f => f.status === "충족·일치" ? f.pdf.column : null);
};
assert.deepEqual(run("▲민주당(356명) 잘함 81.7% ▲국민의힘(426명) 잘함 3.4%"), ["가중값적용사례수", "조사완료사례수"]);
assert.deepEqual(run("▲민주당(357명) 잘함 81.7%"), [null], "값이 다르면 초록 아님(빨강도 아님)");
assert.deepEqual(run("민주당(조사완료 사례수 356명)"), [null], "'조사완료'라고 했으면 그 칸만");
assert.deepEqual(run("응답자 356명 가운데"), [null], "괄호 속 집단 사람 수가 아니면 보지 않음");
console.log("sample_count_1230: 통과");
