// '각각' 순서 짝(2026-12-30 회색 정리 4차): "18~29세와 30대는 무당층 비중이 각각 37%, 39%", "복지와 외교 영역의 긍정 응답은 각각 47%, 45%"처럼
// '각각' 앞에 이름을 차례로 적고 뒤에 숫자를 같은 순서로 적은 문장. 숫자마다 가장 가까운 이름에 붙이면 엇갈려 회색이 됐다.
// 다음을 모두 만족할 때만 회색 → 초록(빨강은 만들지 않음):
//   ① '각각' 앞에 한 표의 줄 이름이 N개(2~6) 차례로, '각각' 바로 뒤에 % 숫자가 N개 이어짐(사이에 다른 숫자 없음)
//   ② 칸: 이 문장에 그 표의 응답 이름이 하나만(가장 길게 맞은 이름) 나옴
//   ③ N개 숫자가 모두 차례대로 그 줄·칸 값과 정확히 같음(하나라도 다르면 아무것도 바꾸지 않음), 이렇게 맞는 표가 하나
// (이름이 줄이 아니라 칸인 경우 — "복지와 외교 영역의 긍정 응답" — 는 묶음 문항 표 단계(lib/battery.mjs)와 같은 항목 이름으로 본다.)
import { columnForms, rowForms, squeeze } from "./numbers.mjs";

const ELIGIBLE = new Set(["unresolved_cell", "ambiguous_question", "unresolved_response", "cell_connection_uncertain", "ambiguous_group_list"]);
const TOTAL = /^(?:전체|전체합계|합계|계|총계)$/;
const META = /사례수|^계$|^합계$|^전체$/;
const bare = s => squeeze(s).replace(/[\u25A0-\u25FF※*▩◈]/g, "");
const POSITIVE_COL = /^(?:긍정(?:평가)?|잘하고있다|잘한다|잘함|잘하고있음)$/, NEGATIVE_COL = /^(?:부정(?:평가)?|잘못하고있다|잘못한다|잘못함|잘못하고있음)$/;

// 글(띄어쓰기 없앤 것)에서 이름들이 나온 차례: 겹치면 긴 이름만.
function orderedNames(text, names) {
  const spots = [];
  for (const { key, forms } of names) for (const form of forms) {
    if (form.length < 2) continue;
    for (let i = text.indexOf(form); i >= 0; i = text.indexOf(form, i + 1)) spots.push({ key, start: i, end: i + form.length });
  }
  spots.sort((a, b) => a.start - b.start || b.end - a.end);
  const out = [];
  for (const s of spots) if (!out.length || s.start >= out.at(-1).end) out.push(s);
  return out;
}

export function greenEachLists(findings, tables, sentences, articleText) {
  const stats = { green: 0 };
  const done = new Set();
  for (const f of findings) {
    if (done.has(f) || !f.id?.startsWith("number-") || f.status !== "추가 확인 필요" || !f.article || f.outsidePdf || (f.scope && f.scope !== "own")) continue;
    if (!ELIGIBLE.has(f.comparisonReason) || !/^\d+(?:\.\d+)?%$/.test(f.article.quote || "")) continue;
    const at = sentences.findIndex(s => f.article.start >= s.start && f.article.start < s.end);
    if (at < 0) continue;
    const s = sentences[at], sentence = articleText.slice(s.start, s.end);
    const each = sentence.indexOf("각각");
    if (each < 0 || s.start + each > f.article.start) continue;
    // ① '각각' 뒤 이어진 % 숫자들(쉼표·와·과·대·/·· 로만 이어짐)
    const after = sentence.slice(each + 2);
    const list = /^\s*((?:\d+(?:\.\d+)?\s*%\s*(?:,|와|과|및|대|·|\/|ㆍ)?\s*){2,6})/.exec(after);
    if (!list) continue;
    const values = [...list[1].matchAll(/\d+(?:\.\d+)?(?=\s*%)/g)].map(m => Number(m[0]));
    const listFindings = findings.filter(g => g.id?.startsWith("number-") && g.article && /%$/.test(g.article.quote || "")
      && g.article.start >= s.start + each && g.article.start < s.start + each + 2 + list[0].length).sort((a, b) => a.article.start - b.article.start);
    if (listFindings.length !== values.length || !listFindings.includes(f)) continue;
    const head = squeeze(sentence.slice(0, each));
    const whole = squeeze(sentence);
    const hits = [];
    for (const t of tables) {
      const columns = t.columns.filter(col => !META.test(bare(col)));
      // ① 줄 이름 차례
      const rowNames = t.rows.filter(r => !TOTAL.test(bare(r))).map(r => ({ key: r, forms: [...(rowForms(bare(r)).forms || [])].map(squeeze) }));
      const allColForms = columns.flatMap(col => columnForms(bare(col)).map(squeeze));
      const colSpots = orderedNames(head, [{ key: "", forms: allColForms }]);
      const rows = orderedNames(head, rowNames).filter(r => !colSpots.some(c => r.start < c.end && c.start < r.end && c.end - c.start > r.end - r.start));
      if (rows.length < values.length) continue;
      const picked = rows.slice(-values.length);
      if (new Set(picked.map(r => r.key)).size !== picked.length) continue;
      // 이름들 사이가 '와·과·,·및·/' 같은 이음말만이어야 차례 목록이다.
      if (picked.slice(1).some((r, k) => head.slice(picked[k].end, r.start).length > 4)) continue;
      // ② 칸: 마지막 이름과 '각각' 사이에 나온 응답 이름(없으면 문장 전체)에서 가장 길게 맞은 이름 하나
      const nameIn = text => {
        const scored = columns.map(col => ({ col, len: Math.max(0, ...columnForms(bare(col)).filter(x => x.length >= 2 && text.includes(squeeze(x))).map(x => squeeze(x).length),
          (POSITIVE_COL.test(bare(col)) && /긍정/.test(text)) || (NEGATIVE_COL.test(bare(col)) && /부정/.test(text)) ? 2 : 0) })).filter(x => x.len > 0);
        const best = Math.max(0, ...scored.map(x => x.len));
        return scored.filter(x => x.len === best).map(x => x.col);
      };
      const between = nameIn(head.slice(picked.at(-1).end));
      const named = between.length ? between : nameIn(whole);
      if (named.length !== 1) continue;
      const column = named[0];
      const cells = picked.map(r => t.cells.find(c => (c.row_label || c.row) === r.key && (c.column_label || c.column) === column));
      if (cells.some(c => !c) || cells.some((c, k) => Number(c.value) !== values[k])) continue;
      hits.push({ t, cells });
    }
    if (hits.length !== 1 && !(hits.length > 1 && hits.every(h => h.cells.every((c, k) => Number(c.value) === Number(hits[0].cells[k].value)) && h.t.title === hits[0].t.title))) continue;
    const { cells } = hits[0];
    listFindings.forEach((g, k) => {
      done.add(g);
      if (g.status !== "추가 확인 필요" || !ELIGIBLE.has(g.comparisonReason)) return;
      const cell = cells[k], row = cell.row_label || cell.row, column = cell.column_label || cell.column;
      Object.assign(g, {
        status: "충족·일치", namedCell: true, expected: cell.raw, difference: 0, comparisonReason: undefined, ruleDetail: g.detail,
        pdf: { role: "statistics", page: cell.page, rect: cell.rect, quote: cell.raw, method: "text", table: cell.table_title, tableId: cell.table_id, row, column },
        detail: `기사 ${g.article.quote} ↔ 결과통계표 ${cell.table_title || "표"} / ${row} / ${column}, ${cell.page}쪽 ${cell.raw} — 일치. '각각' 앞에 적은 이름 차례(${cells.map(c => c.row_label || c.row).join("·")})대로 숫자를 짝지었고, 목록 숫자가 모두 맞습니다.`,
      });
      stats.green++;
    });
  }
  return stats;
}
