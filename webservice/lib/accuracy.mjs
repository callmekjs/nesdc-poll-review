// 사례별 정확도 계산 (2026-11-21, 사용자 요구: 새 PDF·URL에서도 최소 90%).
//
// 정답 기준은 담당자의 판단이다. 담당자가 한 사례의 판정을 모두 훑어보고, 틀린 것만
// "담당자 수정"으로 고친 뒤 "검토 완료"를 누르면, 고치지 않은 판정은 맞은 것으로 본다.
// 검토 완료하지 않은 사례는 전체 정확도에 넣지 않는다(확인 안 된 판정을 정답으로 세지 않기 위해).
//
// 오답 = 마지막 담당자 수정의 판정이 도구 판정과 다르거나, 판정은 같아도 오류 유형을 적은 경우
//        (예: 초록이지만 엉뚱한 칸과 비교한 "위치 오류").
// 오답 종류: 거짓 빨강(도구 빨강 → 실제 아님), 틀린 초록(도구 초록 → 실제 틀림·누락),
//           놓침(도구 회색 → 담당자가 확정), 거짓 누락(도구 누락 의심 → 실제로는 기재됨), 기타,
//           표시 못함(도구가 아예 네모를 만들지 못한 수치·항목 — 담당자가 "검토 완료" 때 개수를 적는다).
// 표시 못함은 판정이 없으니 분모(판정 수)에도 더한다: 정확도 = 정답 ÷ (도구 판정 수 + 표시 못함).

export const TARGET = 0.9;
const RED = new Set(["수치 불일치", "내용 불일치"]);

export function classify(original, corrected) {
  if (RED.has(original) && !RED.has(corrected)) return "falseRed";
  if (original === "충족·일치" && corrected !== "충족·일치") return "wrongGreen";
  if (original === "추가 확인 필요" && corrected !== "추가 확인 필요") return "missed";
  if (original === "누락 의심" && corrected !== "누락 의심") return "falseMissing";
  return "other";
}

// reviews: [{ id, created_at, registration_number, article_url, completed_at, result }]
// feedback: [{ review_id, finding_id, created_at, corrected_status, error_type, note }]
export function computeAccuracy(reviews, feedback) {
  const cases = reviews.map(review => {
    // 그림 수치는 표 하나에 수백 개가 될 수 있어 넣으면 정확도가 부풀려진다. 본문 판정만 센다(2026-11-23).
    // 결과통계표가 없어 대조하지 못한 수치도 '맞은 판정'으로 세지 않는다.
    // 한 기사에 함께 나온 다른 조사의 수치도 이 사례의 판정이 아니다.
    const findings = (review.result.findings || []).filter(finding => !finding.image && !["statistics_unavailable", "other_survey"].includes(finding.comparisonReason));
    const latest = new Map();
    for (const row of feedback.filter(f => f.review_id === review.id).sort((a, b) => a.created_at.localeCompare(b.created_at))) latest.set(row.finding_id, row);
    const errors = [];
    for (const finding of findings) {
      const row = latest.get(finding.id);
      if (!row) continue;
      const changed = row.corrected_status !== finding.status;
      if (!changed && !String(row.error_type || "").trim()) continue; // 담당자가 "맞다"고 확인만 한 경우
      errors.push({ finding_id: finding.id, item: finding.item, quote: finding.article?.quote || null,
        tool: finding.status, staff: row.corrected_status, kind: changed ? classify(finding.status, row.corrected_status) : "other",
        error_type: row.error_type || "", note: row.note || "" });
    }
    const unmarked = Math.max(0, Number(review.missed_count) || 0);
    const total = findings.length + unmarked;
    const wrong = errors.length + unmarked;
    const count = kind => errors.filter(e => e.kind === kind).length;
    return {
      id: review.id, created_at: review.created_at, registration_number: review.registration_number,
      title: review.result.article?.title || review.article_url || "업로드 기사", completed: Boolean(review.completed_at), completed_at: review.completed_at || null,
      total, wrong, correct: total - wrong, accuracy: total ? (total - wrong) / total : null, unmarked,
      falseRed: count("falseRed"), wrongGreen: count("wrongGreen"), missed: count("missed"), falseMissing: count("falseMissing"), errors,
    };
  });
  const done = cases.filter(c => c.completed && c.total);
  const total = done.reduce((s, c) => s + c.total, 0), wrong = done.reduce((s, c) => s + c.wrong, 0);
  return {
    target: TARGET,
    overall: { cases: done.length, total, wrong, accuracy: total ? (total - wrong) / total : null,
      falseRed: done.reduce((s, c) => s + c.falseRed, 0), wrongGreen: done.reduce((s, c) => s + c.wrongGreen, 0),
      belowTarget: done.filter(c => c.accuracy < TARGET).length },
    cases,
  };
}
