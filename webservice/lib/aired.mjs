// 빨강 다시 읽기(2026-12-16 담당자: "회색뿐 아니라 빨강도 AI가 다시 읽어 제대로 읽었는지 확인"):
// 규칙이 낸 빨강을 AI가 한 번 더 읽는다. AI는 빨강을 회색으로 낮출 수만 있고, 초록·빨강을 새로 만들지 않는다(거짓 빨강 0 원칙).
//  ① 숫자 빨강(수치 불일치, 결과통계표 칸과 비교한 것): AI에게 값 없이 표·줄·열 이름만 주고 기사 숫자의 칸을 고르게 한다.
//     - AI도 같은 칸 → 빨강 유지 + "AI도 같은 칸"
//     - AI가 고른 다른 칸의 값이 기사 숫자와 같음 → 프로그램이 칸을 잘못 짝지었을 수 있어 회색(직접 확인)
//     - 그 밖(다른 칸인데 값도 다름·칸을 못 정함) → 빨강 유지 + AI가 본 내용을 덧붙임
//  ② 누락 의심(공표 항목이 기사에 없다고 본 것): AI가 기사에서 그 항목이 적힌 구절을 원문 그대로 찾으면
//     프로그램이 그 구절이 기사에 정말 있는지 확인한 뒤 회색(직접 확인)으로 낮추고 구절 위치를 보여 준다.
import { squeeze } from "./numbers.mjs";
import { matchesDisplayedValue } from "../../engine/rules.mjs";

export const RED_RECHECK_LIMIT = 24;
const PERCENT = /^\d+(?:\.\d+)?%$/;
const COUNT = /^(?:\d{1,3}(?:,\d{3})+|\d+)명$/;
const clean = value => String(value ?? "").replace(/\s+/g, " ").trim();
const sameTable = (a, b) => String(a ?? "").replace(/^table\//, "") === String(b ?? "").replace(/^table\//, "");
const quoteValue = quote => parseFloat(String(quote).replace(/,/g, ""));

export const redOff = () => process.env.NESDC_AI_RED_RECHECK === "0";

export function redNumberTargets(findings) {
  return findings.filter(f => f.id.startsWith("number-") && f.status === "수치 불일치" && f.article && f.pdf?.role === "statistics"
    && (PERCENT.test(f.article.quote || "") || COUNT.test(f.article.quote || ""))).slice(0, RED_RECHECK_LIMIT);
}

export function redMissingTargets(findings) {
  return findings.filter(f => f.id.startsWith("check-") && f.status === "누락 의심");
}

export function applyRedNumberPicks(findings, picks, tables) {
  const stats = { asked: 0, agree: 0, lowered: 0, differ: 0, unsure: 0 };
  for (const finding of redNumberTargets(findings)) {
    stats.asked++;
    const pick = (picks || []).find(p => p.id === finding.id);
    const table = pick && Number.isInteger(pick.table_id) && pick.table_id >= 0 ? tables[pick.table_id] : null;
    if (!table) {
      finding.aiRedCheck = "unsure"; stats.unsure++;
      finding.detail += " [AI 다시 읽기] AI는 이 숫자를 결과표 한 칸으로 정하지 못했습니다(지난 조사 값·증감·다른 조사 값일 수 있음). 직접 확인하세요.";
      continue;
    }
    const row = clean(pick.row), column = clean(pick.column);
    const same = sameTable(finding.pdf.tableId, table.key) && squeeze(row) === squeeze(finding.pdf.row || "") && squeeze(column) === squeeze(finding.pdf.column || "");
    if (same) {
      finding.aiRedCheck = "agree"; stats.agree++;
      finding.detail += " [AI 다시 읽기] AI도 같은 칸을 골랐습니다.";
      continue;
    }
    const unit = COUNT.test(finding.article.quote) ? "명" : "%";
    const cells = table.cells.filter(c => c.row === row && c.column === column && c.unit === unit);
    const values = [...new Set(cells.map(c => c.value))];
    const where = `${table.title} / ${row} / ${column}${cells[0] ? `, ${cells[0].page}쪽` : ""}`;
    const value = quoteValue(finding.article.quote);
    if (values.length === 1 && matchesDisplayedValue(values[0], value, null)) {
      Object.assign(finding, { status: "추가 확인 필요", aiRedCheck: "lowered", comparisonReason: "ai_red_doubt" });
      finding.detail += ` [AI 다시 읽기] AI는 다른 칸(${where})을 골랐고 그 칸 값이 기사 숫자(${finding.article.quote})와 같습니다. 프로그램이 칸을 잘못 짝지었을 수 있어 빨강 대신 직접 확인으로 바꿨습니다.`;
      stats.lowered++;
      continue;
    }
    finding.aiRedCheck = "differ"; stats.differ++;
    finding.detail += ` [AI 다시 읽기] AI는 다른 칸(${where}${values.length === 1 ? `, 값 ${values[0]}` : ""})을 골랐지만 그 값도 기사 숫자와 달라 빨강을 그대로 둡니다. 직접 확인하세요.`;
  }
  return stats;
}

// answers: [{id, quote}] — quote는 기사 원문에서 찾은 구절(없으면 빈칸). grounded(text, quote) → 기사 속 실제 구절 또는 null.
export function applyRedMissingAnswers(findings, answers, articleText, grounded) {
  const stats = { asked: 0, lowered: 0, kept: 0 };
  for (const finding of redMissingTargets(findings)) {
    stats.asked++;
    const answer = (answers || []).find(a => a.id === finding.id);
    const quote = answer?.quote && grounded(articleText, answer.quote);
    if (!quote || quote.replace(/\s+/g, "").length < 4) {
      finding.aiRedCheck = "agree"; stats.kept++;
      finding.detail += " [AI 다시 읽기] AI도 기사에서 이 항목을 찾지 못했습니다.";
      continue;
    }
    const start = articleText.indexOf(quote);
    Object.assign(finding, { status: "추가 확인 필요", aiRedCheck: "lowered",
      ...(start >= 0 && !finding.article ? { article: { quote, start, end: start + quote.length } } : {}) });
    finding.detail += ` [AI 다시 읽기] AI가 기사에서 이 항목으로 보이는 구절을 찾았습니다: "${quote.slice(0, 120)}". 누락 의심 대신 직접 확인으로 바꿨습니다.`;
    stats.lowered++;
  }
  return stats;
}
