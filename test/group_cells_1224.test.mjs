// 여러 칸이 같은 값인 숫자(2026-12-24): 집단 응답자 수·'각 N%' 묶음. 회색 → 초록만.
import assert from "node:assert/strict";
import { greenGroupCells } from "../webservice/lib/groupcells.mjs";

const cell = (page, table, row, column, value, unit = "명") => ({ page, table_index: 0, table_id: `${page}:${table}`, table_title: `표${page}`,
  row_label: row, column_label: column, value, raw: unit === "%" ? `${value}%` : String(value), unit, rect: [0, 0, 1, 1], source: "detected_table" });
const gray = (text, quote) => { const start = text.indexOf(quote); return { id: "number-1", status: "추가 확인 필요", comparisonReason: "cell_connection_uncertain", detail: "회색", article: { quote, start, end: start + quote.length } }; };

// ① 부정 평가자 616명: 표 5개는 616, 일부 응답자 문항 표 1개는 495 → 616이면 초록
const counts = [13, 14, 15, 19].flatMap(p => [cell(p, 0, "부정 평가자", "조사완료사례수", 620), cell(p, 0, "부정 평가자", "가중적용사례수", 616), cell(p, 0, "긍정 평가자", "가중적용사례수", 316)])
  .concat([cell(20, 0, "부정 평가자", "조사완료사례수", 498), cell(20, 0, "부정 평가자", "가중적용사례수", 495)]);
let text = "직무 수행 부정 평가 이유를 물어보니(616명, 자유응답) 인사가 많았다.";
let f = [gray(text, "616명")];
greenGroupCells(f, { table_values: counts }, text);
assert.equal(f[0].status, "충족·일치");
// 값이 다르면(617명) 그대로 회색, 빨강 없음
text = "직무 수행 부정 평가 이유를 물어보니(617명, 자유응답) 인사가 많았다.";
f = [gray(text, "617명")]; greenGroupCells(f, { table_values: counts }, text);
assert.equal(f[0].status, "추가 확인 필요");
// 일부 표 값이 더 많으면(495가 다수) 초록 아님
text = "부정 평가자(616명) 중";
f = [gray(text, "616명")]; greenGroupCells(f, { table_values: [cell(13, 0, "부정 평가자", "가중적용사례수", 616), cell(14, 0, "부정 평가자", "가중적용사례수", 495), cell(15, 0, "부정 평가자", "가중적용사례수", 495)] }, text);
assert.equal(f[0].status, "추가 확인 필요");

// ② '각 4%': 두 이름의 칸이 모두 4%면 초록, 하나라도 다르면 회색
const reasons = [cell(5, 0, "전체", "외교", 35, "%"), cell(5, 0, "전체", "추진력/실행력/속도감", 4, "%"), cell(5, 0, "전체", "전반적으로잘한다", 4, "%"), cell(5, 0, "전체", "국민을위함", 3, "%")];
text = "‘외교’(35%), ‘추진력/실행력/속도감’과 ‘전반적으로 잘한다’(각 4%), ‘국민을 위함’(3%) 순이었다.";
f = [gray(text, "4%")]; greenGroupCells(f, { table_values: reasons }, text);
assert.equal(f[0].status, "충족·일치");
text = "‘추진력/실행력/속도감’과 ‘국민을 위함’(각 4%) 순이었다.";
f = [gray(text, "4%")]; greenGroupCells(f, { table_values: reasons }, text);
assert.equal(f[0].status, "추가 확인 필요");
console.log("group_cells_1224 ok");
