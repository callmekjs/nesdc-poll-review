// 2026-12-18 담당자 의견 2건(17414 갤럽).
import assert from "node:assert/strict";
import { articlePeriod } from "../webservice/lib/numbers.mjs";
import { groupCountRows, checkGroupCounts } from "../webservice/lib/groupcounts.mjs";

// ① "2024년 12월 10~12일 탄핵 찬성 75%"(연합인포맥스): 달 뒤 날짜 범위가 붙어도 지난 시점으로 읽는다(빨강 → 연보라).
const own = { dates: [{ year: 2026, month: 12, day: 15 }, { year: 2026, month: 12, day: 16 }, { year: 2026, month: 12, day: 17 }] };
const past = articlePeriod("국회 가결 직전인 2024년 12월 10~12일 탄핵 찬성 ", own);
assert.ok(past && past.current === false && past.label === "2024년 12월 10~12일", JSON.stringify(past));
assert.equal(articlePeriod("지난 12월 15~17일 찬성 ", own)?.current, true); // 이번 조사 기간이면 지난 시점이 아니다
assert.equal(articlePeriod("12월 1~3일 조사에서 ", own)?.current, false);  // 같은 달이라도 날짜가 다르면 지난 시점
assert.equal(articlePeriod("12월 들어 '잘못'(", own)?.current, true);       // 날짜 없는 달은 예전대로

// ② "부정 평가(616명) 이유로는"(통일뉴스): 이유 표 제목 "(부정 평가자 616명)"과 같으면 초록.
//    다른 표에서 같은 이름 줄이 다른 값(495)으로 읽혀도 이유 문장이면 제목 값을 쓴다.
const word = (text, x) => ({ text, rect: [x, 100, x + 20, 110] });
const statistics = { pages: [
  { number: 11, text: "대통령 직무 수행 부정 평가 이유 12월 15~17일 (부정 평가자 616명) 인사 25%", words: [word("(부정", 10), word("평가자", 40), word("616명)", 70)] },
], table_values: [
  { unit: "명", row_label: "부정 평가자", column_label: "가중적용사례수", value: 616, page: 13, table_id: "13:0", rect: [1, 1, 2, 2], raw: "616" },
  { unit: "명", row_label: "부정 평가자", column_label: "가중적용사례수", value: 495, page: 20, table_id: "20:0", rect: [1, 1, 2, 2], raw: "495" },
] };
assert.ok(groupCountRows(statistics).some(r => r.heading && r.weighted === 616 && r.page === 11));
const text = "부정 평가(616명) 이유로는 '인사'(25%) 등이 꼽혔다.";
const finding = () => ({ id: "number-1", status: "추가 확인 필요", comparisonReason: "unresolved_cell", detail: "", article: { start: text.indexOf("616"), end: text.indexOf("616") + 4, quote: "616명" } });
let f = finding();
checkGroupCounts([f], text, statistics, [{ start: 0, end: text.length }]);
assert.equal(f.status, "충족·일치");
assert.equal(f.pdf.page, 11);
// 이유가 아닌 문장은 예전대로(값이 둘이면 회색).
const text2 = "부정 평가(616명)에서는 반대가 많았다.";
f = { ...finding(), article: { start: text2.indexOf("616"), end: text2.indexOf("616") + 4, quote: "616명" } };
checkGroupCounts([f], text2, statistics, [{ start: 0, end: text2.length }]);
assert.equal(f.status, "추가 확인 필요");
console.log("feedback_1218 ok");
