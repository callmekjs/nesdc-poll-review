// 2026-12-22 밤 실제 검토(12-21~22) 분석 1단계 — 한 문장에 초록과 회색이 섞이던 숫자 가운데 연보라·조사방법으로 풀 것.
import assert from "node:assert/strict";
import { compareNumbers } from "../webservice/lib/numbers.mjs";
import { applyAiCellPicks, buildAiTables } from "../webservice/lib/aicells.mjs";

const cell = (title, row, column, value, page, i) => ({ value, unit: "%", raw: `${value}%`, table_title: title, row_label: row, column_label: column,
  context: `${title} / ${row} / ${column}`, page, rect: [10 * i, page, 10 * i + 5, page + 1], source: "detected_table", table_id: `${page}:0` });
const at = (fs, q) => fs.filter(x => x.article?.quote === q);
const reg = extra => ({ pages: [{ text: `선거명 정기(정례)조사,정당지지도, (전국 정기(정례)조사 정당지지도 12월 3주차 ${extra} ) 조사의뢰자 아시아경제 조사기관명 (주)리얼미터 `
  + "조사일시 2026-12-17 11 시 00 분 ~ 17 시 00 분 표본의 크기 구분 조사완료 사례수(명) 전체 1000 1000 조사방법 무선 ARS 조사방법 1 100 % 피조사자 선정방법 "
  + "유선 0 % 무선 100 % 응답률 3.8 % 95% 신뢰수준 ±3.1 %p", page: 1 }] });

// ④ "직전 조사에서는 X, Y로 비슷했지만 이번 주엔 Z, W": 앞 두 숫자는 지난 시점(연보라), 뒤 두 숫자는 이번 값.
{
  const stats = { table_values: [cell("국정수행 평가", "전체", "긍정평가", 45.2, 3, 1), cell("국정수행 평가", "전체", "부정평가", 54.8, 3, 2),
    cell("국정수행 평가", "서울", "긍정평가", 40.1, 3, 3), cell("국정수행 평가", "서울", "부정평가", 59.9, 3, 4)] };
  const f = compareNumbers("직전 조사에서는 긍정 평가 48.9%, 부정 평가 48.8%로 비슷했지만 이번 주엔 긍정 평가 45.2%, 부정 평가 54.8%로 부정 평가가 9.6%p 앞섰다.", { statistics: stats });
  for (const q of ["48.9%", "48.8%"]) assert.ok(at(f, q)[0].outsidePdf && at(f, q)[0].status === "추가 확인 필요", `${q} 연보라: ${at(f, q)[0].status} ${at(f, q)[0].detail}`);
  for (const q of ["45.2%", "54.8%"]) assert.equal(at(f, q)[0].status, "충족·일치", `${q}: ${at(f, q)[0].detail}`);
}

// ⑤ "자동응답 방식 100%로 실시됐다" → 등록현황 '무선 ARS 조사방법 1 100 %'와 대조. 방법별 결과("ARS 59.0%로 집계")는 아님. 값이 다르면 빨강 아님.
{
  const stats = { table_values: [cell("정당 지지도", "전체", "국민의힘", 44.7, 5, 1), cell("응답자 특성", "전체", "남", 49.6, 1, 2)] };
  const f = compareNumbers("이번 조사는 무선전화 100% 자동응답 방식 100%로 실시됐다. 응답률은 3.8%다.", { registration: reg(""), statistics: stats });
  const shares = at(f, "100%");
  assert.equal(shares.length, 2);
  assert.ok(shares.every(x => x.status === "충족·일치"), JSON.stringify(shares.map(x => [x.registrationField, x.status, x.detail])));
  assert.equal(shares[1].registrationField, "ars");
  const g = compareNumbers("탄핵 반대는 전화면접 55.4%, ARS 59.0%로 집계됐다.", { registration: reg(""), statistics: stats });
  assert.ok(at(g, "59.0%").every(x => x.registrationField !== "ars"));
  const h = compareNumbers("이번 조사는 무선전화 자동응답 방식 90%로 실시됐다.", { registration: reg(""), statistics: stats });
  assert.ok(at(h, "90%").every(x => x.status !== "수치 불일치"), at(h, "90%")[0]?.detail);
}

// ⑥ 등록현황이 정당 지지도만이고 결과표에 국정 평가 표가 없으면, 표본 수를 적지 않은 기사의 대통령 지지율도 다른 조사(연보라).
{
  const stats = { table_values: [cell("응답자 특성", "전체", "남", 49.6, 1, 1), cell("응답자 특성", "전체", "여", 50.4, 1, 2),
    cell("정당 지지도", "전체", "국민의힘", 44.7, 5, 3), cell("정당 지지도", "전체", "더불어민주당", 31.3, 5, 4)] };
  const text = "李대통령 지지율 29.3%…호남서 14.2%p 빠져. 이 대통령의 국정수행 긍정평가는 29.3%로 집계됐다. 정당 지지율은 국민의힘 44.7%, 민주당 31.3%였다.";
  const f = compareNumbers(text, { registration: reg(""), statistics: stats });
  assert.ok(at(f, "29.3%").every(x => x.outsidePdf), JSON.stringify(at(f, "29.3%").map(x => x.detail)));
  assert.equal(at(f, "44.7%")[0].status, "충족·일치");
  // 등록 이름에 '사회 현안 등'이 붙으면(NBS — 국정 평가도 같은 조사) 쓰지 않는다.
  const n = compareNumbers(text, { registration: reg("(사회 현안 등)"), statistics: stats });
  assert.ok(at(n, "29.3%").every(x => !x.outsidePdf), "NBS 같은 조사는 연보라 아님");
}

// ⑥ AI가 '다른 조사'라고 답한 숫자: 숫자 바로 뒤 "를 기록한 리얼미터"도 기관 단서다. 이번 기관 이름 뒤 숫자는 그대로.
{
  const tables = buildAiTables({ statistics: { table_values: [cell("대통령 직무 평가", "전체", "잘함", 31.2, 3, 1)] } });
  const text = "자체 기관인 '여론조사꽃' 자동응답 조사에서 이 대통령 지지율이 31.2%로, 29.3%를 기록한 리얼미터와 비슷하다며 내다봤습니다.";
  const run = quote => {
    const start = text.indexOf(quote);
    const f = { id: "number-0", item: "기사 수치", status: "추가 확인 필요", article: { start, end: start + quote.length, quote }, pdf: null, detail: "", comparisonReason: "unresolved_cell" };
    applyAiCellPicks([f], [{ id: "number-0", kind: "other_survey", table_id: -1, row: "", column: "" }], tables, text, { ownNames: ["여론조사꽃"] });
    return f;
  };
  assert.ok(run("29.3%").outsidePdf, "29.3% 연보라");
  assert.ok(!run("31.2%").outsidePdf, "31.2%는 이번 기관 값");
}
console.log("mixed_1222 ok");

// 2단계 — 함께 맞는 나열(namedcells greenJointLists)
import { greenNamedCells } from "../webservice/lib/namedcells.mjs";
{
  const run = (text, stats) => { const f = compareNumbers(text, { statistics: stats }); greenNamedCells(f, stats, text); return f; };
  // ▲ 나열: 줄 이름 '인천/경기' ↔ '경기인천', 칸 '긍정평가(1+2)' ↔ '잘함'
  const t = "국정운영 지지도";
  const stats = { table_values: [
    cell(t, "전체", "긍정평가(1+2)", 31.0, 5, 1), cell(t, "전체", "부정평가(3+4)", 66.0, 5, 2),
    cell(t, "서울", "긍정평가(1+2)", 33.1, 5, 3), cell(t, "서울", "부정평가(3+4)", 62.7, 5, 4),
    cell(t, "인천/경기", "긍정평가(1+2)", 30.1, 5, 5), cell(t, "인천/경기", "부정평가(3+4)", 66.7, 5, 6),
    cell(t, "40대", "긍정평가(1+2)", 33.1, 5, 7), cell(t, "40대", "부정평가(3+4)", 64.0, 5, 8),
    cell("정당 지지도", "전체", "더불어민주당", 30.1, 4, 9),
    cell(t, "잘함", "긍정평가(1+2)", 100, 5, 10), cell(t, "잘함", "부정평가(3+4)", 0, 5, 11), // 국정 긍정 응답자 줄(함정)
  ] };
  const f = run("권역별 ▲서울 잘함 33.1%(-3.4%p) 못함 62.7%(+3.7%p) ▲경기인천 잘함 30.1%(-5.5%p) 못함 66.7%(+5.4%p) 등이다.", stats);
  for (const [q, row] of [["33.1%", "서울"], ["62.7%", "서울"], ["30.1%", "인천/경기"], ["66.7%", "인천/경기"]]) {
    const x = at(f, q)[0];
    assert.equal(x.status, "충족·일치", `${q} ${x.detail}`);
    assert.equal(x.pdf.row, row);
  }
  // 한 숫자라도 이름 나온 칸 값이 다르면 그 토막은 초록으로 만들지 않는다(서울 못함 61.0%는 표에 없음).
  const g = run("권역별 ▲서울 잘함 33.1%(-3.4%p) 못함 61.0%(+3.7%p) ▲경기인천 잘함 30.1%(-5.5%p) 못함 66.7%(+5.4%p) 등이다.", stats);
  assert.ok(at(g, "33.1%")[0].status !== "충족·일치", at(g, "33.1%")[0].detail);
  assert.ok(g.every(x => x.status !== "수치 불일치"));
  // 이름 나열: 같은 이름이 두 표에 있어도 넷이 모두 맞는 표는 하나.
  const c = { table_values: [
    cell("차기 대선후보 적합도", "전체", "오세훈", 21, 9, 1), cell("차기 대선후보 적합도", "전체", "한동훈", 15.3, 9, 2),
    cell("차기 대선후보 적합도", "전체", "장동혁", 12.9, 9, 3), cell("차기 대선후보 적합도", "전체", "김민석", 10, 9, 4),
    cell("범야권 대선후보 적합도", "전체", "오세훈", 30, 10, 5), cell("범야권 대선후보 적합도", "전체", "한동훈", 22, 10, 6),
    cell("범야권 대선후보 적합도", "전체", "장동혁", 18, 10, 7), cell("범여권 대선후보 적합도", "전체", "김민석", 25, 11, 8),
  ] };
  const h = run("오세훈21%·한동훈15.3%·장동혁12.9%·김민석10%", c);
  for (const q of ["21%", "15.3%", "12.9%", "10%"]) assert.equal(at(h, q)[0].status, "충족·일치", `${q} ${at(h, q)[0].detail}`);
}
console.log("mixed_1222 joint ok");

// 3단계 — 합계
{
  const run = (text, stats) => { const f = compareNumbers(text, { statistics: stats }); greenNamedCells(f, stats, text); return f; };
  // "적임자가 없거나 잘 모르겠다는 응답이 … 47.8%": 칸 이름 '없다%'·'잘모름%'
  const q = "더불어민주당 강릉 후보로 누가 적임자라 생각하십니까?";
  const s = { table_values: [cell(q, "전체", "김철수%", 21.0, 6, 1), cell(q, "전체", "기타%", 4.5, 6, 2), cell(q, "전체", "없다%", 28.5, 6, 3), cell(q, "전체", "잘모름%", 19.3, 6, 4)] };
  const f = run("기타 인물 4.5%, 적임자가 없다 28.5%, 잘 모르겠다 19.3%로 적임자가 없거나 잘 모르겠다는 응답이 전체의 절반에 달하는 47.8%였다.", s);
  assert.equal(at(f, "47.8%")[0].status, "충족·일치", at(f, "47.8%")[0].detail);
  const g = run("적임자가 없다 28.5%, 잘 모르겠다 19.3%로 적임자가 없거나 잘 모르겠다는 응답이 47.0%였다.", s);
  assert.ok(at(g, "47.0%")[0].status !== "충족·일치" && at(g, "47.0%")[0].status !== "수치 불일치");
  // 괄호 세부 뒤 합계: "긍정 평가('매우 잘하고 있다' 18.9%, '대체로 잘하고 있다' 12.0%)는 31.0%"
  const t = "대통령 국정운영 지지도";
  const a = { table_values: [cell(t, "전체", "매우잘하고있다(1)", 18.9, 5, 1), cell(t, "전체", "대체로잘하고있다(2)", 12.0, 5, 2),
    cell(t, "전체", "긍정평가(1+2)", 31.0, 5, 3), cell(t, "전체", "부정평가(3+4)", 66.1, 5, 4)] };
  const h = run("이 대통령 국정수행에 대한 긍정 평가('매우 잘하고 있다' 18.9%, '대체로 잘하고 있다' 12.0%)는 31.0%로 나타났습니다.", a);
  for (const x of ["18.9%", "12.0%", "31.0%"]) assert.equal(at(h, x)[0].status, "충족·일치", `${x} ${at(h, x)[0].detail}`);
  assert.equal(at(h, "31.0%")[0].pdf.column, "긍정평가(1+2)");
}
console.log("mixed_1222 sum ok");

// 4단계 — 나열 속 '기타'(칸 '그외다른정당'), 첫 이름이 줄 이름이기도 한 경우, '개혁신당'의 '혁신당', '40% 붕괴' 어림
{
  const run = (text, stats) => { const f = compareNumbers(text, { statistics: stats }); greenNamedCells(f, stats, text); return f; };
  const p = "정당지지도";
  const s = { table_values: [cell(p, "전체", "더불어민주당", 32.7, 8, 1), cell(p, "전체", "국민의힘", 47.1, 8, 2), cell(p, "전체", "조국혁신당", 7.6, 8, 3),
    cell(p, "전체", "진보당", 1.6, 8, 4), cell(p, "전체", "개혁신당", 4.0, 8, 5), cell(p, "전체", "그외다른정당", 1.9, 8, 6), cell(p, "전체", "지지정당없음", 4.8, 8, 7),
    cell(p, "조국혁신당", "조국혁신당", 90.0, 8, 8), cell(p, "개혁신당", "개혁신당", 88.0, 8, 9)] };
  const f = run("이어 조국혁신당 7.6%, 개혁신당 4.0%, 진보당 1.6%, '기타' 1.9%, '없음' 4.8%다.", s);
  assert.equal(at(f, "1.9%")[0].status, "충족·일치", at(f, "1.9%")[0].detail);
  assert.equal(at(f, "1.9%")[0].pdf.column, "그외다른정당");
  const g = compareNumbers("‘못함’ 8%p뛴 65.4%…4050 지지 40% 붕괴", { statistics: s });
  assert.equal(at(g, "40%")[0].comparisonReason, "approximate_expression");
}
console.log("mixed_1222 list2 ok");
