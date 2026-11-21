// 정확도 계산(담당자 수정 기록 기반) 테스트 — 목표 90% 이상 (2026-11-21)
import assert from "node:assert/strict";
import { computeAccuracy, classify } from "../webservice/lib/accuracy.mjs";

const findings = (statuses) => statuses.map((status, i) => ({ id: `f${i}`, item: `항목${i}`, status, article: { quote: `q${i}` } }));
const review = (id, statuses, completed = true) => ({ id, created_at: `2026-11-21T0${id.length}:00:00Z`, registration_number: "17368",
  article_url: null, completed_at: completed ? "2026-11-21T10:00:00Z" : null, result: { article: { title: id }, findings: findings(statuses) } });
const fb = (review_id, finding_id, corrected_status, extra = {}) => ({ review_id, finding_id, corrected_status,
  created_at: extra.created_at || "2026-11-21T09:00:00Z", error_type: extra.error_type || "", note: "" });

assert.equal(classify("수치 불일치", "충족·일치"), "falseRed");
assert.equal(classify("내용 불일치", "추가 확인 필요"), "falseRed");
assert.equal(classify("충족·일치", "수치 불일치"), "wrongGreen");
assert.equal(classify("추가 확인 필요", "충족·일치"), "missed");
assert.equal(classify("누락 의심", "충족·일치"), "falseMissing");

// 사례 A: 판정 20개 중 2개 오답(거짓 빨강 1, 놓친 회색 1) → 90%
const A = review("A", [...Array(17).fill("충족·일치"), "수치 불일치", "추가 확인 필요", "추가 확인 필요"]);
// 사례 B: 10개 중 초록 1개가 실제로는 틀림 + 같은 판정이지만 위치 오류 1개 → 80% (90% 미만)
const B = review("BB", [...Array(9).fill("충족·일치"), "수치 불일치"]);
// 사례 C: 검토 완료 전 → 전체 정확도에서 제외
const C = review("CCC", ["충족·일치", "충족·일치"], false);
const feedback = [
  fb("A", "f17", "충족·일치"),
  fb("A", "f18", "수치 불일치"),
  fb("A", "f0", "충족·일치"), // 판정 그대로 확인만 → 오답 아님
  fb("A", "f19", "충족·일치", { created_at: "2026-11-21T08:00:00Z" }),
  fb("A", "f19", "추가 확인 필요", { created_at: "2026-11-21T09:30:00Z" }), // 마지막 수정이 원래 판정과 같음 → 오답 아님
  fb("BB", "f1", "수치 불일치"),
  fb("BB", "f2", "충족·일치", { error_type: "위치 오류" }),
  fb("CCC", "f0", "수치 불일치"),
];
const result = computeAccuracy([A, B, C], feedback);
const byId = Object.fromEntries(result.cases.map(c => [c.id, c]));
assert.equal(byId.A.wrong, 2);
assert.equal(byId.A.accuracy, 0.9);
assert.equal(byId.A.falseRed, 1);
assert.equal(byId.A.missed, 1);
assert.equal(byId.BB.wrong, 2);
assert.equal(byId.BB.wrongGreen, 1);
assert.equal(byId.BB.errors.find(e => e.finding_id === "f2").kind, "other");
assert.equal(byId.BB.accuracy, 0.8);
assert.equal(byId.CCC.completed, false);
assert.equal(result.overall.cases, 2);           // C 제외
assert.equal(result.overall.total, 30);
assert.equal(result.overall.wrong, 4);
assert.ok(Math.abs(result.overall.accuracy - 26 / 30) < 1e-9);
assert.equal(result.overall.belowTarget, 1);     // B만 90% 미만
assert.equal(result.target, 0.9);

console.log("accuracy tests passed");

// 도구가 아예 표시하지 못한 수치·항목(담당자 입력)은 분모와 오답 모두에 더한다(2026-11-21 외부 검토 지적).
{
  const D = { ...review("DDDD", Array(18).fill("충족·일치")), missed_count: 2 };
  const r = computeAccuracy([D], []).cases[0];
  assert.equal(r.total, 20);
  assert.equal(r.wrong, 2);
  assert.equal(r.unmarked, 2);
  assert.equal(r.accuracy, 0.9);
}
console.log("accuracy unmarked tests passed");
