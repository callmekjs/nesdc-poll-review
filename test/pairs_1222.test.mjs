// 2026-12-22 담당자 "한 문장에 하나는 제대로 읽고 하나는 못 읽어": 짝 숫자·나열 숫자는 함께 확인된 줄로 같이 판정한다.
import assert from "node:assert/strict";
import { compareNumbers } from "../webservice/lib/numbers.mjs";
import { greenNamedCells } from "../webservice/lib/namedcells.mjs";

const cell = (title, row, column, value, page, i) => ({ value, unit: "%", raw: `${value}%`, table_title: title, row_label: row, column_label: column,
  context: `${title} / ${row} / ${column}`, page, rect: [10 * i, page, 10 * i + 5, page + 1], source: "detected_table", table_id: `${page}:0` });
const run = (text, stats) => { const f = compareNumbers(text, { statistics: stats }); greenNamedCells(f, stats, text); return f; };
const at = (fs, q) => fs.filter(x => x.article?.quote === q);

// ① 짝 숫자: "무당(無黨)층(26%:52%)" — 26%가 값만 같은 정당 지지도 표(전체/무당층 26%)에 붙어도, 짝 52%와 함께 있는 직무 평가 '무당층' 줄로 판정.
const gallup = { table_values: [
  cell("대통령 직무 수행 평가", "전체", "잘하고있다", 40, 10, 1), cell("대통령 직무 수행 평가", "전체", "잘못하고있다", 50, 10, 2),
  cell("대통령 직무 수행 평가", "무당층", "잘하고있다", 26, 10, 3), cell("대통령 직무 수행 평가", "무당층", "잘못하고있다", 52, 10, 4),
  cell("대통령 직무 수행 평가", "중도", "잘하고있다", 38, 10, 5), cell("대통령 직무 수행 평가", "중도", "잘못하고있다", 50, 10, 6),
  cell("정당 지지도", "전체", "무당층", 26, 13, 7), cell("정당 지지도", "전체", "더불어민주당", 41, 13, 8), cell("정당 지지도", "중도", "무당층", 38, 13, 9),
] };
const g = run("지지 정당이 없는 무당(無黨)층(26%:52%)과 중도층(38%:50%)에서는 부정 평가가 많았다.", gallup);
for (const [q, row] of [["26%", "무당층"], ["52%", "무당층"], ["38%", "중도"], ["50%", "중도"]]) {
  const f = at(g, q)[0];
  assert.equal(f.status, "충족·일치", `${q} ${f.status} ${f.detail}`);
  assert.equal(f.pdf.table, "대통령 직무 수행 평가", `${q} ${f.pdf.table}`);
  assert.equal(f.pdf.row, row);
}
assert.ok(g.every(x => x.status !== "수치 불일치"));

// 줄 이름이 문장에 없으면 짝만으로 초록을 만들지 않는다("정당 지지율이 각각 35%, 26%"가 경제 전망 '서울' 줄에 우연히 맞던 것).
const econ = { table_values: [cell("경제 전망", "서울", "대체로나쁘다", 35, 23, 1), cell("경제 전망", "서울", "대체로좋다", 26, 23, 2),
  cell("정당 지지도", "전체", "더불어민주당", 41, 5, 3), cell("정당 지지도", "전체", "국민의힘", 30, 5, 4)] };
const e = run("더불어민주당과 국민의힘의 정당 지지율이 각각 35%, 26%를 기록했다.", econ);
assert.ok(e.every(x => !(x.status === "충족·일치" && x.pdf?.table === "경제 전망")), JSON.stringify(e.map(x => [x.status, x.pdf?.table])));

// ② 나열: 같은 문장의 다른 항목이 한 표 한 줄로 확인됐으면, 숫자 바로 앞 이름의 칸으로 판정("국민의힘 이진숙 의원 5.8%").
const cand = { table_values: [
  cell("범여권 대선후보 적합도", "합계", "조국", 9.9, 9, 1), cell("범여권 대선후보 적합도", "합계", "이진숙", 5.8, 9, 2),
  cell("범여권 대선후보 적합도", "합계", "정청래", 5.7, 9, 3), cell("범여권 대선후보 적합도", "국민의힘", "이진숙", 11.0, 9, 4),
  cell("범여권 대선후보 적합도", "더불어민주당", "정청래", 10.0, 9, 5), cell("범여권 대선후보 적합도", "더불어민주당", "조국", 20.0, 9, 6),
] };
const c = run("이어 조국 원장 9.9%, 국민의힘 이진숙 의원 5.8%, 민주당 정청래 의원 5.7%로 조사됐다.", cand);
for (const q of ["9.9%", "5.8%", "5.7%"]) assert.equal(at(c, q)[0].status, "충족·일치", `${q} ${at(c, q)[0].detail}`);
assert.equal(at(c, "5.8%")[0].pdf.row, "합계");
console.log("pairs_1222 ok");
