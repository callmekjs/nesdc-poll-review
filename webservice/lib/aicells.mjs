// 'AI 확인 초록'(2026-11-22): 규칙으로 칸을 확정하지 못한 회색 % 수치에 대해 AI가 결과통계표의
// 표·행·열 이름만 보고 칸을 고르면(값은 보여 주지 않음), 프로그램이 그 칸의 실제 값을 다시 읽어
// 기사 숫자와 같을 때만 초록으로 바꾼다. 값이 다르면 회색을 유지하고 위치만 알려 준다(빨강 금지).

// AI에게 맡길 회색 사유. 어림값·다른 조사·교차 집단·등록현황 값처럼 결과표 한 칸과 맞출 수 없는
// 사유는 제외한다(그런 숫자를 우연히 같은 값의 칸에 붙이면 거짓 초록이 된다).
const ELIGIBLE_REASONS = new Set([
  "unresolved_cell", "ambiguous_cell", "ambiguous_group_list", "ambiguous_question",
  "unresolved_response", "cell_location_unverified", "cell_connection_uncertain",
]);
export const AI_CONFIRM_LIMIT = 60;

import { matchesDisplayedValue } from "../../engine/rules.mjs";
import { columnForms, contradictsApproval, isPartyMention, reasonPolarity, segments, squeeze, titlePolarity } from "./numbers.mjs";

const clean = value => String(value ?? "").replace(/\s+/g, " ").trim();

export function aiConfirmTargets(findings) {
  return findings.filter(f => f.id.startsWith("number-") && f.status === "추가 확인 필요" && f.article
    && /^\d+(?:\.\d+)?%$/.test(f.article.quote || "") && (!f.scope || f.scope === "own")
    && ELIGIBLE_REASONS.has(f.comparisonReason)).slice(0, AI_CONFIRM_LIMIT);
}

// 결과통계표의 % 칸을 표 단위로 묶는다. AI에게는 id·제목·쪽·행 이름·열 이름만 보낸다.
export function buildAiTables(pdfs) {
  const tables = [];
  const byKey = new Map();
  for (const cell of pdfs?.statistics?.table_values || []) {
    // ai_page: AI가 쪽 그림을 읽고 프로그램이 위치를 확인한 칸(lib/aipages.mjs)도 고를 수 있게 한다.
    if (cell.unit !== "%" || !cell.rect || (cell.source && cell.source !== "detected_table" && cell.source !== "ai_page")) continue;
    const row = clean(cell.row_label), column = clean(cell.column_label);
    if (!row || !column) continue;
    const key = cell.table_id || `${cell.page}:${cell.table_index}`;
    let table = byKey.get(key);
    if (!table) {
      table = { id: tables.length, key, title: clean(cell.table_title) || `제목 없는 표(${cell.page}쪽)`, page: cell.page, rows: [], columns: [], cells: [] };
      byKey.set(key, table); tables.push(table);
    }
    if (!table.rows.includes(row)) table.rows.push(row);
    if (!table.columns.includes(column)) table.columns.push(column);
    table.cells.push({ ...cell, row, column });
  }
  return tables;
}

export const tablesForPrompt = tables => tables.map(({ id, title, page, rows, columns }) => ({ id, title, page, rows, columns }));

const cellKey = pdf => pdf && `${pdf.page}/${(pdf.rect || []).join(",")}`;
// AI는 앞 200자·뒤 150자를 보므로, 그 안의 같은 값 숫자를 따라 고를 수 있다(앞 숫자를 잘못 복사한 기사 오류와 같은 모양).
const NEARBY = 300;

// 정당 지지도 표의 정당 칸인데 그 정당 이름(줄임말 포함)이 같은 문장·앞 문장에 없으면 true (2026-11-25 경기일보).
// "▲경기·인천(44%)의 지지율"을 AI가 정당 지지도 표 '인천/경기 / 더불어민주당'(44%)에 맞춰 우연히 값이 같아 거짓 초록이 됐다.
const NOT_PARTY = /무당|없|모름|기타|이외|무응답|합계|전체|사례수|유보/;
function unanchoredParty(table, column, finding, sentences, articleText) {
  if (!articleText || !/정당/.test(table.title) || NOT_PARTY.test(column)) return false;
  const at = sentences.findIndex(s => finding.article.start >= s.start && finding.article.start < s.end);
  if (at < 0) return false;
  const near = squeeze(articleText.slice(sentences[Math.max(0, at - 1)].start, sentences[at].end));
  return !columnForms(squeeze(column)).some(form => {
    for (let at = near.indexOf(form); at >= 0; at = near.indexOf(form, at + 1)) {
      if (isPartyMention(near, form, at)) return true;
    }
    return false;
  });
}

// AI가 고른 칸을 검증해 적용한다. picks: [{id, table_id, row, column}]
// articleText를 주면 정당 칸 이름 확인(unanchoredParty)도 한다.
export function applyAiCellPicks(findings, picks, tables, articleText = "") {
  const stats = { confirmed: 0, mismatched: 0, unusable: 0, duplicate: 0, unanchored: 0 };
  const sentences = articleText ? segments(articleText) : [];
  const eligible = new Set(aiConfirmTargets(findings).map(f => f.id));
  const resolved = [];
  for (const pick of picks || []) {
    const finding = findings.find(f => f.id === pick.id);
    // 대상이 아닌 숫자(어림값·다른 조사 등)는 AI 답이 와도 바꾸지 않는다.
    if (!finding || !eligible.has(finding.id) || resolved.some(r => r.finding === finding)) continue;
    const table = Number.isInteger(pick.table_id) && pick.table_id >= 0 ? tables[pick.table_id] : null;
    if (!table) continue;
    const row = clean(pick.row), column = clean(pick.column);
    const cells = table.cells.filter(cell => cell.row === row && cell.column === column);
    const values = [...new Set(cells.map(cell => cell.value))];
    // 같은 이름의 행·열이 한 표에 여러 번 있고 값이 다르면 어느 칸인지 정할 수 없다.
    if (values.length !== 1) { stats.unusable++; continue; }
    const cell = cells[0];
    if (unanchoredParty(table, column, finding, sentences, articleText)) {
      finding.detail += ` AI가 고른 정당 칸(${table.title} / ${row} / ${column})이 기사 문장에 나오지 않아 직접 확인이 필요합니다.`;
      stats.unanchored++; continue;
    }
    const sentence = sentences.find(s => finding.article.start >= s.start && finding.article.start < s.end);
    if (sentence && /직무|국정/.test(table.title) && /^(?:긍정|잘하고|잘한다|잘함)/.test(squeeze(column))
      && contradictsApproval(articleText.slice(sentence.start, sentence.end))) {
      finding.detail += " 기사 문장의 대상이나 표현이 긍정 평가 칸과 달라 직접 확인이 필요합니다.";
      stats.unanchored++; continue;
    }
    // 긍정/부정 평가 이유 표: 기사 문맥의 방향(긍정 평가자의 이유인지, 부정 평가자의 이유인지)과 다른 표를 고르면 값이
    // 우연히 같아도 받지 않는다(2026-11-27 — 긍정 이유 '전반적으로 잘한다' 7%에 부정 이유 '모름/응답거절' 7%를 고른 경우).
    const side = /이유/.test(table.title) && titlePolarity(table.title);
    const said = side && articleText ? reasonPolarity(articleText, sentences, finding.article.start) : null;
    if (said && said !== side) {
      finding.detail += ` AI가 고른 칸(${table.title} / ${row} / ${column})은 ${side} 평가 이유인데, 기사 문맥은 ${said} 평가 이유라 받아들이지 않았습니다. 직접 확인하세요.`;
      stats.unanchored++; continue;
    }
    const pdf = { role: "statistics", page: cell.page, rect: cell.rect, quote: cell.raw, method: "text",
      table: table.title, tableId: table.key, row, column };
    resolved.push({ finding, cell, pdf, where: `${table.title} / ${row} / ${column}, ${cell.page}쪽`,
      same: matchesDisplayedValue(cell.value, parseFloat(finding.article.quote), null) });
  }
  // "장동혁 7.5% 조국 7.5%"처럼 같은 값이 나란히 있으면, AI가 두 숫자를 한 칸에 붙여도 값 비교로는
  // 걸러지지 않는다. 가까운 다른 숫자(규칙 초록 또는 다른 AI 답)가 이미 같은 칸을 쓰면 초록으로 두지 않는다.
  const users = [
    ...findings.filter(f => f.status === "충족·일치" && f.pdf?.role === "statistics" && f.article).map(f => ({ finding: f, key: cellKey(f.pdf) })),
    ...resolved.filter(r => r.same).map(r => ({ finding: r.finding, key: cellKey(r.pdf) })),
  ];
  for (const { finding, cell, pdf, where, same } of resolved) {
    const clash = same && users.some(u => u.finding !== finding && u.key === cellKey(pdf)
      && Math.abs(u.finding.article.start - finding.article.start) <= NEARBY);
    if (same && !clash) {
      Object.assign(finding, { status: "충족·일치", aiConfirmed: true, pdf, expected: cell.raw, difference: 0,
        comparisonReason: undefined, ruleDetail: finding.detail,
        detail: `AI 확인 일치: 기사 ${finding.article.quote} ↔ 결과통계표 ${where} ${cell.raw}. AI가 문맥으로 칸을 고르고, 프로그램이 그 칸의 값이 같음을 확인했습니다.` });
      stats.confirmed++;
      continue;
    }
    finding.aiCell = pdf;
    if (!finding.pdf) finding.pdf = pdf;
    finding.detail += clash
      ? ` AI가 고른 칸(${where})을 가까운 다른 숫자도 가리키고 있어 직접 확인이 필요합니다.`
      : ` AI가 고른 칸(${where})의 값은 ${cell.raw}로 기사와 달라 직접 확인이 필요합니다.`;
    stats[clash ? "duplicate" : "mismatched"]++;
  }
  return stats;
}
