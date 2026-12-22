// 회색 원인 이름표(2026-12-17 담당자 요청 "회색 원인 이름표부터 해봐").
// 검토가 끝난 뒤, 회색(추가 확인 필요, 'PDF에 없음' 연보라 제외)으로 남은 기사 숫자마다 "어느 단계에서 왜 막혔는지"를
// grayCause로 붙인다. 판정(색)·설명 문장은 하나도 바꾸지 않는다. 같은 원인이 몇 번 나오는지 세어
// 가장 많이 막는 규칙부터 고치기 위한 기록이다(scripts/gray-causes.mjs가 센다).
//
// 큰 묶음(group) — 화면과 집계표에 쓰는 순서:
//   ai_dropped   AI가 기사와 같은 값의 칸을 골랐는데 프로그램 확인 규칙이 버림
//   no_value     결과표(_3)에서 기사와 같은 값을 하나도 못 찾음(표 읽기 빠짐이거나 기사 숫자가 실제로 다름)
//   ai_wrong     결과표에 같은 값 칸이 있는데 AI가 값이 다른 칸을 고름
//   ai_none      AI가 칸을 고르지 못함(없는 칸 이름·답 없음)
//   not_compared 프로그램이 처음부터 표 한 칸과 비교하지 않기로 한 숫자(어림값·격차·다른 시점 등) — AI에게도 묻지 않음
//   not_asked    표와 비교할 숫자지만 AI에게 묻지 않음(%p 같은 단위, 어느 조사 숫자인지 못 정함)
//   no_statistics 결과통계표(_3)가 없는 검토
//   rule_only    규칙이 칸을 못 정했고 AI를 쓰지 않은 검토(규칙만 검토)
import { matchesDisplayedValue } from "../../engine/rules.mjs";
import { cellNamedIn, segments, squeeze } from "./numbers.mjs";

export const GROUP_LABELS = {
  ai_dropped: "AI가 맞는 값을 골랐는데 프로그램이 버림",
  no_value: "결과표에서 같은 값을 못 찾음",
  ai_wrong: "AI가 값이 다른 칸을 고름",
  ai_none: "AI가 칸을 고르지 못함",
  not_compared: "프로그램이 비교하지 않기로 한 숫자",
  not_asked: "AI에게 묻지 않은 숫자",
  no_statistics: "결과통계표(_3)가 없음",
  rule_only: "규칙이 칸을 못 정함(AI 안 씀)",
};

// AI 단계 결과(lib/aicells.mjs aiTrail.result)
const AI_RESULT_LABELS = {
  near_number_same_cell: "가까운 다른 숫자도 같은 칸을 가리켜 버림",
  twin_fits_text: "기사 글에 더 맞는 같은 값 칸이 다른 표에 있어 버림",
  party_not_in_sentence: "AI가 고른 정당 이름이 문장에 없어 버림",
  approval_contradiction: "문장 표현이 긍정 평가 칸과 맞지 않아 버림",
  reason_side: "긍정·부정 이유 방향이 달라 버림",
  different_value: "AI가 고른 칸의 값이 기사와 다름",
  several_cells: "AI가 고른 줄·칸 이름의 칸이 표에 여러 개(값이 다름)",
  no_such_cell: "AI가 고른 줄·칸 이름이 표에 없음",
  no_table: "AI가 없는 표를 고름",
  ai_unsure: "AI가 어느 표인지 모르겠다고 답함",
  ai_past_no_cue: "AI는 지난 시점 값이라 했지만 문장에 시점 단서가 없어 회색 유지",
  ai_other_no_cue: "AI는 다른 조사 값이라 했지만 가까운 기관 이름이 없어 회색 유지",
  ai_change: "AI가 지난 조사 대비 증감이라고 답함",
  no_answer: "AI가 답하지 않음",
  no_answer_or_no_cell: "AI가 답하지 않았거나 없는 칸 이름을 고름(예전 기록이라 구분 못 함)",
};
const DROPPED = new Set(["near_number_same_cell", "twin_fits_text", "party_not_in_sentence", "approval_contradiction", "reason_side"]);

// 규칙 단계 이유(numbers.mjs comparisonReason)
const RULE_LABELS = {
  unresolved_cell: "기사 문장에서 결과표 줄·칸을 못 찾음",
  ambiguous_question: "같은 항목이 여러 표에 있어 표를 못 정함",
  ambiguous_cell: "한 표에 같은 이름 칸이 여러 개(값이 다름)",
  ambiguous_group_list: "'각각' 앞 집단 수와 숫자 수가 다름",
  unresolved_response: "문항은 찾았지만 어느 응답 칸인지 못 정함",
  cell_location_unverified: "표 구조를 확인 못 한 칸",
  cell_connection_uncertain: "값이 다른 칸과 연결됐지만 연결을 확신 못 함",
  pdf_rounding: "PDF 반올림 차이일 수 있음",
  approximate_expression: "어림값·범위 표현",
  gap_as_percent: "격차를 %로 적은 숫자",
  other_period: "다른 시점 값",
  other_survey: "다른 조사 값",
  reason_list: "평가 이유 목록 숫자",
  cross_group_unavailable: "결과표에 없는 교차 집단",
  sum_unverified: "여러 응답을 더한 값",
  subgroup_margin: "집단 표본오차",
  registration_value_unavailable: "등록현황에서 값을 못 찾음",
  table_person_mismatch: "집단 사람 수가 표와 다름",
  series_uncertain: "여러 시점 추이 숫자",
  poll_scope_uncertain: "어느 조사의 숫자인지 못 정함",
  table_data_unavailable: "결과표 칸을 하나도 못 읽음",
  statistics_unavailable: "결과통계표(_3) 없음",
  trend_figure: "추이 그림 숫자",
};
// AI에게 맡기는 규칙 이유(lib/aicells.mjs ELIGIBLE_REASONS와 같게 유지). 나머지는 '비교하지 않기로 한 숫자'.
const AI_REASONS = new Set(["unresolved_cell", "ambiguous_cell", "ambiguous_group_list", "ambiguous_question",
  "unresolved_response", "cell_location_unverified", "cell_connection_uncertain"]);

// '연결을 확신 못 함'의 구체 이유: numbers.mjs가 설명 문장에 쓰는 첫 번째 의심(why)을 읽는다.
const GUARDS = [
  ["fractional", /정수로만 적혀/, "결과표는 정수인데 기사 숫자에 소수점"],
  ["reason_table", /평가 이유 목록은/, "긍정·부정 이유 목록 구분 불가"],
  ["partyless", /무당층은 결과표에 따라/, "무당층 정의가 표마다 다름"],
  ["meaning", /같은 뜻의 칸으로 보고/, "단어장(같은 뜻) 연결이라 값이 같을 때만"],
  ["rounding", /반올림 차이/, "PDF 반올림 차이"],
  ["alt_table", /다른 표\(.*\)의 같은 이름 칸 값과 같아/, "다른 표의 같은 이름 칸 값과 같음"],
  ["other_label", /숫자 바로 뒤에 다른 응답 이름/, "숫자 바로 뒤에 다른 응답 이름"],
  ["mentioned_row", /문장에 나온 다른 집단/, "문장에 나온 다른 집단 값과 같음"],
  ["weak_column", /응답 이름\(열\)과 숫자 사이가 떨어져/, "응답 이름과 숫자 사이가 떨어짐"],
  ["other_title", /문장에 다른 문항/, "문장에 다른 문항 이름"],
  ["cross_table", /다른 표\(.*\)에서 문장에 나온 항목의 값과 같아/, "다른 표에서 문장 속 항목 값과 같음"],
  ["duplicate_row", /행이 여러 번/, "같은 이름 줄이 표에 여러 번"],
  ["same_table", /같은 표의 다른 칸/, "같은 표의 다른 칸 값과 같음"],
  ["other_poll", /다른 조사·선거 결과를 인용/, "다른 조사·선거 인용 가능성"],
  ["row_unsure", /어느 집단\(행\)의 수치인지 확실하지/, "어느 집단(줄)인지 불확실"],
  ["same_column", /같은 열의 다른 행/, "같은 칸의 다른 줄 값과 같음"],
  ["group_before", /그 집단의 칸 값과 달라/, "숫자 앞 집단 칸 값과 다름"],
  ["self_cell", /항상 100%/, "같은 집단끼리 만나는 칸(100%)"],
  ["swap_named", /같은 행의 다른 응답 이름/, "같은 줄 다른 응답 이름이 문장에 있음"],
  ["subgroup", /하위집단 표현이 있어/, "문장에 하위집단 표현"],
];
const guardOf = detail => {
  for (const [code, re, label] of GUARDS) if (re.test(detail || "")) return { code, label };
  return null;
};

// 예전 검토(aiTrail이 없던 때)는 설명 문장 끝에 붙은 AI 문장으로 마지막 AI 결과를 짐작한다.
const TRAIL_PHRASES = [
  ["near_number_same_cell", /가까운 다른 숫자도 가리키고 있어/g],
  ["different_value", /의 값은 \S+로 기사와 달라/g],
  ["twin_fits_text", /기사 글의 집단·응답 이름과 맞는 같은 값 칸/g],
  ["party_not_in_sentence", /AI가 고른 정당 칸\([^)]*\)이 기사 문장에 나오지 않아/g],
  ["approval_contradiction", /기사 문장의 대상이나 표현이 긍정 평가 칸과 달라/g],
  ["reason_side", /평가 이유인데, 기사 문맥은/g],
];
function trailFromDetail(finding) {
  let last = null;
  for (const [result, re] of TRAIL_PHRASES) for (const m of (finding.detail || "").matchAll(re)) if (!last || m.index > last.at) last = { at: m.index, result };
  if (!last) return null;
  const value = finding.aiCell?.quote;
  const same = last.result === "twin_fits_text" || (value != null && matchesDisplayedValue(parseFloat(String(value).replace(/,/g, "")), quoteNumber(finding.article.quote), null));
  return { stage: "check", result: last.result, same, guessed: true };
}

const quoteNumber = quote => parseFloat(String(quote || "").replace(/,/g, ""));
const unitOf = quote => /명$/.test(quote || "") ? "명" : /%$/.test(quote || "") ? "%" : null;

export function labelGrayCauses(findings, { statistics = null, articleText = "", aiUsed = false } = {}) {
  const cells = (statistics?.table_values || []);
  const sentences = articleText ? segments(articleText) : [];
  for (const f of findings || []) {
    delete f.grayCause;
    if (!f.id?.startsWith("number-") || !f.article || f.status !== "추가 확인 필요" || f.outsidePdf) continue;
    const reason = f.comparisonReason || "unresolved_cell";
    const unit = unitOf(f.article.quote), value = quoteNumber(f.article.quote);
    const same = unit && Number.isFinite(value) ? cells.filter(c => c.unit === unit && matchesDisplayedValue(Number(c.value), value, null)) : [];
    // 같은 값 칸 가운데 이 문장(과 앞 문장)에 줄·칸 이름이 나온 칸이 있는지: 규칙으로 고칠 수 있는 회색인지 가늠한다.
    let named = "none";
    if (same.length && sentences.length) {
      const at = sentences.findIndex(s => f.article.start >= s.start && f.article.start < s.end);
      const win = at >= 0 ? squeeze(articleText.slice(sentences[Math.max(0, at - 1)].start, sentences[at].end)) : "";
      for (const c of same) {
        const r = cellNamedIn(win, c.table_title, c.column_label || c.column, c.row_label || c.row);
        if (r.columnNamed && r.rowNamed) { named = r.total ? "column_total" : "both"; if (!r.total) break; }
        else if (r.columnNamed && named === "none") named = "column";
      }
    }
    const trail = f.aiTrail?.length ? f.aiTrail.at(-1) : trailFromDetail(f);
    const guard = reason === "cell_connection_uncertain" ? guardOf(f.detail) : null;
    const rule = { code: reason, label: RULE_LABELS[reason] || reason, ...(guard ? { guard: guard.code, guardLabel: guard.label } : {}) };
    let group, code, label;
    const scopeOk = !f.scope || f.scope === "own";
    if (trail && DROPPED.has(trail.result) && trail.same) { group = "ai_dropped"; code = trail.result; label = AI_RESULT_LABELS[code]; }
    else if (reason === "statistics_unavailable") { group = "no_statistics"; code = reason; label = rule.label; }
    else if (!AI_REASONS.has(reason)) { group = "not_compared"; code = reason; label = rule.label; }
    else if (unit !== "%" && unit !== "명") { group = "not_asked"; code = "not_percent"; label = "%·명이 아닌 숫자(%p·%포인트 등)"; }
    else if (!scopeOk) { group = "not_asked"; code = "scope_unknown"; label = "여러 조사 기사에서 어느 조사 숫자인지 못 정함"; }
    else if (!same.length) { group = "no_value"; code = cells.length ? "no_same_value" : "no_table_cells"; label = cells.length ? "결과표에 기사와 같은 값이 하나도 없음" : "결과표 칸을 하나도 못 읽음"; }
    else if (trail && (trail.result === "different_value" || trail.result === "near_number_same_cell" || DROPPED.has(trail.result))) { group = "ai_wrong"; code = trail.result; label = AI_RESULT_LABELS[code]; }
    else if (trail) { group = "ai_none"; code = trail.result; label = AI_RESULT_LABELS[trail.result] || trail.result; }
    else if (aiUsed) { group = "ai_none"; code = f.aiTrail ? "no_answer" : "no_answer_or_no_cell"; label = AI_RESULT_LABELS[code]; }
    else { group = "rule_only"; code = reason; label = rule.label; }
    // 같은 문장에서 초록이 된 다른 숫자 수(2026-12-22 "한 문장에 하나는 읽고 하나는 못 읽어"): 화면에 함께 보여 섞인 문장임을 알린다.
    const here = sentences.find(s => f.article.start >= s.start && f.article.start < s.end);
    const mixedWith = here ? findings.filter(g => g !== f && g.status === "충족·일치" && g.id?.startsWith("number-") && g.article
      && g.article.start >= here.start && g.article.start < here.end).length : 0;
    f.grayCause = { group, groupLabel: GROUP_LABELS[group], code, label, rule, sameValueCells: same.length, named, ...(mixedWith ? { mixedWith } : {}),
      ...(trail ? { ai: trail.result, aiStage: trail.stage, ...(trail.guessed ? { guessed: true } : {}) } : {}) };
  }
  return findings;
}
