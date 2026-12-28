// 'AI 확인 초록'(2026-11-22): 규칙으로 칸을 확정하지 못한 회색 % 수치에 대해 AI가 결과통계표의
// 표·행·열 이름만 보고 칸을 고르면(값은 보여 주지 않음), 프로그램이 그 칸의 실제 값을 다시 읽어
// 기사 숫자와 같을 때만 초록으로 바꾼다. 값이 다르면 회색을 유지하고 위치만 알려 준다.
// 예외 D2(2026-12-03): 프로그램이 줄·열·표를 직접 확인한 경우만 빨강(redAnchor).

// AI에게 맡길 회색 사유. 어림값·다른 조사·교차 집단·등록현황 값처럼 결과표 한 칸과 맞출 수 없는
// 사유는 제외한다(그런 숫자를 우연히 같은 값의 칸에 붙이면 거짓 초록이 된다).
const ELIGIBLE_REASONS = new Set([
  "unresolved_cell", "ambiguous_cell", "ambiguous_group_list", "ambiguous_question",
  "unresolved_response", "cell_location_unverified", "cell_connection_uncertain",
]);
// 한도(2026-12-02): 60개에서 끊었더니 디지털타임스 17385에서 기사 끝 숫자 7개(김민석 대표 기대감)를 한 번도 묻지 않았다.
// 회색은 모두 묻는다. 200은 비정상적으로 큰 기사에서 비용이 끝없이 늘지 않게 하는 안전 한계일 뿐이다.
export const AI_CONFIRM_LIMIT = 200;

import { matchesDisplayedValue } from "../../engine/rules.mjs";
import { GENERIC_TABLE_TITLE, cellNamedIn, columnForms, contradictsApproval, isPartyMention, reasonPolarity, segments, squeeze, titlePolarity } from "./numbers.mjs";

import { POLLSTERS } from "./pollsters.mjs";

const clean = value => String(value ?? "").replace(/\s+/g, " ").trim();

// AI가 '지난 시점(past)·다른 조사(other_survey)'라고 답한 숫자를 연보라로 바꾸는 단서(2026-12-22 담당자 결정).
// AI 말만으로는 바꾸지 않는다 — 이번 값을 지난 값으로 잘못 보면 확인할 숫자가 가려지기 때문이다.
//  past: 숫자 바로 앞 25글자 안의 상대 시점 낱말(지난주·직전·한달 전·당시 등. '지난 16일'·'12월 15~17일' 같은 날짜는 이번 조사일일 수 있어 뺀다),
//        또는 숫자 바로 뒤의 '에서'·'→'("40%에서 31%로", "37%:45%→34%")
//  other_survey: 숫자 앞(같은 문장, 없으면 앞 문장까지)에서 가장 가까운 조사기관 이름이 이번 조사 기관이 아님
const PAST_CUE = /지난\s*(?:주|달|해|조사|번|회차|대선|총선|지방선거|선거)|직전|이전\s*조사|전주|전월|전달|작년|(?:\d+|한|두|세|네|다섯|여섯)\s*(?:주|주일|개월|달|해|년)\s*전|당시|취임\s*(?:직후|초)|출범\s*(?:직후|초)/;
const PAST_AFTER = /^\s*에서\s|^[^.。\n%]{0,4}%?[^.。\n]{0,6}?(?:→|->)/;
function lavenderCue(kind, finding, sentences, text, ownNames) {
  const at = sentences.findIndex(s => finding.article.start >= s.start && finding.article.start < s.end);
  if (at < 0) return null;
  if (kind === "past") {
    const before = text.slice(Math.max(sentences[at].start, finding.article.start - 25), finding.article.start);
    const cue = before.match(PAST_CUE);
    if (cue) return cue[0];
    return PAST_AFTER.test(text.slice(finding.article.end, finding.article.end + 12)) ? "뒤 값으로 바뀜" : null;
  }
  const own = (ownNames || []).map(squeeze).filter(name => name.length >= 2);
  if (!own.length) return null;
  const isOwn = name => own.some(o => o.includes(name) || name.includes(o));
  // "31.2%로, 29.3%를 기록한 리얼미터와 비슷하다"(2026-12-22 실제 검토 17418): 숫자 바로 뒤 꾸밈말(를 기록한·로 나온) 다음에
  // 다른 기관 이름이 바로 오면 그 기관의 숫자다. 숫자 앞 기관 이름(이번 기관일 수 있음)보다 먼저 본다.
  const after = squeeze(text.slice(finding.article.end, Math.min(sentences[at].end, finding.article.end + 16)));
  const lead = after.match(/^(?:를|을|로|의|가|이)?(?:기록한|나온|나타난|보인|얻은|집계된|조사된)?/)?.[0] || "";
  if (lead) for (const name of POLLSTERS) if (after.slice(lead.length).startsWith(name) && !isOwn(name)) return name;
  for (const from of [sentences[at].start, at > 0 ? sentences[at - 1].start : null]) {
    if (from === null) continue;
    const win = squeeze(text.slice(from, finding.article.start));
    let best = null;
    for (const name of [...POLLSTERS, ...own]) {
      const i = win.lastIndexOf(name);
      if (i >= 0 && (!best || i + name.length > best.end)) best = { name, end: i + name.length };
    }
    if (best) return isOwn(best.name) ? null : best.name;
  }
  return null;
}

// 사람 수(2026-12-02): "국민의힘 지지층(422명)"처럼 집단의 사례수를 적은 숫자도 표의 사례수 칸과 맞출 수 있다.
const PERCENT = /^\d+(?:\.\d+)?%$/;
const COUNT = /^(?:\d{1,3}(?:,\d{3})+|\d+)명$/;
export const isCountQuote = quote => COUNT.test(quote || "");
export const quoteValue = quote => parseFloat(String(quote).replace(/,/g, ""));

// counts=false면 % 숫자만(AI 쪽 읽기는 % 칸만 다룬다).
export function aiConfirmTargets(findings, { counts = true } = {}) {
  return findings.filter(f => f.id.startsWith("number-") && f.status === "추가 확인 필요" && f.article
    && (PERCENT.test(f.article.quote || "") || (counts && isCountQuote(f.article.quote)))
    && (!f.scope || f.scope === "own")
    && ELIGIBLE_REASONS.has(f.comparisonReason)).slice(0, AI_CONFIRM_LIMIT);
}

// 결과통계표의 % 칸을 표 단위로 묶는다. AI에게는 id·제목·쪽·행 이름·열 이름만 보낸다.
// counts=true면 사례수(명) 칸도 넣는다(AI 칸 고르기 전용. 그림 읽기는 % 칸만).
export function buildAiTables(pdfs, { counts = false } = {}) {
  const tables = [];
  const byKey = new Map();
  for (const cell of pdfs?.statistics?.table_values || []) {
    // ai_page: AI가 쪽 그림을 읽고 프로그램이 위치를 확인한 칸(lib/aipages.mjs)도 고를 수 있게 한다.
    if (!(cell.unit === "%" || (counts && cell.unit === "명")) || !cell.rect || (cell.source && cell.source !== "detected_table" && cell.source !== "ai_page")) continue;
    const row = clean(cell.row_label), column = clean(cell.column_label);
    if (!row || !column) continue;
    const key = cell.table_id || `${cell.page}:${cell.table_index}`;
    let table = byKey.get(key);
    if (!table) {
      table = { id: tables.length, key, title: (cell.table_question && (!clean(cell.table_title) || GENERIC_TABLE_TITLE.test(clean(cell.table_title).replace(/\s/g, ""))) ? `${clean(cell.table_question)}(${cell.page}쪽)` : "") || clean(cell.table_title) || `제목 없는 표(${cell.page}쪽)`, page: cell.page, rows: [], columns: [], cells: [] };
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
// 긍정·부정 합계 칸 이름(NBS 'T2 (①+②)'·'B2 (③+④)', 'Top2'·'Bottom2'). squeeze한 이름에 쓴다.
const POSITIVE_SUM = /^(?:T2|TOP2)(?:\(①\+②\))?$|^\(?①\+②\)?$/i;
const NEGATIVE_SUM = /^(?:B2|BOTTOM2)(?:\(③\+④\))?$|^\(?③\+④\)?$/i;
// 긍정·부정 칸(또는 같은 뜻 줄) 이름의 방향. 아니면 null.
const polarityOf = name => { const n = String(name || "").replace(/\s/g, "").replace(/^[+＋]/, "").replace(/(?:\(합\)|%)+$/, "");
  return /^(?:잘하고있다|잘한다|잘함|긍정(?:평가)?)$/.test(n) || POSITIVE_SUM.test(n) ? "+" : /^(?:잘못하고있다|잘못한다|잘못함|부정(?:평가)?)$/.test(n) || NEGATIVE_SUM.test(n) ? "-" : null; };

// 정당 지지도 표의 정당 칸인데 그 정당 이름(줄임말 포함)이 같은 문장·앞 문장에 없으면 true (2026-11-25 경기일보).
// "▲경기·인천(44%)의 지지율"을 AI가 정당 지지도 표 '인천/경기 / 더불어민주당'(44%)에 맞춰 우연히 값이 같아 거짓 초록이 됐다.
const NOT_PARTY = /무당|없|모름|기타|이외|무응답|합계|전체|사례수|유보/;
// 기사가 정당 이름을 두 글자로 줄여 쓰는 경우(2026-12-02 디지털타임스 "국힘 50.4% 혁신 5.8%", "개혁 6.6%").
// 숫자가 바로 붙고 앞 글자가 한글이 아닐 때만 정당으로 본다("개혁신당" 속 '혁신', "개혁 과제"는 제외).
// 결과표 "그외 다른 정당" ↔ 기사 "기타 정당"도 같은 칸이다.
const SHORT_PARTY = { 조국혁신당: ["혁신"], 개혁신당: ["개혁"], 그외다른정당: ["기타정당", "기타당"], 그외정당: ["기타정당", "기타당"] };
const shortPartyMention = (near, form, at) => /^\(?\d/.test(near.slice(at + form.length)) && !/[가-힣]$/.test(near.slice(Math.max(0, at - 1), at));
function unanchoredParty(table, column, finding, sentences, articleText) {
  if (!articleText || !/정당/.test(table.title) || NOT_PARTY.test(column)) return false;
  const at = sentences.findIndex(s => finding.article.start >= s.start && finding.article.start < s.end);
  if (at < 0) return false;
  const near = squeeze(articleText.slice(sentences[Math.max(0, at - 1)].start, sentences[at].end));
  const base = squeeze(column);
  // 표의 다른 열 이름 속 글자는 이 열이 아니다("개혁신당 5.8%"의 '혁신당'은 '조국혁신당'이 아니다, 2026-12-02).
  const others = table.columns.map(squeeze).filter(other => other !== base);
  const insideOther = (form, at) => others.some(other => {
    for (let i = other.indexOf(form); i >= 0; i = other.indexOf(form, i + 1)) {
      if (at - i >= 0 && near.startsWith(other, at - i)) return true;
    }
    return false;
  });
  const found = (forms, test) => forms.some(form => {
    for (let at = near.indexOf(form); at >= 0; at = near.indexOf(form, at + 1)) {
      if (!insideOther(form, at) && test(near, form, at)) return true;
    }
    return false;
  });
  return !found(columnForms(base), isPartyMention)
    && !found(SHORT_PARTY[base] || [], shortPartyMention);
}

// D2(2026-12-03 담당자 결정, "60대 38.3%는 38.6이어야 해 빨강이 와야 해"): AI가 고른 칸의 값이 다를 때 빨강으로 하는 조건.
// AI 말만 믿지 않고 프로그램이 다음을 모두 확인한다. 하나라도 어긋나면 null(회색 유지).
//  ① 숫자 바로 앞(같은 문장)에 나온 마지막 줄 이름이 고른 줄이다("60대도 8.1%포인트 하락한 38.3%")
//  ② 같은 문장이나 앞 문장(같은 문단)의 다른 숫자가 규칙으로 같은 표·같은 열·다른 줄 칸과 일치(초록)했다("50대 … 43.4%")
//  ③ 그 표 어디에도 기사 값과 같은 칸이 없다(다른 칸 값을 옮겨 적은 것이면 칸을 잘못 고른 것일 수 있다)
//  ④ % 숫자이고(사람 수는 D4: 빨강 금지), 뒤에 "에서/→"가 붙은 지난 값이 아니다
// 규칙 판정은 표 이름을 "table/12:0", AI 표 목록은 "12:0"으로 적는다.
const sameTable = (a, b) => String(a ?? "").replace(/^table\//, "") === String(b ?? "").replace(/^table\//, "");
const RED_REASONS = new Set(["unresolved_cell", "unresolved_response", "ambiguous_question", "cell_location_unverified"]);
function redAnchor(finding, cell, table, findings, sentences, articleText) {
  if (!articleText || !PERCENT.test(finding.article.quote)) return null;
  if (!RED_REASONS.has(finding.comparisonReason) && !(finding.comparisonReason === "cell_connection_uncertain" && finding.doubt === "cross_table")) return null;
  if (/^\s*(?:에서|→|->|⇒|~)/.test(articleText.slice(finding.article.end, finding.article.end + 4))) return null;
  const value = quoteValue(finding.article.quote);
  if (table.cells.some(c => c.unit === "%" && matchesDisplayedValue(c.value, value, null))) return null;
  const at = sentences.findIndex(s => finding.article.start >= s.start && finding.article.start < s.end);
  if (at < 0) return null;
  // ① 숫자 앞 글자에서 가장 늦게 나온 줄 이름(같은 위치면 긴 이름)
  const before = squeeze(articleText.slice(sentences[at].start, finding.article.start));
  let last = null;
  for (const name of table.rows) {
    const form = squeeze(name.replace(/#\d+$/, ""));
    const i = form ? before.lastIndexOf(form) : -1;
    if (i >= 0 && (!last || i + form.length > last.end || (i + form.length === last.end && form.length > last.length)))
      last = { name, end: i + form.length, length: form.length };
  }
  if (!last || last.name !== cell.row) return null;
  // "진보층에서는 17.5%, 10.8%, 7.6%로 집계됐다"(2026-12-13 여론조사꽃 17395 — 앞 문장의 '10월·지난달·이번 조사' 순서):
  // 한 줄 이름 뒤에 숫자가 쉼표로 여럿 이어지면 같은 칸의 시점별 값이거나 다른 칸 값이다. 이 숫자 하나를 그 칸에 단정하지 않는다.
  if (/\d%(?!p|P|포인트)/.test(before.slice(last.end)) || /^\s*,\s*\d+(?:\.\d+)?\s*%(?!\s*(?:p|P|포인트))/.test(articleText.slice(finding.article.end, finding.article.end + 12))) return null;
  // ② 같은 표·같은 열·다른 줄의 규칙 초록 이웃
  const paragraph = sentences[at].paragraph;
  // 이웃은 규칙 초록이거나, AI가 칸을 고르고 프로그램이 값이 같음을 확인한 초록(소수점 있는 값만 — 우연히 같을 일이 적다).
  return findings.findLast(f => f !== finding && f.status === "충족·일치" && f.article && f.pdf?.role === "statistics"
    && (!f.aiConfirmed || /\.\d/.test(f.article.quote))
    && sameTable(f.pdf.tableId, table.key) && squeeze(f.pdf.column) === squeeze(cell.column) && squeeze(f.pdf.row) !== squeeze(cell.row) && f.article.start < finding.article.start
    && (() => { const j = sentences.findIndex(s => f.article.start >= s.start && f.article.start < s.end);
      return (j === at || j === at - 1) && sentences[j].paragraph === paragraph; })()) || null;
}

// AI가 고른 칸을 검증해 적용한다. picks: [{id, table_id, row, column}]
// articleText를 주면 정당 칸 이름 확인(unanchoredParty)도 한다.
export function applyAiCellPicks(findings, picks, tables, articleText = "", { allowRed = true, rescue = null, ownNames = [] } = {}) {
  const stats = { confirmed: 0, mismatched: 0, red: 0, unusable: 0, duplicate: 0, unanchored: 0, lavender: 0 };
  const sentences = articleText ? segments(articleText) : [];
  const eligible = new Set(aiConfirmTargets(findings).map(f => f.id));
  const resolved = [];
  // 회색 원인 이름표(2026-12-17, lib/graycause.mjs): AI 답을 어떻게 처리했는지 숫자마다 남긴다. 판정(색)에는 쓰지 않는다.
  const stage = rescue ? "rescue" : allowRed ? "check" : "recheck";
  const trail = (finding, result, extra = {}) => { (finding.aiTrail ||= []).push({ stage, result, ...extra }); };
  const sameAs = (finding, cell) => Boolean(cell) && matchesDisplayedValue(cell.value, quoteValue(finding.article.quote), null);
  const answered = new Set();
  for (const pick of picks || []) {
    const finding = findings.find(f => f.id === pick.id);
    // 대상이 아닌 숫자(어림값·다른 조사 등)는 AI 답이 와도 바꾸지 않는다.
    if (!finding || !eligible.has(finding.id) || resolved.some(r => r.finding === finding)) continue;
    answered.add(finding.id);
    const table = Number.isInteger(pick.table_id) && pick.table_id >= 0 ? tables[pick.table_id] : null;
    // 표 번호를 비워 두면(null·-1) AI가 '모르겠다'고 답한 것, 없는 번호면 없는 표를 고른 것이다(5단계 원인 나누기, 2026-12-17).
    if (!table) {
      const kind = pick.kind;
      const cue = (kind === "past" || kind === "other_survey") && articleText ? lavenderCue(kind, finding, sentences, articleText, ownNames) : null;
      if (cue) {
        const past = kind === "past";
        Object.assign(finding, { outsidePdf: true, comparisonReason: past ? "other_period" : "other_survey", ...(past ? { changeKind: "prior" } : {}),
          aiLavender: kind, ruleDetail: finding.detail,
          detail: past ? `AI 판단: 이번 조사보다 앞선 시점의 값입니다(기사 글의 '${cue}'). 이번 결과통계표에는 없는 정보라 대조하지 않았습니다.`
            : `AI 판단: 다른 조사(${cue})의 값입니다. 이번 결과통계표에는 없는 정보라 대조하지 않았습니다.` });
        stats.lavender++;
        trail(finding, past ? "ai_past" : "ai_other_survey");
        continue;
      }
      // 표 번호를 비워 두면(null·-1) AI가 칸을 못 고른 것이다. kind가 있으면 그 이유를 남긴다(단서가 없어 연보라로 못 바꾼 경우 포함).
      const none = pick.table_id === null || pick.table_id === undefined || pick.table_id === -1;
      trail(finding, !none ? "no_table" : kind === "past" ? "ai_past_no_cue" : kind === "other_survey" ? "ai_other_no_cue" : kind === "change" ? "ai_change" : "ai_unsure");
      continue;
    }
    const row = clean(pick.row), column = clean(pick.column);
    // 사람 수는 사례수(명) 칸, % 숫자는 % 칸과만 맞춘다.
    const unit = isCountQuote(finding.article.quote) ? "명" : "%";
    const cells = table.cells.filter(cell => cell.row === row && cell.column === column && cell.unit === unit);
    const values = [...new Set(cells.map(cell => cell.value))];
    // 같은 이름의 행·열이 한 표에 여러 번 있고 값이 다르면 어느 칸인지 정할 수 없다.
    if (values.length !== 1) { stats.unusable++; trail(finding, values.length ? "several_cells" : "no_such_cell"); continue; }
    let cell = cells[0];
    // 사람 수: 표에는 한 행에 '조사완료 사례수'와 '가중값 적용 사례수'가 함께 있고, 기사는 둘 중 어느 쪽이든 쓴다
    // (2026-12-02 디지털타임스 "국민의힘(422명)"은 가중값 422, AI는 조사완료 417을 골랐다). AI가 고른 행이 맞으면
    // 그 행의 사례수 칸 중 기사 값과 같은 칸을 쓴다.
    if (unit === "명") {
      const sameRow = table.cells.filter(c => c.row === row && c.unit === "명" && /사례수/.test(squeeze(c.column)));
      const rowValues = new Set(sameRow.map(c => c.value));
      if (sameRow.length && rowValues.size <= 2) cell = sameRow.find(c => matchesDisplayedValue(c.value, quoteValue(finding.article.quote), null)) || cell;
    }
    // 글 먼저 맞추기(2026-12-05 담당자: "정답은 3.9인데 AI는 계속 다른 쪽의 3.9를 읽고 있다"):
    // 같은 값이 결과표 여러 칸에 있으면 값이 같다는 것만으로는 칸을 믿을 수 없다. 기사 글(이 문장과 앞 문장)을 먼저 본다:
    // AI가 고른 칸의 응답 이름이 글에 없고, 다른 표의 같은 값 칸이 글의 집단·응답 이름과 맞으면 초록으로 두지 않는다
    // (다른 칸으로 바꾸지도 않는다). 17369 "권역별 … ▲경기·인천(44%) … 지지율": AI는 13쪽 정당 지지도
    // '더불어민주당' 44%를 골랐지만 글과 더 맞는 칸은 10쪽 직무 평가 '잘하고 있다' 44%.
    if (articleText && matchesDisplayedValue(cell.value, quoteValue(finding.article.quote), null)) {
      const at = sentences.findIndex(x => finding.article.start >= x.start && finding.article.start < x.end);
      const win = at >= 0 ? squeeze(articleText.slice(sentences[Math.max(0, at - 1)].start, sentences[at].end)) : "";
      // 줄 이름은 숫자 바로 앞(15글자 안)에 있을 때만 그 숫자의 집단으로 본다("오세훈 서울시장이 8%"의 '서울'은 아님).
      const near = at >= 0 ? squeeze(articleText.slice(sentences[at].start, finding.article.start)).slice(-15) : "";
      const qv = quoteValue(finding.article.quote);
      const twins = [];
      for (const t of tables) for (const c of t.cells) {
        if (c.unit !== unit || !matchesDisplayedValue(c.value, qv, null)) continue;
        if (!twins.some(x => x.table === t && x.cell.row === c.row && x.cell.column === c.column)) twins.push({ table: t, cell: c });
      }
      if (twins.length > 1) {
        const mine = cellNamedIn(win, table.title, column, row);
        // AI가 고른 응답 칸 이름이 글에 없고, 다른 표의 같은 값 칸은 집단(숫자 바로 앞)과 응답 이름이 모두 글에 있을 때만 막는다.
        const better = mine.columnNamed ? [] : twins.filter(x => {
          if (x.table === table) return false;
          const r = cellNamedIn(near, x.table.title, x.cell.column, x.cell.row);
          return r.rowNamed && !r.total && cellNamedIn(win, x.table.title, x.cell.column, x.cell.row).columnNamed;
        });
        if (better.length) {
          const b = better[0];
          finding.detail += ` AI가 고른 칸(${table.title} / ${row} / ${column}, ${cell.page}쪽)의 응답 이름은 기사 글에 없고, 기사 글의 집단·응답 이름과 맞는 같은 값 칸(${b.table.title} / ${b.cell.row} / ${b.cell.column}, ${b.cell.page}쪽)이 따로 있어 어느 칸인지 확정하지 않았습니다. 직접 확인하세요.`;
          stats.unanchored++; trail(finding, "twin_fits_text", { same: true }); continue;
        }
      }
    }
    if (unanchoredParty(table, column, finding, sentences, articleText)) {
      finding.detail += ` AI가 고른 정당 칸(${table.title} / ${row} / ${column})이 기사 문장에 나오지 않아 직접 확인이 필요합니다.`;
      stats.unanchored++; trail(finding, "party_not_in_sentence", { same: sameAs(finding, cell) }); continue;
    }
    const sentence = sentences.find(s => finding.article.start >= s.start && finding.article.start < s.end);
    if (sentence && /직무|국정/.test(table.title) && /^(?:긍정|잘하고|잘한다|잘함)/.test(squeeze(column))
      && contradictsApproval(articleText.slice(sentence.start, sentence.end))) {
      finding.detail += " 기사 문장의 대상이나 표현이 긍정 평가 칸과 달라 직접 확인이 필요합니다.";
      stats.unanchored++; trail(finding, "approval_contradiction", { same: sameAs(finding, cell) }); continue;
    }
    // 긍정/부정 평가 이유 표: 기사 문맥의 방향(긍정 평가자의 이유인지, 부정 평가자의 이유인지)과 다른 표를 고르면 값이
    // 우연히 같아도 받지 않는다(2026-11-27 — 긍정 이유 '전반적으로 잘한다' 7%에 부정 이유 '모름/응답거절' 7%를 고른 경우).
    const side = /이유/.test(table.title) && titlePolarity(table.title);
    const said = side && articleText ? reasonPolarity(articleText, sentences, finding.article.start) : null;
    if (said && said !== side) {
      finding.detail += ` AI가 고른 칸(${table.title} / ${row} / ${column})은 ${side} 평가 이유인데, 기사 문맥은 ${said} 평가 이유라 받아들이지 않았습니다. 직접 확인하세요.`;
      stats.unanchored++; trail(finding, "reason_side", { same: sameAs(finding, cell) }); continue;
    }
    const pdf = { role: "statistics", page: cell.page, rect: cell.rect, quote: cell.raw, method: "text",
      table: table.title, tableId: table.key, row, column: cell.column };
    resolved.push({ finding, cell, pdf, table, row, where: `${table.title} / ${row} / ${cell.column}, ${cell.page}쪽`,
      same: matchesDisplayedValue(cell.value, quoteValue(finding.article.quote), null) });
  }
  // "장동혁 7.5% 조국 7.5%"처럼 같은 값이 나란히 있으면, AI가 두 숫자를 한 칸에 붙여도 값 비교로는
  // 걸러지지 않는다. 가까운 다른 숫자(규칙 초록 또는 다른 AI 답)가 이미 같은 칸을 쓰면 초록으로 두지 않는다.
  const users = [
    ...findings.filter(f => f.status === "충족·일치" && f.pdf?.role === "statistics" && f.article).map(f => ({ finding: f, key: cellKey(f.pdf) })),
    ...resolved.filter(r => r.same).map(r => ({ finding: r.finding, key: cellKey(r.pdf) })),
  ];
  // 같은 사실을 두 번 적은 경우(2026-12-03 담당자 결정): 서로 다른 문장에서 두 숫자 모두, 자기 문장 안 숫자 앞에 나온
  // 마지막 칸 이름(열)이 그 칸이고, 줄 이름이 나왔다면 마지막 줄 이름도 그 칸이면 같은 칸을 정당하게 두 번 가리킨 것이다.
  // 예: "민주당 지지율은 지난주 대비 3.8%p 하락한 31.8%" … "리얼미터 조사 기준으로 민주당 지지율이 31.8%를"(미디어스),
  //     제목 "국힘 42.6%"와 본문 "국민의힘이 42.6%"(리얼미터 17383). "장동혁 7.5% 조국 7.5%"는 같은 문장이라 계속 겹침.
  const sentenceOf = f => sentences.findIndex(s => f.article.start >= s.start && f.article.start < s.end);
  // skipEnd: 이미 열 이름으로 쓴 낱말 자리(같은 자리에서 끝나는 줄 이름은 무시). 2026-12-03 17385 "국민의힘이 41.8%"는
  // 지지정당별 줄에도 '국민의힘'이 있어 열 이름을 줄 이름으로도 읽어 같은 사실 두 번 언급을 겹침으로 잘못 봤다.
  const lastName = (prefix, names, formsOf, skipEnd = -1) => {
    let best = null;
    for (const name of names) for (const form of formsOf(name)) {
      if (form.length < 2) continue;
      let i = prefix.lastIndexOf(form);
      while (i >= 0 && i + form.length === skipEnd) i = i > 0 ? prefix.lastIndexOf(form, i - 1) : -1;
      if (i >= 0 && (!best || i + form.length > best.end || (i + form.length === best.end && form.length > best.length))) best = { name, end: i + form.length, length: form.length };
    }
    return best ?? null;
  };
  const columnFormsOf = column => [...columnForms(squeeze(column)), ...(SHORT_PARTY[squeeze(column)] || [])];
  const TOTAL_ROW = /^(?:전체|전체합계|합계|계|총계|소계|◈?전체◈?|■?전체■?)$/;
  const namedHere = (f, table, row, column) => {
    const at = sentenceOf(f);
    if (at < 0) return false;
    const prefix = squeeze(articleText.slice(sentences[at].start, f.article.start));
    const col = lastName(prefix, table.columns, columnFormsOf);
    if (col?.name !== column) return false;
    const rowNamed = lastName(prefix, table.rows.filter(r => !TOTAL_ROW.test(squeeze(r))), r => [squeeze(r.replace(/#\d+$/, ""))], col.end)?.name;
    return rowNamed ? rowNamed === row : TOTAL_ROW.test(squeeze(row));
  };
  const namedTwice = (a, b, table, row, column) => Boolean(articleText) && table && sentenceOf(a) !== sentenceOf(b)
    && namedHere(a, table, row, column) && namedHere(b, table, row, column);
  // 같은 사실 되풀이(2026-12-17 회색 원인 집계: '가까운 다른 숫자도 같은 칸'으로 버린 AI 정답 87개 — 그림 설명·제목과 본문에
  // "긍정 29.4%, 부정 68.3%"를 다시 적은 경우가 대부분). namedTwice는 칸 이름을 결과표 글자 그대로 적어야 해서
  // '긍정평가·부정평가·지지율' 같은 같은 뜻 말을 놓쳤다. 다음을 모두 만족하면 같은 사실을 두 번 적은 것으로 본다:
  //   ① 두 숫자가 서로 다른 문장에 있고 값이 같다
  //   ② 두 문장 모두 그 칸의 응답(열) 이름을 같은 뜻 말까지 포함해 적었고, 줄이 '전체'가 아니면 줄 이름도 적었다
  //   ③ 두 숫자 모두, 자기 문장에서 숫자 앞에 마지막으로 나온 응답·줄 이름이 다른 칸의 이름이 아니다
  // "장동혁 7.5% 조국 7.5%"(같은 문장)·연령별 나열 "18~29세 … 70세 이상 24% 27%"와 "경제가 좋아질 것 24%"(③)는 계속 겹침.
  // 숫자 앞은 같은 문장에서 바로 앞 숫자 뒤부터만 본다("더불어민주당이 35.2%, 국민의힘이 43.5%"의 43.5 앞은 '국민의힘이').
  const namesOther = (f, table, row, column) => {
    const at = sentenceOf(f);
    if (at < 0) return true;
    const head = articleText.slice(sentences[at].start, f.article.start);
    const lastNumber = [...head.matchAll(/\d(?:[\d.,]*\d)?\s*(?:%p|%포인트|%|명|퍼센트)/g)].at(-1);
    const prefix = squeeze(lastNumber ? head.slice(lastNumber.index + lastNumber[0].length) : head);
    const col = lastName(prefix, table.columns, columnFormsOf);
    if (col && col.name !== column) return true;
    // NBS 표에는 '긍정 평가'·'부정 평가' 줄(국정 평가별 집단)도 있다. "국정운영 긍정 평가가 36%"의 '긍정 평가'는 고른 칸이
    // 긍정 합계 칸(T2·잘함)이면 그 칸 이름이지 다른 줄 이름이 아니다(2026-12-28 17424). 그 줄만 빼고 본다("30대 긍정 평가도 36%"의 30대는 계속 본다).
    const sameSense = r => polarityOf(column) && polarityOf(r) === polarityOf(column);
    const rowLast = lastName(prefix, table.rows.filter(r => !TOTAL_ROW.test(squeeze(r)) && !sameSense(r)), r => [squeeze(r.replace(/#\d+$/, ""))], col?.end ?? -1);
    return Boolean(rowLast && rowLast.name !== row);
  };
  // 표기 차이: 조원씨앤아이 '▣ 전체 ▣'는 전체 줄, 한길리서치 '+잘함%'·'+잘못함%'는 긍정·부정 칸이다(표 제목이 '통계표'뿐이라도).
  const namesCell = (f, table, row, column) => {
    const at = sentenceOf(f);
    if (at < 0) return false;
    const win = squeeze(articleText.slice(sentences[at].start, sentences[at].end));
    const bareRow = squeeze(row).replace(/[\u25A0-\u25FF※*]/g, "");
    const bareColumn = squeeze(column).replace(/^[+＋]/, "").replace(/(?:\(합\)|%)+$/, "");
    const said = cellNamedIn(win, table.title, bareColumn, TOTAL_ROW.test(bareRow) ? "전체" : row);
    let columnNamed = said.columnNamed;
    // NBS(케이스탯 양식) 'T2 (①+②)'·'B2 (③+④)'는 긍정·부정 합계 칸이다(2026-12-28 17424: "지지율 36%"를 제목·첫 문단·본문에서
    // 되풀이했는데 이 칸 이름을 긍정 칸으로 몰라 '같은 사실 되풀이'로 인정하지 못하고 AI가 고른 맞는 칸을 버렸다).
    if (!columnNamed && (/^(?:잘하고있다|잘한다|잘함|긍정(?:평가)?)$/.test(bareColumn) || POSITIVE_SUM.test(bareColumn))) columnNamed = /긍정|지지율|지지도|잘하고있|잘한다/.test(win);
    if (!columnNamed && (/^(?:잘못하고있다|잘못한다|잘못함|부정(?:평가)?)$/.test(bareColumn) || NEGATIVE_SUM.test(bareColumn))) columnNamed = /부정|잘못하고있|잘못한다/.test(win);
    return columnNamed && (said.rowNamed || TOTAL_ROW.test(bareRow));
  };
  const sameFactTwice = (a, b, table, row, column) => Boolean(articleText) && table && sentenceOf(a) !== sentenceOf(b)
    && matchesDisplayedValue(quoteValue(a.article.quote), quoteValue(b.article.quote), null)
    && [a, b].every(f => namesCell(f, table, row, column) && !namesOther(f, table, row, column));
  // 값이 같은 칸(초록)을 먼저 처리한다: 방금 초록이 된 이웃 숫자도 D2 빨강의 근거가 될 수 있다.
  for (const { finding, cell, pdf, table, row, where, same } of [...resolved].sort((a, b) => b.same - a.same)) {
    const clash = same && users.some(u => u.finding !== finding && u.key === cellKey(pdf)
      && Math.abs(u.finding.article.start - finding.article.start) <= NEARBY && !namedTwice(u.finding, finding, table, row, pdf.column)
      && !sameFactTwice(u.finding, finding, table, row, pdf.column));
    if (same && !clash) {
      Object.assign(finding, { status: "충족·일치", aiConfirmed: true, pdf, expected: cell.raw, difference: 0,
        comparisonReason: undefined, ruleDetail: finding.detail,
        detail: `AI 확인 일치: 기사 ${finding.article.quote} ↔ 결과통계표 ${where} ${cell.raw}. AI${rescue ? `(${rescue}, 다시 묻기)` : ""}가 문맥으로 칸을 고르고, 프로그램이 그 칸의 값이 같음을 확인했습니다.` });
      if (rescue) finding.aiRescued = rescue;
      stats.confirmed++;
      trail(finding, "confirmed", { same: true });
      continue;
    }
    // 다시 묻기(2차) 답으로는 빨강을 만들지 않는다 — 회색→초록만.
    const anchor = allowRed && !same && !clash && redAnchor(finding, cell, table, findings, sentences, articleText);
    if (anchor) {
      const neighbor = articleText.slice(anchor.article.start, anchor.article.end);
      Object.assign(finding, { status: "수치 불일치", aiRed: true, pdf, aiCell: pdf, expected: cell.raw,
        difference: Math.abs(quoteValue(finding.article.quote) - cell.value), comparisonReason: undefined, ruleDetail: finding.detail,
        detail: `기사 ${finding.article.quote} ↔ 결과통계표 ${where} ${cell.raw}로 다릅니다. 문장의 '${row}'와 같은 문장·앞 문장의 ${neighbor}(같은 표·같은 열의 '${anchor.pdf.row}' 칸과 일치)로 칸을 확인했고, 그 표 어디에도 ${finding.article.quote}와 같은 값이 없습니다.` });
      stats.red++;
      trail(finding, "red", { same: false });
      continue;
    }
    finding.aiCell = pdf;
    if (!finding.pdf) finding.pdf = pdf;
    finding.detail += clash
      ? ` AI가 고른 칸(${where})을 가까운 다른 숫자도 가리키고 있어 직접 확인이 필요합니다.`
      : ` AI가 고른 칸(${where})의 값은 ${cell.raw}로 기사와 달라 직접 확인이 필요합니다.`;
    stats[clash ? "duplicate" : "mismatched"]++;
    trail(finding, clash ? "near_number_same_cell" : "different_value", { same, value: cell.raw });
  }
  // AI가 이 숫자에 아무 답도 주지 않았다(답이 하나라도 온 호출에서만 센다 — AI를 못 부른 경우와 구분).
  if ((picks || []).length) for (const f of findings) if (eligible.has(f.id) && !answered.has(f.id) && f.status === "추가 확인 필요") trail(f, "no_answer");
  return stats;
}
