// 집단 사람 수(2026-12-30 회색 정리): "▲민주당(356명) 잘함 81.7%", "무당층(없음+모름 264명)", "서울(조사완료 사례수 204명)"처럼
// 집단 이름 바로 뒤 괄호 속 사람 수가 회색으로 남았다. 결과통계표 그 집단 줄의 사례수 칸(조사완료·가중값 적용)과 맞춘다.
// 다음을 모두 만족할 때만 회색 → 초록(빨강은 만들지 않음):
//   ① 숫자가 '집단 이름(…N명)' 꼴의 괄호 안에 있고, 괄호 바로 앞에 결과표의 줄 이름(같은 뜻 말 포함)이 있음
//   ② 그 줄의 사례수 칸 가운데 N과 정확히 같은 칸이 있음(기사가 '조사완료'·'가중'을 밝혔으면 그 칸만)
//   ③ 같은 이름의 줄이 여러 표에 있어도 맞는 값은 하나(표마다 같은 사례수를 다시 찍은 것은 하나로 봄)
import { rowForms, squeeze } from "./numbers.mjs";

const ELIGIBLE = new Set(["unresolved_cell", "ambiguous_question", "unresolved_response", "cell_connection_uncertain", "no_same_value"]);
const bare = s => squeeze(s).replace(/[\u25A0-\u25FF※*▩◈▶▷▲△■□]/g, "");

export function greenSampleCounts(findings, tableValues, articleText) {
  const stats = { green: 0 };
  const counts = (tableValues || []).filter(c => /사례수/.test(squeeze(c.column_label || c.column || "")) && Number.isFinite(Number(c.value)) && c.rect);
  if (!counts.length || !articleText) return stats;
  const byRow = new Map();
  for (const c of counts) {
    const row = bare(c.row_label || c.row || "");
    if (!row || /^\d/.test(row)) continue;
    if (!byRow.has(row)) byRow.set(row, []);
    byRow.get(row).push(c);
  }
  const rowNames = [...byRow.keys()].map(row => ({ row, forms: [...(rowForms(row).forms || [])].map(squeeze).filter(f => f.length >= 2) }));
  for (const f of findings) {
    if (!f.id?.startsWith("number-") || f.status !== "추가 확인 필요" || !f.article || f.outsidePdf || (f.scope && f.scope !== "own")) continue;
    if (!ELIGIBLE.has(f.comparisonReason) || !/명$/.test(f.article.quote || "")) continue;
    const value = Number(String(f.article.quote).replace(/[^\d]/g, ""));
    if (!value) continue;
    // ① 괄호 안: 숫자 앞 같은 괄호 여는 곳까지(20자 안), 숫자 뒤 바로 ')'
    const base = Math.max(0, f.article.start - 24);
    const before = articleText.slice(base, f.article.start);
    const open = before.lastIndexOf("(");
    if (open < 0 || /[()]/.test(before.slice(open + 1)) || !/^\s*\)/.test(articleText.slice(f.article.end, f.article.end + 3))) continue;
    const inside = squeeze(before.slice(open + 1));
    const nameZone = squeeze(articleText.slice(Math.max(0, base + open - 16), base + open));
    const hits = rowNames.filter(({ forms }) => forms.some(form => nameZone.endsWith(form)));
    if (!hits.length) continue;
    // 가장 길게 맞은 이름(‘민주당’ ⊂ ‘더불어민주당’은 같은 줄)
    const best = Math.max(...hits.map(h => Math.max(...h.forms.filter(form => nameZone.endsWith(form)).map(form => form.length))));
    const rows = hits.filter(h => h.forms.some(form => nameZone.endsWith(form) && form.length === best)).map(h => h.row);
    const kind = /조사완료/.test(inside) ? /조사완료/ : /가중/.test(inside) ? /가중/ : null;
    const cells = rows.flatMap(row => byRow.get(row)).filter(c => !kind || kind.test(squeeze(c.column_label || c.column || "")));
    const same = cells.filter(c => Number(c.value) === value);
    if (!same.length || new Set(same.map(c => bare(c.row_label || c.row || ""))).size !== 1) continue;
    const cell = same[0];
    const row = cell.row_label || cell.row, column = cell.column_label || cell.column;
    Object.assign(f, {
      status: "충족·일치", namedCell: true, expected: cell.raw, difference: 0, comparisonReason: undefined, ruleDetail: f.detail,
      pdf: { role: "statistics", page: cell.page, rect: cell.rect, quote: cell.raw, method: "text", table: cell.table_title, tableId: cell.table_id, row, column },
      detail: `기사 ${f.article.quote} ↔ 결과통계표 ${cell.table_title || "표"} / ${row} / ${column}, ${cell.page}쪽 ${cell.raw} — 일치. 괄호 바로 앞 집단 이름('${row}')의 사람 수(사례수)입니다.`,
    });
    stats.green++;
  }
  return stats;
}
