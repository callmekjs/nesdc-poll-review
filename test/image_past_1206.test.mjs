// 그림 속 지난 시점 값 연보라(2026-12-06, scripts/qa-images.mjs 점검 후속).
// ① 이번 조사보다 앞선 시점("11월 3주", "8월")인데 결과표에 그 시점 줄이 없으면 PDF에 없는 정보(연보라, 판정은 회색 그대로).
// ② AI가 줄·칸을 뒤바꿔 적은 추이 그림(줄 '더불어민주당', 칸 '8월')은 바꿔서 월별 줄과 대조한다(이데일리 '절대 찍고 싶지 않은 정당').
// ③ 괄호 날짜가 붙은 시점 이름("10월 (11/7~8)")은 '2026년 10월(11/07~08)' 줄로 잇는다.
import assert from "node:assert/strict";
import { isPastPoint } from "../webservice/lib/numbers.mjs";
import { applyImageReadings } from "../webservice/lib/aiimages.mjs";

const reg = d => ({ registration: { pages: [{ number: 1, text: `조사의뢰자 아시아경제 조사기관명 리얼미터 공동조사기관명 없음 조사지역 전국 조사일시 ${d} 조사일수` }] } });
const weekly = reg("2026-11-26 2026-11-27"), monthly = reg("2026-11-28 2026-11-29 2026-11-30"), january = reg("2027-01-05 2027-01-06");
for (const [p, label, want] of [[weekly, "11월 3주", true], [weekly, "11월 4주", false], [weekly, "11월 5주", false], [weekly, "8월 2주", true], [weekly, "10월 5주", true],
  [monthly, "8월", true], [monthly, "11월", false], [monthly, "10월 (11/7~8)", true], [monthly, "2026년 9월", true], [monthly, "2026년 12월", false], [monthly, "전체", false],
  [january, "12월", true], [january, "2026년 12월", true], [january, "1월", false]]) assert.equal(isPastPoint(label, p), want, label);

let y = 10;
const cell = (row, column, value, title, table_id = "5:0") => ({ value, unit: "%", raw: value.toFixed(1), table_title: title, row_label: row, column_label: column,
  page: 5, rect: [10, y, 20, (y += 12) - 2], table_index: 0, table_id, source: "detected_table" });

// ①
{
  const pdfs = { ...weekly, statistics: { table_values: [cell("◈전체◈", "더불어민주당", 31.8, "정당 지지도"), cell("◈전체◈", "국민의힘", 42.6, "정당 지지도")] } };
  const f = applyImageReadings([{ index: 0, caption: "리얼미터 주간 정당 지지도 추이" }], [{ index: 0, state: "ok", poll: "own", source_text: "리얼미터", values: [
    { raw: "35.6", label: "11월 3주 더불어민주당", table_id: 0, row: "11월 3주", column: "더불어민주당" },
    { raw: "31.8", label: "11월 4주 더불어민주당", table_id: 0, row: "11월 4주", column: "더불어민주당" },
    { raw: "40.0", label: "20대 국민의힘", table_id: 0, row: "20대", column: "국민의힘" }] }], pdfs, "리얼미터가 아시아경제 의뢰로 실시한 조사다.").findings;
  assert.deepEqual(f.map(x => [x.status, !!x.outsidePdf]), [["추가 확인 필요", true], ["충족·일치", false], ["추가 확인 필요", false]], f.map(x => x.detail).join("\n"));
  // 이번 조사 그림인지 불분명하면 연보라로 단정하지 않는다
  const g = applyImageReadings([{ index: 0, caption: "한국갤럽 정당 지지도 추이" }], [{ index: 0, state: "ok", poll: "own", source_text: "한국갤럽", values: [
    { raw: "35.6", label: "11월 3주 더불어민주당", table_id: 0, row: "11월 3주", column: "더불어민주당" }] }], pdfs, "리얼미터 조사다.").findings;
  assert.equal(!!g[0]?.outsidePdf, false);
}

// ②·③ 월별 줄이 있는 표: 지난 시점이어도 PDF에 있으니 대조한다(값이 같으면 초록, 다르면 회색, 연보라 아님)
{
  const t = "절대 찍고 싶지 않은 정당";
  const pdfs = { ...monthly, statistics: { table_values: [cell("2026년 8월(8/29~31)", "더불어민주당", 44.6, t), cell("2026년 10월(11/07~08)", "더불어민주당", 50.6, t),
    cell("2026년 11월(11/28~30)", "더불어민주당", 50.4, t), cell("2026년 8월(8/29~31)", "조국혁신당", 7.0, t), cell("남성", "더불어민주당", 48.0, t)] } };
  const f = applyImageReadings([{ index: 0, caption: "리얼미터 절대 찍고 싶지 않은 정당" }], [{ index: 0, state: "ok", poll: "own", source_text: "리얼미터", values: [
    { raw: "44.6", label: "더불어민주당 8월", table_id: 0, row: "더불어민주당", column: "8월" },
    { raw: "50.6", label: "더불어민주당 10월 (11/7~8)", table_id: 0, row: "더불어민주당", column: "10월 (11/7~8)" },
    { raw: "50.4", label: "더불어민주당 11월", table_id: 0, row: "더불어민주당", column: "11월" },
    { raw: "7.9", label: "조국혁신당 8월", table_id: 0, row: "조국혁신당", column: "8월" }] }], pdfs, "리얼미터 조사다.").findings;
  assert.deepEqual(f.map(x => [x.status, !!x.outsidePdf]), [["충족·일치", false], ["충족·일치", false], ["충족·일치", false], ["추가 확인 필요", false]], f.map(x => x.detail).join("\n"));
}

// ④ 같은 이름 줄이 여러 번 나오는 교차표(이데일리 11쪽: 연령 18/20대 → 남성 18/20대): 맨 앞 묶음으로 대조, '남성'이 붙으면 회색
{
  const t = "2028총선 프레임 공감도";
  const pdfs = { ...monthly, statistics: { table_values: [cell("남성", "지원론", 30.5, t), cell("18/20대", "지원론", 15.2, t), cell("18/20대", "지원론", 14.6, t), cell("18/20대", "지원론", 16.6, t)] } };
  const run = values => applyImageReadings([{ index: 0, caption: "리얼미터 2028총선 프레임 공감도" }], [{ index: 0, state: "ok", poll: "own", source_text: "리얼미터", values }], pdfs, "리얼미터 조사다.").findings;
  assert.equal(run([{ raw: "15.2", label: "18/20대 지원론", table_id: 0, row: "18/20대", column: "지원론" }])[0].status, "충족·일치");
  assert.equal(run([{ raw: "14.6", label: "18/20대 지원론", table_id: 0, row: "18/20대", column: "지원론" }])[0].status, "추가 확인 필요");
  assert.equal(run([{ raw: "15.2", label: "남성 18/20대 지원론", table_id: 0, row: "18/20대", column: "지원론" }])[0].status, "추가 확인 필요");
}

console.log("image past 12-06 tests passed");
