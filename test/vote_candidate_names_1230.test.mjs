// 총선 가상 투표 표의 '○○당후보' 칸(2026-12-30 담당자 17426·17427 한국경제, "굉장히 위험"):
// 기사 "조국혁신당 9.1%"는 가상 투표 표 '조국혁신당후보 9.1'인데, 이름이 안 맞아 정당지지도 표(7.2)와 비교하고
// 같은 문장 '진보당 1.1%'(두 표 모두 1.1)로 표를 확정해 거짓 빨강이 났다.
import assert from "node:assert/strict";
import { columnForms, sameAnswerName } from "../webservice/lib/numbers.mjs";

// '후보'만 더 붙은 이름은 같은 응답
assert.equal(sameAnswerName("조국혁신당", "조국혁신당후보"), true);
assert.equal(sameAnswerName("국민의힘후보", "국민의힘"), true);
assert.equal(sameAnswerName("더불어민주당", "더불어민주당후보자"), true);
assert.equal(sameAnswerName("민주당", "민주당지지층"), false);
assert.equal(sameAnswerName("개혁신당", "조국혁신당후보"), false);

// 가상 투표 칸 이름은 정당 이름·줄임말로도 부른다
const forms = column => new Set(columnForms(column));
assert.ok(forms("조국혁신당후보").has("조국혁신당"));
assert.ok(forms("국민의힘후보").has("국민의힘"));
assert.ok(forms("국민의힘후보").has("국힘"));
assert.ok(forms("더불어민주당후보").has("민주당"));
assert.ok(forms("진보당후보").has("진보당"));
assert.ok(!forms("그외다른정당또는무소속후보").has("무소속"), "정당 이름이 아닌 칸에는 붙이지 않음");

console.log("vote_candidate_names_1230: 통과");
