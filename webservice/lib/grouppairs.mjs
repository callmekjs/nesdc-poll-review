// 집단별 응답 짝 나열(2026-12-30 회색 정리 5차): 응답 이름은 앞에서 한 번만 말하고, 집단마다 숫자 짝만 잇는 문장.
//   "'즉각 재개'와 '공소 취소' 응답은 서울(204명) 50.3%와 19.3%, 경기·인천(315명) 51.7%와 22.9%, … 였다"
//   "연령별로는 18~29세(127명) 66.0%와 15.4%, 30대(124명) 66.0%와 13.4%, 40대(171명) 47.7%와 13.8% …"
// 숫자 앞에 응답 이름이 없어 규칙이 칸을 못 정해 회색이 됐다(12-30 분석, 17408 한 기사에만 24개).
// 다음을 모두 만족할 때만 회색 → 초록(빨강은 만들지 않음):
//   ① 한 문장에서 한 표의 줄(집단) 이름이 차례로 2번 이상 나오고, 줄 이름마다 바로 뒤에 % 숫자가 2~4개(사이에 다른 % 숫자 없음)
//   ② 모든 토막이 같은 차례의 칸 묶음(예: 지금 바로 다시 진행 → 공소 취소)으로 그 줄 값과 정확히 같고, 그런 칸 묶음이 딱 하나
//   ③ 그런 표가 하나(쪽을 넘어 다시 찍힌 같은 제목 표는 하나로 본다)
//   ④ 줄 이름 뒤 괄호 사람 수 '(204명)'가 있으면 그 줄 조사완료 사례수와 같아야 한다
// 그리고 ②로 확인된 칸 묶음은 같은 문단의 토막 하나짜리 문장에도 쓴다("강원·제주는 64.9%와 12.6%였지만 …",
// "여성(415명)이 47.9%, 26.5%") — 단 그 줄에서도 같은 차례의 칸 묶음 값이 정확히 같을 때만.
import { rowForms, squeeze } from "./numbers.mjs";

const ELIGIBLE = new Set(["unresolved_cell", "ambiguous_question", "unresolved_response", "cell_connection_uncertain", "ambiguous_group_list"]);
const TOTAL = /^(?:전체|전체합계|합계|계|총계|소계)$/;
const META = /사례수|^계$|^합계$|^전체$|^비율$/;
const SKIP_CHAR = /[\s·・ㆍ/]/, DASH_CHAR = /[～∼〜–—\-]/;
const bare = s => squeeze(s).replace(/[\u25A0-\u25FF※*▩◈]/g, "");

// 띄어쓰기 등을 없앤 글과, 그 글자마다 원래 글의 위치.
function squeezedWithMap(text, offset) {
  let out = ""; const at = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (SKIP_CHAR.test(ch)) continue;
    out += DASH_CHAR.test(ch) ? "~" : ch; at.push(offset + i);
  }
  return { out, at };
}

// 줄 이름이 나온 자리(원래 글 위치). 겹치면 긴 이름만, 앞뒤가 한글로 이어지면(낱말 속) 뺀다.
function rowSpots(sq, rows, text) {
  const spots = [];
  for (const row of rows) for (const form of new Set([bare(row), ...[...(rowForms(bare(row)).forms || [])].map(squeeze)])) {
    if (form.length < 2) continue;
    for (let i = sq.out.indexOf(form); i >= 0; i = sq.out.indexOf(form, i + 1)) {
      if (/[가-힣]/.test(text[sq.at[i] - 1] || "")) continue; // 원래 글에서 바로 앞이 한글이면 낱말 속('충북' ← '대전충북')
      spots.push({ row, start: sq.at[i], end: sq.at[i + form.length - 1] + 1, len: form.length });
    }
  }
  spots.sort((a, b) => a.start - b.start || b.len - a.len);
  const out = [];
  for (const s of spots) if (!out.length || s.start >= out.at(-1).end) out.push(s);
  return out;
}

const cellKey = c => c.column_label || c.column;
const rowKey = c => c.row_label || c.row;

export function greenGroupPairs(findings, tables, sentences, articleText, allValues = []) {
  const stats = { green: 0 };
  if (!articleText) return stats;
  const tableKey = c => c.table_id || `${c.page}:${c.table_title}`;
  for (const t of tables) { const key = tableKey(t.cells[0] || {}); t.countCells = allValues.filter(c => tableKey(c) === key && /사례수/.test(bare(cellKey(c)))); }
  const pct = findings.filter(f => f.id?.startsWith("number-") && f.article && /^\d+(?:\.\d+)?%$/.test(f.article.quote || ""))
    .sort((a, b) => a.article.start - b.article.start);
  const open = f => f.status === "추가 확인 필요" && ELIGIBLE.has(f.comparisonReason) && !f.outsidePdf && (!f.scope || f.scope === "own");
  // 문단마다 확인된 (표 제목, 칸 묶음) — 토막 하나짜리 문장에 다시 쓴다.
  const proven = new Map();

  const toGreen = (g, cell, why) => {
    Object.assign(g, {
      status: "충족·일치", namedCell: true, expected: cell.raw, difference: 0, comparisonReason: undefined, ruleDetail: g.detail,
      pdf: { role: "statistics", page: cell.page, rect: cell.rect, quote: cell.raw, method: "text", table: cell.table_title, tableId: cell.table_id, row: rowKey(cell), column: cellKey(cell) },
      detail: `기사 ${g.article.quote} ↔ 결과통계표 ${cell.table_title || "표"} / ${rowKey(cell)} / ${cellKey(cell)}, ${cell.page}쪽 ${cell.raw} — 일치. ${why}`,
    });
    stats.green++;
  };

  // 한 문장의 토막들: 줄 이름 + 바로 뒤 % 숫자들(다음 줄 이름 전까지).
  function piecesOf(t, s) {
    const text = articleText.slice(s.start, s.end);
    const sq = squeezedWithMap(text, s.start);
    const spots = rowSpots(sq, t.rows.filter(r => !TOTAL.test(bare(r))), articleText);
    const inSentence = pct.filter(f => f.article.start >= s.start && f.article.start < s.end);
    const pieces = [];
    spots.forEach((spot, k) => {
      const until = k + 1 < spots.length ? spots[k + 1].start : s.end;
      const nums = inSentence.filter(f => f.article.start >= spot.end && f.article.start < until);
      if (nums.length < 2 || nums.length > 4) return;
      // 줄 이름과 첫 숫자 사이는 짧게(괄호 사람 수·조사·응답 이름 정도), 숫자 사이도 짧게.
      const gaps = [articleText.slice(spot.end, nums[0].article.start), ...nums.slice(1).map((f, i) => articleText.slice(nums[i].article.end, f.article.start))];
      if (gaps[0].length > 30 || gaps.slice(1).some(x => x.length > 14)) return;
      // 숫자 사이에 % 아닌 다른 숫자(%p 증감 등)가 있으면 짝이 흐트러졌을 수 있어 뺀다. 괄호 사람 수는 첫 틈에서만 허용.
      if (gaps.slice(1).some(x => /\d/.test(x))) return;
      const people = /\(\s*(?:[^)]*?\s)?(\d[\d,]*)\s*명\s*\)/.exec(gaps[0]);
      if (/\d/.test(gaps[0].replace(people?.[0] || "", ""))) return;
      pieces.push({ row: spot.row, nums, people: people ? Number(people[1].replace(/,/g, "")) : null });
    });
    return pieces;
  }

  // 토막 하나가 이 칸 묶음(차례대로)과 정확히 맞는가. 맞으면 칸들.
  function fits(t, piece, columns) {
    const cells = columns.map(col => t.cells.find(c => rowKey(c) === piece.row && cellKey(c) === col));
    if (cells.some(c => !c) || cells.some((c, k) => Number(c.value) !== parseFloat(piece.nums[k].article.quote))) return null;
    if (piece.people != null) {
      const count = t.countCells.find(c => rowKey(c) === piece.row && /조사완료|^사례수$/.test(bare(cellKey(c))));
      if (!count || Number(count.value) !== piece.people) return null;
    }
    return cells;
  }

  // 토막 하나의 값과 차례대로 맞는 칸 묶음들(칸은 서로 달라야).
  function tuplesFor(t, piece) {
    const columns = t.columns.filter(col => !META.test(bare(col)));
    const per = piece.nums.map(f => columns.filter(col => Number(t.cells.find(c => rowKey(c) === piece.row && cellKey(c) === col)?.value) === parseFloat(f.article.quote)));
    let out = [[]];
    for (const options of per) out = out.flatMap(acc => options.filter(o => !acc.includes(o)).map(o => [...acc, o]));
    return out;
  }

  for (const s of sentences) {
    const here = pct.filter(f => f.article.start >= s.start && f.article.start < s.end);
    if (here.length < 2 || !here.some(open)) continue;
    const hits = [];
    for (const t of tables) {
      const pieces = piecesOf(t, s);
      if (pieces.length < 2 || new Set(pieces.map(p => p.row)).size !== pieces.length) continue;
      if (new Set(pieces.map(p => p.nums.length)).size !== 1 || !pieces.some(p => p.nums.some(open))) continue;
      // 칸 묶음 후보: 토막마다 값이 맞는 묶음. 가장 많은 토막이 맞는 묶음이 딱 하나이고, 맞는 토막이 2개 이상·절반 넘게일 때만.
      // 안 맞는 토막(기사 숫자가 표와 다름 — "60대 38.3%" ↔ 표 38.6)은 회색 그대로 둔다(빨강은 만들지 않음).
      const tuples = [...new Map(pieces.flatMap(p => tuplesFor(t, p)).map(cols => [cols.join("|"), cols])).values()]
        .map(cols => ({ cols, fit: pieces.filter(p => fits(t, p, cols)) })).sort((a, b) => b.fit.length - a.fit.length);
      if (!tuples.length || tuples[0].fit.length < 2 || tuples[0].fit.length * 2 <= pieces.length) continue;
      if (tuples[1] && tuples[1].fit.length === tuples[0].fit.length) continue;
      hits.push({ t, pieces: tuples[0].fit, all: pieces.length, columns: tuples[0].cols });
    }
    if (!hits.length) continue;
    const titleOf = h => h.t.title || "";
    if (new Set(hits.map(titleOf)).size !== 1 || new Set(hits.map(h => h.columns.join("|"))).size !== 1) continue;
    const { t, pieces, columns } = hits[0];
    // 쪽을 넘어 다시 찍힌 같은 제목 표: 맞은 집단과 값이 모두 같아야 하나로 본다.
    const valuesOf = h => h.pieces.map(p => `${p.row}:${fits(h.t, p, columns).map(c => Number(c.value)).join(",")}`).join("|");
    if (hits.length > 1 && new Set(hits.map(valuesOf)).size !== 1) continue;
    const key = `${s.paragraph}|${titleOf(hits[0])}`;
    (proven.get(key) || proven.set(key, { columns, tables: hits.map(h => h.t) }).get(key));
    const rest = hits[0].all > pieces.length ? ` (같은 문장의 다른 집단 ${hits[0].all - pieces.length}곳은 값이 달라 회색으로 둡니다.)` : " 나열한 숫자가 모두 맞습니다.";
    for (const p of pieces) {
      const cells = fits(t, p, columns);
      p.nums.forEach((g, k) => { if (open(g)) toGreen(g, cells[k], `문장 앞에서 말한 응답 이름 차례(${columns.join("·")})대로 집단(${pieces.map(x => x.row).join("·")})마다 숫자 짝을 맞췄습니다.${rest}`); });
    }
  }

  // 같은 문단의 토막 하나짜리 문장: 확인된 칸 묶음 그대로 맞을 때만.
  if (proven.size) for (const s of sentences) {
    for (const [key, { columns, tables: ts }] of proven) {
      if (!key.startsWith(`${s.paragraph}|`)) continue;
      for (const t of ts) {
        const pieces = piecesOf(t, s).filter(p => p.nums.length === columns.length && p.nums.some(open));
        if (pieces.length !== 1) continue;
        const cells = fits(t, pieces[0], columns);
        if (!cells) continue;
        pieces[0].nums.forEach((g, k) => { if (open(g)) toGreen(g, cells[k], `같은 문단에서 확인된 응답 차례(${columns.join("·")})대로 '${pieces[0].row}' 줄 숫자 짝을 맞췄고, 둘 다 맞습니다.`); });
        break;
      }
    }
  }
  return stats;
}
