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

// ③ 표가 분야마다 나뉜 나열(갤럽 '분야별 평가 [k/7] 공직인사'): 확인된 '경제 정책' 칸과 같은 칸을, 이름이 나온 분야 표에서 찾는다.
//    기사 "공직자 인사(人事)" ↔ 표 "공직인사"(한자 풀이·'자' 한 글자 차이), 짝의 뒤 숫자는 앞 숫자의 이름을 쓴다.
const areaTables = []; let k = 0;
[["경제 정책", 35, 48], ["대북 정책", 25, 50], ["부동산", 24, 57], ["공직인사", 21, 53]].forEach(([a, good, bad], t) => {
  for (const [col, v] of [["잘하고있다ⓐ", good], ["잘못하고있다ⓑ", bad], ["의견유보", 100 - good - bad]])
    areaTables.push({ ...cell(`분야별 평가 [${t + 1}/7] ${a}`, "전체", col, v, 17 + t, k++), table_id: `${17 + t}:0` });
});
const ar = run("그 결과 경제 정책은 35%가 '잘하고 있다', 48%가 '잘못하고 있다'라고 답했고, 대북 25%:50%, 부동산 24%:57%, 공직자 인사(人事) 21%:53%로 나타났다.", { table_values: areaTables });
for (const [q, title] of [["25%", "대북"], ["50%", "대북"], ["24%", "부동산"], ["57%", "부동산"], ["21%", "공직인사"], ["53%", "공직인사"]]) {
  const f = at(ar, q)[0];
  assert.equal(f.status, "충족·일치", `${q} ${f.detail}`);
  assert.ok(f.pdf.table.includes(title), `${q} ${f.pdf.table}`);
}
// 이름 표기: 표 '경제/민생' ↔ 기사 "경제와 민생", 표 '이외인물모름' ↔ 기사 "이외 인물 및 모름".
const reason = { table_values: [cell("긍정 평가 이유", "전체", "외교", 29, 11, 1), cell("긍정 평가 이유", "전체", "경제/민생", 10, 11, 2), cell("긍정 평가 이유", "전체", "전반적으로잘한다", 7, 11, 3)] };
const rs = run("긍정 평가 이유는 외교(29%), 경제와 민생(10%), 전반적으로 잘한다(7%) 순으로 나타났다.", reason);
assert.equal(at(rs, "10%")[0].status, "충족·일치", at(rs, "10%")[0].detail);
console.log("pairs_1222 area ok");

// ④ "李대통령 지지율 43%…부정평가 48%": 대통령 국정 평가 표 / 전체 / 긍정·부정 칸(같은 값이 정책 평가 표에도 있어 회색이던 것).
const nbs = { table_values: [cell("국정운영 평가", "전체", "잘하고있다", 43, 8, 1), cell("국정운영 평가", "전체", "잘못하고있다", 48, 8, 2),
  cell("주요 정책 과제 평가 - 대북 정책", "전체", "잘하고있다", 43, 9, 3), cell("주요 정책 과제 평가 - 대북 정책", "전체", "잘못하고있다", 48, 9, 4),
  cell("정당 지지도", "전체", "더불어민주당", 35, 10, 5), cell("정당 지지도", "전체", "국민의힘", 26, 10, 6)] };
const nb = run("李대통령 지지율 43%…부정평가 2주전보다 3%p 오른 48%[NBS]", nbs);
assert.equal(at(nb, "43%")[0].status, "충족·일치", at(nb, "43%")[0].detail);
assert.equal(at(nb, "43%")[0].pdf.table, "국정운영 평가");
assert.equal(at(nb, "48%")[0].pdf?.column, "잘못하고있다", at(nb, "48%")[0].detail);
// 어림 표현("40%선 붕괴")은 칸 값과 맞춰 보지 않는다.
const edge = run("이재명 대통령 국정지지율 40%선이 10주 만에 다시 붕괴됐다.", { table_values: [cell("국정운영 평가", "전체", "잘하고있다", 40, 8, 1)] });
assert.notEqual(at(edge, "40%")[0].approvalCell, true);
assert.ok(!/국정 평가 표 전체 줄/.test(at(edge, "40%")[0].detail || ""));
console.log("pairs_1222 approval ok");
