// 묶음 문항 표("국가기관별 신뢰 - 정부" 등, 2026-12-30 회색 정리): 항목 이름 + 숫자만 적은 목록을 표와 맞춤.
import assert from "node:assert/strict";
import { greenBatteryItems } from "../webservice/lib/battery.mjs";
import { segments } from "../webservice/lib/numbers.mjs";

const cell = (page, title, column, value, row = "전체") => ({ page, table_title: title, row_label: row, column_label: column, value, raw: String(value), unit: "%", rect: [page, column.length, value, 1] });
const cells = [
  ...[["정부", 43, 51], ["국회", 22, 73], ["경찰", 41, 50]].flatMap(([item, yes, no], k) => [
    cell(16 + k, `국가기관별 신뢰 - ${item}`, "매우신뢰한다", 5), cell(16 + k, `국가기관별 신뢰 - ${item}`, "신뢰한다", yes), cell(16 + k, `국가기관별 신뢰 - ${item}`, "신뢰하지않는다", no)]),
  ...[["(1) 노동정책", 35, 52], ["(2) 교육정책", 33, 50]].flatMap(([item, yes, no], k) => [
    cell(11 + k, `주요 정책 과제 평가: ${item}`, "잘하고있다", yes), cell(11 + k, `주요 정책 과제 평가: ${item}`, "잘못하고있다", no)]),
];
const run = text => {
  const findings = [...text.matchAll(/\d+%/g)].map((m, i) => ({ id: `number-${i}`, status: "추가 확인 필요", comparisonReason: "unresolved_cell", article: { quote: m[0], start: m.index, end: m.index + m[0].length } }));
  greenBatteryItems(findings, cells, segments(text), text);
  return findings.map(f => f.status === "충족·일치" ? f.pdf.page : null);
};
assert.deepEqual(run("국가기관 신뢰도는 정부 43%, 경찰 41%, 국회 22% 순이었다."), [16, 18, 17]);
assert.deepEqual(run("국가기관 신뢰도는 정부 44%, 경찰 41%, 국회 22% 순이었다."), [null, 18, 17], "값이 다르면 초록 아님(빨강도 아님)");
assert.deepEqual(run("정부 43%, 경찰 41%였다."), [null, null], "주제 낱말(신뢰)이 없으면 보지 않음");
assert.deepEqual(run("국회를 신뢰하지 않는다는 응답은 73%였다."), [17], "문장에 응답 이름이 있으면 그 칸");
assert.deepEqual(run("분야별 긍정 평가는 노동정책 35%, 교육 33%였다."), [11, 12], "'잘하고 있다' 칸 ↔ '긍정', '교육정책' ↔ '교육'");
assert.deepEqual(run("분야별 정책 평가는 노동정책 35%, 교육 33%였다."), [null, null], "응답 이름이 없고 주제로 시작하는 칸도 없으면 고르지 않음");
console.log("battery_items_1230: 통과");
