// 묶음 문항 표(2026-12-30 회색 정리): "국가기관별 신뢰 - 정부", "국가기관별 신뢰 - 국회"처럼 같은 질문을 항목마다 따로 표로 만든 결과표.
// 기사는 "기관 신뢰도는 헌법재판소 47%, 정부 43%, 국회 22% 순"처럼 항목 이름 + 숫자로만 적어 줄·칸 이름이 없어 회색이 됐다(17399 기사 여러 건).
// 다음을 모두 만족할 때만 회색 → 초록(빨강은 만들지 않음):
//   ① 표 제목이 '공통 앞부분 - 항목'이고, 같은 앞부분 표가 2개 이상(묶음)
//   ② 숫자 바로 앞(앞 숫자 뒤부터)에 그 항목 이름이 나오고, 그 사이에 다른 숫자가 없음
//   ③ 이 문장이나 앞 문장에 앞부분의 주제 낱말(예: '신뢰')이 나옴
//   ④ 칸: 문장에 응답 이름이 나오면 그 칸, 없으면 주제 낱말로 시작하는 부정 아닌 요약 칸(예: '신뢰한다') 하나
//   ⑤ 전체 줄의 그 칸 값이 기사 값과 정확히 같음
import { columnForms, squeeze } from "./numbers.mjs";
import { topicStems } from "./namedcells.mjs";

const ELIGIBLE = new Set(["unresolved_cell", "ambiguous_question", "unresolved_response", "cell_connection_uncertain"]);
const TOTAL = /^(?:전체|전체합계|합계|계|총계)$/;
const NEGATIVE = /않|없|못|반대|부정|나쁘|불신/;
const META = /사례수|^계$|^합계$|^전체$/;
const POSITIVE_COL = /^(?:긍정(?:평가)?|잘하고있다|잘한다|잘함|잘하고있음)$/, NEGATIVE_COL = /^(?:부정(?:평가)?|잘못하고있다|잘못한다|잘못함|잘못하고있음)$/;
// 항목 이름과 줄임말: "북핵 위기 대응 등 대북 정책" → 대북정책·대북, "(4) 연금정책" → 연금정책·연금, "국민생활 안전정책" → 안전정책·안전.
function itemNames(item) {
  const forms = new Set([squeeze(item)]);
  const last = item.split(/\s+등\s+/).at(-1).trim();
  forms.add(squeeze(last));
  const words = last.split(/\s+/);
  const core = squeeze(words.length > 1 && /^정책$/.test(words.at(-1)) ? words.at(-2) + "정책" : words.at(-1));
  forms.add(core);
  const stem = core.replace(/정책$/, "");
  if (stem.length >= 2) forms.add(stem);
  return new Set([...forms].filter(f => f.length >= 2));
}
const bare = s => squeeze(s).replace(/[\u25A0-\u25FF※*▩]/g, "");

export function greenBatteryItems(findings, cells, sentences, articleText) {
  const stats = { green: 0 };
  const groups = new Map();
  for (const c of cells) {
    const m = /^(.{2,40}?)\s*[-–:：]\s*(.{2,45})$/.exec(String(c.table_title || "").trim());
    if (!m) continue;
    // 앞부분은 띄어쓰기를 남겨 둔다(주제 낱말을 낱말 단위로 뽑으려고). 묶음 열쇠는 띄어쓰기를 한 칸으로.
    const [prefix, item] = [m[1].trim().replace(/\s+/g, " "), m[2].replace(/^\s*\(\d+\)\s*/, "").trim()];
    if (!groups.has(prefix)) groups.set(prefix, new Map());
    const items = groups.get(prefix);
    if (!items.has(item)) items.set(item, []);
    items.get(item).push(c);
  }
  const batteries = [...groups.entries()].filter(([, items]) => items.size >= 2);
  if (!batteries.length) return stats;
  for (const f of findings) {
    if (!f.id?.startsWith("number-") || f.status !== "추가 확인 필요" || !f.article || f.outsidePdf || (f.scope && f.scope !== "own")) continue;
    if (!ELIGIBLE.has(f.comparisonReason) || !/^\d+(?:\.\d+)?%$/.test(f.article.quote || "")) continue;
    const at = sentences.findIndex(s => f.article.start >= s.start && f.article.start < s.end);
    if (at < 0) continue;
    const value = parseFloat(f.article.quote);
    // ② 숫자 바로 앞 구간: 문장 시작 또는 앞 숫자 뒤부터
    const head = articleText.slice(sentences[at].start, f.article.start);
    const lastNum = [...head.matchAll(/\d+(?:\.\d+)?\s*%/g)].at(-1);
    const gap = squeeze(lastNum ? head.slice(lastNum.index + lastNum[0].length) : head);
    const win = squeeze(articleText.slice(sentences[Math.max(0, at - 1)].start, sentences[at].end));
    const hits = [];
    for (const [prefix, items] of batteries) {
      if (!topicStems(prefix).some(stem => stem.length >= 2 && win.includes(stem.replace(/별$/, "")))) continue; // ③
      const names = new Map([...items.keys()].map(item => [item, itemNames(item)]));
      // 같은 묶음의 다른 항목과 겹치는 줄임말은 쓰지 않는다('정책' 같은 공통 낱말).
      for (const [item, forms] of names) for (const form of [...forms]) if ([...names].some(([o, of]) => o !== item && of.has(form))) forms.delete(form);
      for (const [item, list] of items) {
        let i = -1, len = 0;
        for (const form of names.get(item)) { const k = gap.lastIndexOf(form); if (k >= 0 && k + form.length > i + len) { i = k; len = form.length; } }
        if (i < 0) continue;
        // 숫자에 더 가까이 다른 항목 이름이 있으면 그쪽 숫자다.
        if ([...names].some(([o, of]) => o !== item && [...of].some(form => gap.lastIndexOf(form) > i))) continue;
        const tail = gap.slice(i + len);
        if (tail.length > 14) continue;
        const total = list.filter(c => TOTAL.test(bare(c.row_label || c.row || "")));
        const columns = [...new Set(total.map(c => squeeze(c.column_label || c.column || "")))].filter(col => !META.test(col));
        // 응답 이름은 이 문장에서 먼저 찾고, 없을 때만 앞 문장까지 본다(앞 문장의 '부정 평가'가 섞이지 않게).
        // 여러 칸 이름이 걸리면 가장 길게 맞은 이름만 남긴다('신뢰하지 않는다'에는 '신뢰'도 들어 있음).
        const namedIn = text => {
          const scored = columns.map(col => ({ col, len: Math.max(0, ...columnForms(col).filter(form => form.length >= 2 && text.includes(squeeze(form))).map(form => squeeze(form).length),
            (POSITIVE_COL.test(col) && /긍정/.test(text)) || (NEGATIVE_COL.test(col) && /부정/.test(text)) ? 2 : 0) })).filter(x => x.len > 0);
          const best = Math.max(0, ...scored.map(x => x.len));
          return scored.filter(x => x.len === best).map(x => x.col);
        };
        const here = namedIn(squeeze(articleText.slice(sentences[at].start, sentences[at].end)));
        const named = here.length ? here : namedIn(win);
        const stems = topicStems(prefix).map(s => s.replace(/별$/, "")).filter(s => s.length >= 2);
        const summary = columns.filter(col => stems.some(s => col.startsWith(s)) && !NEGATIVE.test(col)).sort((a, b) => a.length - b.length);
        const column = named.length === 1 ? named[0] : !named.length && summary.length ? summary[0] : null;
        if (!column) continue;
        const cell = total.find(c => squeeze(c.column_label || c.column || "") === column);
        if (cell && Math.abs(Number(cell.value) - value) < 1e-9) hits.push({ cell, item, prefix });
      }
    }
    const ids = new Set(hits.map(h => `${h.cell.page}|${(h.cell.rect || []).join(",")}`));
    if (ids.size !== 1) continue;
    const { cell, item } = hits[0];
    const row = cell.row_label || cell.row, column = cell.column_label || cell.column;
    Object.assign(f, {
      status: "충족·일치", namedCell: true, expected: cell.raw, difference: 0, comparisonReason: undefined, ruleDetail: f.detail,
      pdf: { role: "statistics", page: cell.page, rect: cell.rect, quote: cell.raw, method: "text", table: cell.table_title, tableId: cell.table_id, row, column },
      detail: `기사 ${f.article.quote} ↔ 결과통계표 ${cell.table_title} / ${row} / ${column}, ${cell.page}쪽 ${cell.raw} — 일치. 숫자 바로 앞의 항목 이름('${item}')으로 같은 질문을 항목마다 나눈 표 가운데 이 표를 골랐습니다.`,
    });
    stats.green++;
  }
  return stats;
}
