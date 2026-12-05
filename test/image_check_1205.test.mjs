// 그림 대조 점검 후속(2026-12-05, scripts/qa-images.mjs 5건).
// ① 그림 AI에 보내는 주변 글의 % 숫자를 가린다(본문 값을 그림 숫자로 베낀 거짓 초록 — 톱스타 17388).
// ② 그림의 이번 조사 시점 이름("11월 4주", "11월(최근)")은 이번 조사 전체 줄이다(뉴스1·시사위크 리얼미터, 톱스타 리서치뷰).
// ③ "그래픽=이주희 기자" + "의뢰기관: 아시아경제"의 '기자'를 다른 조사 의뢰자로 보지 않는다(시사위크).
import assert from "node:assert/strict";
import { hidePercents } from "../webservice/lib/ai.mjs";
import { isCurrentWeek } from "../webservice/lib/numbers.mjs";
import { pollScope } from "../webservice/lib/pollscope.mjs";
import { applyImageReadings } from "../webservice/lib/aiimages.mjs";

// ①
assert.equal(hidePercents("기타 정당 3.1%로 집계됐다. 무당층은 18.3%였다."), "기타 정당 ○%로 집계됐다. 무당층은 ○%였다.");
assert.equal(hidePercents("3.8%p 하락, ±3.1%P, 2.5%포인트, (31.3)"), "○% 하락, ±○%, ○%, (○)");
assert.equal(hidePercents("전국 18세 이상 1,003명, 11월 26~27일"), "전국 18세 이상 1,003명, 11월 26~27일");
assert.equal(hidePercents(undefined), undefined);

// ② 주차·달 이름
const reg = d => ({ registration: { pages: [{ number: 1, text: `조사의뢰자 아시아경제 조사기관명 리얼미터 공동조사기관명 없음 조사지역 전국 조사일시 ${d} 조사일수` }] } });
const weekly = reg("2026-11-26 2026-11-27"), monthly = reg("2026-11-28 2026-11-29 2026-11-30");
for (const [p, label, want] of [[weekly, "11월 4주", true], [weekly, "11월 넷째 주", true], [weekly, "11월 3주", false], [weekly, "11월4주(최근)", true],
  [monthly, "11월", true], [monthly, "11월(말)", true], [monthly, "11월(초)", false], [monthly, "11월(11/28~30)", true], [monthly, "11월(11/7~8)", false],
  [monthly, "2026년 11월", true], [monthly, "2025년 11월", false], [monthly, "10월", false]]) assert.equal(isCurrentWeek(label, p), want, label);

let y = 10;
const cell = (row, column, value, title = "정당 지지도", table_id = "5:0") => ({ value, unit: "%", raw: value.toFixed(1), table_title: title, row_label: row, column_label: column,
  page: 5, rect: [10, y, 20, (y += 12) - 2], table_index: 0, table_id, source: "detected_table" });
const pdfs = { ...weekly, statistics: { table_values: [cell("◈전체◈", "더불어민주당", 31.8), cell("◈전체◈", "국민의힘", 42.6), cell("20대", "국민의힘", 55.9)] } };
const judge = values => applyImageReadings([{ index: 0, caption: "리얼미터 주간 정당 지지도 추이" }],
  [{ index: 0, state: "ok", poll: "own", source_text: "리얼미터", values }], pdfs, "리얼미터가 아시아경제 의뢰로 실시한 조사다.").findings;
// AI가 표를 못 고른(table_id -1) 이번 주 값 → 전체 줄과 같으면 초록, 지난주 값은 그대로 회색, 이번 주라도 값이 다르면 회색
let f = judge([{ raw: "31.8", label: "11월 4주 더불어민주당", table_id: -1, row: "11월 4주", column: "더불어민주당" },
  { raw: "35.6", label: "11월 3주 더불어민주당", table_id: -1, row: "11월 3주", column: "더불어민주당" },
  { raw: "41.6", label: "11월 4주 국민의힘", table_id: -1, row: "11월 4주", column: "국민의힘" }]);
assert.deepEqual(f.map(x => x.status), ["충족·일치", "추가 확인 필요", "추가 확인 필요"], f.map(x => x.detail).join("\n"));
// 표는 골랐지만 줄 이름이 이번 주인 경우도 같다
f = judge([{ raw: "42.6", label: "국민의힘", table_id: 0, row: "11월 4주", column: "국민의힘" }]);
assert.equal(f[0].status, "충족·일치", f[0].detail);

// 지난주 값에 표·조사기관(poll_name)을 붙여도 전체 줄로 보지 않는다(이번 주 값이 '같은 칸 여럿'으로 막히지 않게)
f = judge([{ raw: "35.6", label: "11월 3주 더불어민주당", table_id: 0, row: "11월 3주", column: "더불어민주당", poll_name: "리얼미터" },
  { raw: "31.8", label: "11월 4주 더불어민주당", table_id: 0, row: "11월 4주", column: "더불어민주당", poll_name: "리얼미터" }]);
assert.deepEqual(f.map(x => x.status), ["추가 확인 필요", "충족·일치"], f.map(x => x.detail).join("\n"));
// 칸 이름 띄어쓰기 차이("정부·여당 지원론" ↔ "정부·여당지원론")
{
  const p = { ...weekly, statistics: { table_values: [cell("◈전체◈", "정부·여당지원론", 32.5, "총선 프레임", "11:0"), cell("◈전체◈", "정부·여당심판론", 56.4, "총선 프레임", "11:0")] } };
  const g = applyImageReadings([{ index: 0, caption: "리얼미터 총선 프레임" }], [{ index: 0, state: "ok", poll: "own", source_text: "리얼미터",
    values: [{ raw: "32.5", label: "지원론", table_id: 0, row: "◈ 전체 ◈", column: "정부·여당 지원론" }] }], p, "리얼미터 조사다.").findings;
  assert.equal(g[0].status, "충족·일치", g[0].detail);
}

// ③
const label = "리얼미터가 30일 공개한 정당지지율 /그래픽=이주희 기자 의뢰기관: 아시아경제 · 조사기관: 리얼미터";
assert.deepEqual(pollScope(label, [{ start: 0, end: label.length }], ["리얼미터", "아시아경제"]).others, []);
const other = "한국일보 의뢰로 한국리서치가 실시한 조사";
assert.ok(pollScope(other, [{ start: 0, end: other.length }], ["리얼미터", "아시아경제"]).others.length > 0);

console.log("image check 12-05 tests passed");
