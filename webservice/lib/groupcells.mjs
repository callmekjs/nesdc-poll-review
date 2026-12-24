// 여러 칸이 같은 값인 숫자(2026-12-24 'AI 모르겠다' 회색 분석). 빨강은 만들지 않고 회색 → 초록만.
// ① 집단 응답자 수: "직무 수행 부정 평가 이유를 물어보니(616명, 자유응답)"(갤럽 17414). 결과표의 모든 문항 표에 '부정 평가자' 줄이
//    같은 사례수로 다시 찍혀 있어 AI가 표 하나를 못 고른다. 숫자 앞 같은 문장(40자 안)에 나온 집단 이름이 가리키는 줄이 딱 하나이고,
//    그 줄의 조사완료·가중 사례수 중 기사 값과 같은 종류의 칸이 모든 표에서 같은 값이면 초록.
// ② '각·이상' 묶음: "‘추진력/실행력/속도감’과 ‘전반적으로 잘한다’(각 4%)". 괄호 앞(같은 문장, 앞 숫자 뒤)에 따옴표로 적은 이름이
//    둘 이상이고, 한 표의 전체 줄에서 그 이름들의 칸이 모두 기사 값과 정확히 같으면 초록. 이름 하나라도 칸이 없거나 값이 다르면 그대로.
import { matchesDisplayedValue } from "../../engine/rules.mjs";
import { segments, squeeze } from "./numbers.mjs";

const ELIGIBLE = new Set(["unresolved_cell", "ambiguous_cell", "ambiguous_group_list", "ambiguous_question",
  "unresolved_response", "cell_location_unverified", "cell_connection_uncertain"]);
const COUNT_COLUMN = /^(?:조사완료사례수|가중(?:값)?적용사례수|사례수)$/;
const TOTAL = /^(?:전체|전체합계|합계|계|총계|소계)$/;
const name = s => squeeze(String(s || "")).replace(/[\u25A0-\u25FF※*%]/g, "").replace(/[·ㆍ・,]/g, "/");

function tablesOf(statistics) {
  const tables = new Map();
  for (const c of statistics?.table_values || []) {
    if (!c.rect || (c.source && c.source !== "detected_table")) continue;
    const key = c.table_id || `${c.page}:${c.table_index}`;
    if (!tables.has(key)) tables.set(key, []);
    tables.get(key).push(c);
  }
  return [...tables.values()];
}
const eligible = f => f.id?.startsWith("number-") && f.status === "추가 확인 필요" && f.article && !f.outsidePdf
  && (!f.scope || f.scope === "own") && ELIGIBLE.has(f.comparisonReason);
const valueOf = quote => Number(String(quote).replace(/[,명%\s]/g, ""));
const green = (f, cells, detail) => {
  const first = cells[0];
  Object.assign(f, {
    status: "충족·일치", groupCell: true, expected: first.raw, difference: 0, comparisonReason: undefined, ruleDetail: f.detail,
    pdf: { role: "statistics", page: first.page, rect: first.rect, extraRects: cells.slice(1).filter(c => c.page === first.page).map(c => c.rect),
      quote: first.raw, method: "text", table: first.table_title, tableId: first.table_id, row: first.row_label, column: first.column_label },
    detail,
  });
};

export function greenGroupCells(findings, statistics, articleText) {
  const stats = { counts: 0, each: 0 };
  if (!articleText || !statistics) return stats;
  const tables = tablesOf(statistics);
  if (!tables.length) return stats;
  const sentences = segments(articleText);
  const sentenceOf = f => sentences.find(s => f.article.start >= s.start && f.article.start < s.end);
  for (const f of findings) {
    if (!eligible(f)) continue;
    const s = sentenceOf(f);
    if (!s) continue;
    const quote = f.article.quote || "", value = valueOf(quote);
    // ① 집단 응답자 수
    if (/^\d[\d,]*명$/.test(quote)) {
      const before = squeeze(articleText.slice(Math.max(s.start, f.article.start - 40), f.article.start));
      const rows = new Set();
      for (const t of tables) for (const c of t) {
        if (c.unit !== "명" || TOTAL.test(name(c.row_label))) continue;
        const r = name(c.row_label), stem = r.replace(/(?:자|층)$/, "");
        if (stem.length >= 3 && before.includes(stem)) rows.add(r);
      }
      // 이름이 겹치면(‘부정 평가’가 '부정 평가자'와 '매우 부정 평가자'에 모두 맞음) 가장 긴 이름 하나만, 그래도 둘 이상이면 그만둔다.
      const longest = [...rows].filter(r => ![...rows].some(o => o !== r && o.includes(r.replace(/(?:자|층)$/, ""))));
      if (longest.length === 1) {
        const row = longest[0];
        for (const kind of ["조사완료", "가중"]) {
          const cells = tables.flatMap(t => t.filter(c => c.unit === "명" && name(c.row_label) === row && COUNT_COLUMN.test(name(c.column_label))
            && (kind === "가중" ? /가중/.test(c.column_label) : !/가중/.test(c.column_label))));
          // 일부 응답자에게만 물은 문항 표(갤럽 17414 20쪽 '국제분쟁 전망' 495명)는 사람 수가 다르다. 기사 값이 가장 많은 표에
          // 같이 실린 사람 수(2개 표 이상, 다른 어떤 값보다 많음)와 같을 때만 — 전체 응답자에게 물은 문항들의 집단 크기다.
          // 한 표 안에 같은 이름의 줄이 둘 이상이면('모름/응답거절'이 이념 성향·지지 정당 묶음마다 있음) 어느 묶음인지 몰라 그만둔다.
          const perTable = new Map();
          for (const c of cells) { const k = c.table_id || `${c.page}:${c.table_index}`; perTable.set(k, (perTable.get(k) || 0) + 1); }
          if ([...perTable.values()].some(n => n > 1)) continue;
          const byValue = new Map();
          for (const c of cells) byValue.set(Number(c.value), [...(byValue.get(Number(c.value)) || []), c]);
          const same = byValue.get(value) || [];
          if (same.length < 2 || [...byValue.entries()].some(([v, list]) => v !== value && list.length >= same.length)) continue;
          green(f, same, `기사 ${quote} ↔ 결과통계표 '${same[0].row_label}' 줄 ${same[0].column_label} ${same[0].raw} — 일치. 이 집단 줄은 ${same.length}개 표에 같은 사람 수로 실려 있어 어느 표로 봐도 같습니다${same.length < cells.length ? `(일부 응답자에게만 물은 표 ${cells.length - same.length}개는 사람 수가 다름)` : ""}.`);
          stats.counts++;
          break;
        }
      }
      continue;
    }
    // ② '각·이상' 묶음
    if (!/%$/.test(quote)) continue;
    const head = articleText.slice(s.start, f.article.start);
    if (!/[(（]\s*(?:각|각각|이상|모두)\s*$/.test(head)) continue;
    const lastNumber = [...head.matchAll(/\d(?:[\d.,]*\d)?\s*(?:%p|%포인트|%|명)/g)].at(-1);
    const span = head.slice(lastNumber ? lastNumber.index + lastNumber[0].length : 0, head.search(/[(（]\s*(?:각|각각|이상|모두)\s*$/));
    const names = [...span.matchAll(/['‘’"“”]([^'‘’"“”]{2,30})['‘’"“”]/g)].map(m => name(m[1]));
    if (names.length < 2) continue;
    const hits = [];
    for (const t of tables) {
      const totals = t.filter(c => c.unit === "%" && (TOTAL.test(name(c.row_label)) || new Set(t.map(x => x.row_label)).size === 1));
      const cells = names.map(n => totals.filter(c => name(c.column_label) === n));
      if (cells.every(list => list.length === 1)) hits.push(cells.map(list => list[0]));
    }
    if (!hits.length) continue;
    if (!hits.every(cells => cells.every(c => matchesDisplayedValue(Number(c.value), value, null)))) continue;
    green(f, hits[0], `기사 ${quote} ↔ 결과통계표 ${hits[0][0].table_title || "표"} / ${hits[0].map(c => c.column_label).join("·")}, ${hits[0][0].page}쪽 각 ${hits[0][0].raw} — 일치. 기사가 '각 ${quote}'로 묶어 적은 이름 ${names.length}개의 칸이 모두 같은 값입니다.`);
    stats.each++;
  }
  return stats;
}
