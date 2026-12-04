// 분야별 정책 평가(2026-12-04 담당자 의견, 갤럽 17392 연합인포맥스·이데일리):
//   "복지(47%:33%), 외교(45%:35%)"            → 앞 숫자는 '잘하고 있다', 뒤 숫자는 '잘못하고 있다'
//   "외교는 45%·35%, 경제는 35%·48%"          → 같은 짝
//   "복지 분야에서 47%가 '잘하고 있다', 33%가 '잘못하고 있다'" → 숫자 뒤 응답 말로
//   "부동산으로 51%에서 24%로 감소"(긍정률)    → '에서' 뒤 숫자가 이번 조사 긍정률
// 결과표는 분야마다 표가 따로 있고(제목 "분야별 평가 [3/7] 복지 정책") 분야 이름이 칸·줄이 아니라 제목에만 있어
// 보통 규칙으로는 표를 고르지 못했다. 분야 이름으로 표를 정하고 전체 줄 칸과 값이 정확히 같을 때만 초록으로 바꾼다.
// 다르면 회색 그대로(빨강 금지): 분야 이름과 숫자의 연결을 새로 만든 규칙이라 단정하지 않는다.
import { squeeze } from "./numbers.mjs";

const AREA_TITLE = /^분야별\s*평가\s*\[\s*\d+\s*\/\s*\d+\s*\]\s*(.+)$/;
const POSITIVE = /^잘하고있다/, NEGATIVE = /^잘못하고있다/;
const PERCENT = /^\d+(?:\.\d+)?%$/;
// 집단을 말한 문장(중도층·20대·지지층 등)은 전체 줄이 아니므로 건너뛴다.
const GROUP_WORD = /층|지지자|지지층|\d0대|남성|여성|세대|응답자\s*중/;

function areaTables(statistics) {
  const byKey = new Map();
  for (const cell of statistics?.table_values || []) {
    const m = AREA_TITLE.exec(String(cell.table_title || "").trim());
    if (!m || cell.unit !== "%" || !cell.rect || squeeze(cell.row_label || "") !== "전체") continue;
    const key = cell.table_id || `${cell.page}:${cell.table_index}`;
    if (!byKey.has(key)) {
      const name = squeeze(m[1]).replace(/정책$/, "");
      const names = new Set([name]);
      if (/인사$/.test(name) && name.length > 2) names.add("인사");
      byKey.set(key, { key, title: cell.table_title, names: [...names].filter(n => n.length >= 2), cells: [] });
    }
    byKey.get(key).cells.push(cell);
  }
  return [...byKey.values()].filter(t => t.cells.some(c => POSITIVE.test(squeeze(c.column_label || ""))));
}

export function checkAreaPairs(findings, text, statistics, sentences) {
  const tables = areaTables(statistics);
  if (tables.length < 2) return 0;
  let changed = 0;
  for (const f of findings) {
    if (!f.id?.startsWith("number-") || f.status !== "추가 확인 필요" || !f.article || !PERCENT.test(f.article.quote)) continue;
    if (f.scope && f.scope !== "own") continue;
    const at = sentences.findIndex(s => f.article.start >= s.start && f.article.start < s.end);
    if (at < 0) continue;
    const s = sentences[at];
    const before = text.slice(s.start, f.article.start);
    // 숫자 앞 같은 문장에서 가장 늦게 나온 분야 이름
    let area = null;
    for (const t of tables) for (const name of t.names) {
      const re = new RegExp(name.split("").join("\\s*"), "g");
      for (const m of before.matchAll(re)) if (!area || m.index > area.index) area = { table: t, index: m.index, end: m.index + m[0].length };
    }
    if (!area) continue;
    const between = before.slice(area.end);
    if (GROUP_WORD.test(between)) continue;
    const after = text.slice(f.article.end, f.article.end + 14);
    let side = null;
    if (/^\s*(?:가|는|이|은)?\s*['‘"“]?\s*잘\s*못/.test(after)) side = NEGATIVE;
    else if (/^\s*(?:가|는|이|은)?\s*['‘"“]?\s*잘\s*하/.test(after)) side = POSITIVE;
    else if (/^\s*(?:정책|분야)?\s*(?:은|는|이|가|에서는|에서|으로|로|도)?\s*\(?\s*$/.test(between)) {
      // 짝("47%:33%", "45%·35%")의 앞 숫자는 '잘하고 있다'. 숫자 하나만 적은 "외교(45%)"는 이 문장·앞 문장의 긍정/부정 말로 정하고,
      // 둘 다 없거나 둘 다 있으면 건너뛴다(우연히 같은 값의 반대쪽 칸에 붙는 거짓 초록 방지).
      if (/^\s*[:∶·ㆍ]\s*\d/.test(after)) side = POSITIVE;
      else {
        const near = text.slice(sentences[Math.max(0, at - 1)].start, s.end);
        const pos = /긍정|잘하고|잘한다/.test(near), neg = /부정|잘못/.test(near);
        side = pos && !neg ? POSITIVE : neg && !pos ? NEGATIVE : null;
      }
    }
    else if (/^\s*(?:정책|분야)?\s*(?:은|는|이|가|에서는|에서|으로|로|도)?\s*\(?\s*\d+(?:\.\d+)?\s*%\s*[:∶·ㆍ]\s*$/.test(between)) side = NEGATIVE; // 짝의 뒤 숫자
    else if (/^\s*(?:정책|분야)?\s*(?:은|는|으로|로)?\s*\d+(?:\.\d+)?\s*%\s*에서\s*$/.test(between)
      && /긍정/.test(text.slice(sentences[Math.max(0, at - 1)].start, s.end))) side = POSITIVE; // "51%에서 24%로"(긍정률)
    if (!side) continue;
    const cell = area.table.cells.find(c => side.test(squeeze(c.column_label || "")));
    if (!cell || Math.abs(cell.value - parseFloat(f.article.quote)) > 1e-9) continue;
    Object.assign(f, {
      status: "충족·일치", comparisonReason: undefined, ruleDetail: f.detail, expected: cell.raw, difference: 0,
      pdf: { role: "statistics", page: cell.page, rect: cell.rect, quote: cell.raw, method: "text", table: cell.table_title,
        tableId: cell.table_id, row: cell.row_label, column: cell.column_label },
      detail: `기사 ${f.article.quote} ↔ 통계표 ${cell.raw} (${cell.table_title} / 전체 / ${cell.column_label}, ${cell.page}쪽) — 일치. 숫자 앞 분야 이름('${text.slice(area.index, area.end)}')으로 표를 정했습니다.`,
    });
    changed++;
  }
  return changed;
}
