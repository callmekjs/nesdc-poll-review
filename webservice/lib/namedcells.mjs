// 이름으로 찾은 칸(2026-12-17 회색 2단계). 기사 문장에 줄(집단) 이름과 칸(응답) 이름이 다 있는데도 규칙이 칸을 못 정해
// 회색으로 남은 % 숫자를, 다음을 모두 만족할 때만 초록으로 바꾼다(빨강은 만들지 않음):
//   ① 줄: 같은 문장에서 숫자 앞에 가장 가까이 나온 그 표의 줄 이름(없으면 전체 줄 — 단 다른 줄 이름이 하나도 없을 때만)
//   ② 칸: 같은 문장에서 숫자 앞에 가장 가까이 나온 그 표의 응답 이름(같은 뜻 말 포함). 숫자 앞에 응답 이름이 하나도 없으면
//      이 문장·앞 문장에 그 표의 응답 이름이 딱 하나만 나왔을 때 그 칸
//   (2026-12-17 숫자 바꿔 보기: '문장 어딘가의 응답 이름'으로 보면 "기타 정당 2.2%"를 1.2%로 바꿔도 '진보당' 칸과 맞아 초록이 됐다)
//   ③ 값: ①·②를 만족하는 칸 가운데 기사 값과 정확히 같은 칸이 딱 하나(같은 이름·같은 값으로 다시 찍힌 칸은 하나로 본다)
// 예: "권역별 긍정·부정평가는 서울 31.6%·67.9%, 인천·경기 36.5%·62.9%", "중도층에서는 민주당 46.8%, 국민의힘 34.3%".
// 집계(scripts/gray-causes.mjs)에서 이런 숫자가 'AI가 다른 칸을 고름·못 고름'에 132개 있었다. AI보다 먼저 돌려 AI에게 묻는 숫자도 줄인다.
import { matchesDisplayedValue } from "../../engine/rules.mjs";
import { cellNamedIn, columnForms, rowForms, segments, squeeze } from "./numbers.mjs";

const ELIGIBLE = new Set(["unresolved_cell", "ambiguous_cell", "ambiguous_group_list", "ambiguous_question",
  "unresolved_response", "cell_location_unverified", "cell_connection_uncertain",
  // 칸은 찾았지만 어느 조사 문장인지 몰라 회색이 된 숫자(2026-12-22 한길리서치 질문 제목): 아래 unsure 단계의 같은 칸 확인을 똑같이 거친다.
  "poll_scope_uncertain"]);
const TOTAL = /^(?:전체|전체합계|합계|계|총계|소계)$/;
const META_COLUMN = /^(?:비율|사례수|조사완료사례수|가중값적용사례수|가중적용사례수|계|합계|전체)$/;
const bare = s => squeeze(s).replace(/[▣◈■□◆◇●○※*]/g, "");
const bareColumn = s => squeeze(s).replace(/^[+＋]/, "").replace(/(?:\(합\)|%)+$/, "");

function columnSaid(win, title, column, row) {
  const col = bareColumn(column);
  if (cellNamedIn(win, title, col, row).columnNamed) return true;
  if (/^(?:잘하고있다|잘한다|잘함|긍정(?:평가)?)$/.test(col)) return /긍정|잘하고있|잘한다/.test(win);
  if (/^(?:잘못하고있다|잘못한다|잘못함|부정(?:평가)?)$/.test(col)) return /부정|잘못하고있|잘못한다/.test(win);
  return false;
}
// 숫자 앞에 나온 칸 이름의 끝 위치(같은 뜻 말: 긍정·부정 칸은 '긍정·부정·잘하고 있·잘못하고 있').
function columnFormsPlus(column) {
  const col = bareColumn(column), forms = [...columnForms(col)];
  if (/^(?:잘하고있다|잘한다|잘함|긍정(?:평가)?)$/.test(col)) forms.push("긍정", "잘하고있", "잘한다");
  if (/^(?:잘못하고있다|잘못한다|잘못함|부정(?:평가)?)$/.test(col)) forms.push("부정", "잘못하고있", "잘못한다");
  return forms;
}
// skip: 칸 이름 글자가 차지한 자리들([시작, 끝]). 그 안에 든 줄 이름("기타 정당"의 '기타')은 줄로 보지 않는다.
const lastAt = (text, forms, skip = []) => {
  let best = -1;
  const inside = (i, end) => skip.some(([a, b]) => i >= a && end <= b);
  for (const form of forms) {
    if (form.length < 2) continue;
    let i = text.lastIndexOf(form);
    while (i >= 0 && inside(i, i + form.length)) i = i > 0 ? text.lastIndexOf(form, i - 1) : -1;
    if (i >= 0) best = Math.max(best, i + form.length);
  }
  return best;
};

export function greenNamedCells(findings, statistics, articleText) {
  const stats = { checked: 0, green: 0 };
  const cells = (statistics?.table_values || []).filter(c => c.unit === "%" && c.rect && Number.isFinite(Number(c.value)));
  if (!cells.length || !articleText) return stats;
  const sentences = segments(articleText);
  const tables = new Map();
  for (const c of cells) {
    const key = c.table_id || `${c.page}:${c.table_title}`;
    if (!tables.has(key)) tables.set(key, { title: c.table_title || "", cells: [] });
    tables.get(key).cells.push(c);
  }
  for (const t of tables.values()) {
    t.rows = [...new Set(t.cells.map(c => c.row_label || c.row))];
    t.columns = [...new Set(t.cells.map(c => c.column_label || c.column))];
  }
  // 여러 조사 기사에서 어느 조사 문장인지 모르는 숫자(제목·첫 문장, 두 조사 이름이 함께 나온 문장, 2026-12-17 회색 4단계):
  // 이 규칙으로 찾은 칸이 이번 조사 문장에서 이미 초록으로 확인된 바로 그 칸이고 값도 같을 때만 초록 — 이번 조사 사실을 되풀이한 것.
  // ("李대통령 긍정평가 29.4% 첫 20%대" 제목 ↔ 본문 "조원씨앤아이 … 긍정평가가 29.4%"). 다른 조사 문장(other)은 보지 않는다.
  const cellId = c => `${c.page}|${(c.rect || []).join(",")}`;
  const greensOf = () => new Set(findings.filter(f => f.status === "충족·일치" && (!f.scope || f.scope === "own") && f.pdf?.role === "statistics" && f.pdf.rect && f.article)
    .map(f => `${cellId(f.pdf)}|${parseFloat(f.article.quote)}`));
  // 이번 조사 문장을 먼저 보고(여기서 새로 초록이 된 칸도 쓰도록), 그다음 어느 조사인지 모르는 문장을 본다.
  let ownGreen = new Set();
  for (const pass of ["own", "unsure"]) {
  if (pass === "unsure") ownGreen = greensOf();
  for (const f of findings) {
    if (!f.id?.startsWith("number-") || f.status !== "추가 확인 필요" || !f.article || f.outsidePdf) continue;
    const unsure = Boolean(f.scope && f.scope !== "own");
    if ((pass === "unsure") !== unsure || f.scope === "other") continue;
    if (!ELIGIBLE.has(f.comparisonReason) || !/^\d+(?:\.\d+)?%$/.test(f.article.quote || "")) continue;
    const at = sentences.findIndex(s => f.article.start >= s.start && f.article.start < s.end);
    if (at < 0) continue;
    stats.checked++;
    const value = parseFloat(f.article.quote);
    // 100%는 "합계는 100%와 다를 수 있음" 같은 안내 문구거나 합계 칸이라 이 규칙으로 보지 않는다.
    if (value >= 100) continue;
    const prefix = squeeze(articleText.slice(sentences[at].start, f.article.start));
    const win = squeeze(articleText.slice(sentences[Math.max(0, at - 1)].start, sentences[at].end));
    const found = [], tableOf = new Map();
    for (const t of tables.values()) {
      // 칸 이름으로 쓴 자리에서 끝나는 줄 이름은 줄로 보지 않는다("민주당 46.8%, 국민의힘 34.3%": 정당은 칸, 줄은 '중도층').
      const columnSpans = [];
      for (const col of t.columns) for (const form of columnForms(bareColumn(col))) {
        if (form.length < 2) continue;
        for (let i = prefix.indexOf(form); i >= 0; i = prefix.indexOf(form, i + 1)) columnSpans.push([i, i + form.length]);
      }
      let nearest = null, nearestEnd = -1;
      for (const row of t.rows) {
        if (TOTAL.test(bare(row))) continue;
        const end = lastAt(prefix, [...rowForms(bare(row)).forms], columnSpans);
        if (end > nearestEnd) { nearest = row; nearestEnd = end; }
      }
      const rowOk = c => nearest ? (c.row_label || c.row) === nearest : TOTAL.test(bare(c.row_label || c.row));
      // 칸: 숫자 앞에 가장 가까이 나온 응답 이름. '부정'이 '긍정·부정'처럼 더 긴 이름의 끝이면 긴 쪽이 이긴다.
      let column = null, columnEnd = -1;
      for (const col of t.columns) {
        if (META_COLUMN.test(bareColumn(col))) continue;
        const end = lastAt(prefix, columnFormsPlus(col));
        if (end > columnEnd) { column = col; columnEnd = end; }
      }
      // "더불어민주당 지지층의 긍정 평가는 … ARS 82.1%"(2026-12-22 담당자 17418 톱스타뉴스): '지지층'이 붙은 정당 이름은 응답(칸)이 아니라
      // 집단(줄)이다. 그 이름을 칸으로 고른 표(정당 지지도)는 이 숫자의 표가 아니다.
      if (column && /^(?:지지층|지지자)/.test(prefix.slice(columnEnd))) continue;
      if (!column) {
        const said = t.columns.filter(col => !META_COLUMN.test(bareColumn(col)) && columnSaid(win, t.title, col, nearest ? bare(nearest) : "전체"));
        if (said.length !== 1) continue;
        column = said[0];
      }
      for (const c of t.cells) if (rowOk(c) && (c.column_label || c.column) === column) { found.push(c); tableOf.set(c, t); }
    }
    // ③ 값: 가리킨 칸(여러 표면 표마다 하나)의 값이 모두 같고 기사 값과 정확히 같아야 한다. 같은 줄·칸 이름의 칸이 여러 표에
    //    있고 값이 다르면(문항마다 있는 '40대 / 잘못함') 어느 표인지 모르므로 둔다 — 값이 우연히 맞는 표를 고르지 않는다.
    let values = new Set(found.map(c => Number(c.value)));
    // 같은 이름 칸('모름')이 여러 표에 있고 값이 다르면, 이 문장·앞 문장에 그 표의 다른 응답 이름이 나온 표만 남긴다
    // ("‘적합하다’ 19.7%를 압도했다. ‘모름’ 4.5%다."(2026-12-17 17409) — 적합·부적합이 나온 장관 적합도 표만).
    // 표마다 고른 칸 이름이 같을 때만 좁힌다(갤럽 17392 "무당(無黨)층(26%:52%) … 중도층도 … (38%:50%)": 표마다 다른 칸 — 정당 표 '무당층' 38%와
    // 직무 평가 표 '잘못하고있다' 50% — 이 골라져, 좁히면 값이 우연히 같은 정당 표 칸을 고르게 된다).
    if (values.size > 1 && new Set(found.map(c => bareColumn(c.column_label || c.column))).size === 1) {
      // 다른 응답 이름이 가장 많이 나온 표(들)만. "부적합 … 반대 의견 … ‘적합하다’"는 적합·부적합 2개(장관 적합도) > 반대 1개(촉법소년 찬반).
      const otherNamed = c => { const t = tableOf.get(c), own = c.column_label || c.column;
        return t.columns.filter(col => col !== own && !META_COLUMN.test(bareColumn(col)) && !/^(?:모름|무응답|잘모름|기타|없음)/.test(bareColumn(col))
          && columnFormsPlus(col).some(form => form.length >= 2 && win.includes(form))).length; };
      const best = Math.max(...found.map(otherNamed));
      const narrowed = best > 0 ? found.filter(c => otherNamed(c) === best) : [];
      if (narrowed.length && new Set(narrowed.map(c => tableOf.get(c))).size < new Set(found.map(c => tableOf.get(c))).size) {
        found.splice(0, found.length, ...narrowed);
        values = new Set(found.map(c => Number(c.value)));
      }
    }
    if (values.size !== 1 || !matchesDisplayedValue([...values][0], value, null)) continue;
    const cell = found.find(c => c.source !== "ai_page") || found[0];
    if (unsure && !found.some(c => ownGreen.has(`${cellId(c)}|${value}`))) continue;
    const row = cell.row_label || cell.row, column = cell.column_label || cell.column;
    if (unsure) f.scope = "own";
    Object.assign(f, {
      status: "충족·일치", namedCell: true, expected: cell.raw, difference: 0, comparisonReason: undefined, ruleDetail: f.detail,
      pdf: { role: "statistics", page: cell.page, rect: cell.rect, quote: cell.raw, method: "text", table: cell.table_title, tableId: cell.table_id, row, column },
      detail: `기사 ${f.article.quote} ↔ 결과통계표 ${cell.table_title || "표"} / ${row} / ${column}, ${cell.page}쪽 ${cell.raw} — 일치. 숫자 바로 앞의 줄 이름('${row}')과 문장의 응답 이름('${column}')으로 칸을 찾았고, 값이 정확히 같은 칸은 이것 하나뿐입니다.${unsure ? " 여러 조사를 다룬 기사에서 어느 조사 문장인지 분명하지 않지만, 이번 조사 문장에서 이미 확인된 같은 칸·같은 값이라 이번 조사 숫자로 봤습니다." : ""}`,
    });
    stats.green++;
  }
  }
  return stats;
}
