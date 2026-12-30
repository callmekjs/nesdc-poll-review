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
import { greenBatteryItems } from "./battery.mjs";
import { greenSampleCounts } from "./samplecount.mjs";
import { greenEachLists } from "./eachlist.mjs";
import { greenGroupPairs } from "./grouppairs.mjs";
import { cellNamedIn, columnForms, joinForms, rowForms, segments, squeeze } from "./numbers.mjs";

const ELIGIBLE = new Set(["unresolved_cell", "ambiguous_cell", "ambiguous_group_list", "ambiguous_question",
  "unresolved_response", "cell_location_unverified", "cell_connection_uncertain",
  // 칸은 찾았지만 어느 조사 문장인지 몰라 회색이 된 숫자(2026-12-22 한길리서치 질문 제목): 아래 unsure 단계의 같은 칸 확인을 똑같이 거친다.
  "poll_scope_uncertain"]);
const TOTAL = /^(?:전체|전체합계|합계|계|총계|소계)$/;
const META_COLUMN = /^(?:비율|사례수|조사완료사례수|가중값적용사례수|가중적용사례수|계|합계|전체)$/;
const bare = s => squeeze(s).replace(/[\u25A0-\u25FF※*]/g, "");
const bareColumn = s => squeeze(s).replace(/^[+＋]/, "").replace(/(?:\(합\)|%)+$/, "");

// 표 제목의 주제 낱말: 띄어쓰기로 나눈 낱말에서 조사·괄호를 떼고, 표를 가리키지 않는 질문 투 낱말은 뺀다(2자 이상).
// '대통령 직무 수행 평가' → 대통령·직무·수행·평가, '선생님께서 지지하시는 당은 …?' → 지지하시는(질문 투) 등은 빠지고 남는 것만.
const STEM_PARTICLE = /(?:으로서의|로서의|에서는|에서|에게|에는|으로|에|의|은|는|이|가|을|를|과|와|로|도)$/;
const STEM_FILLER = /^(?:선생님|귀하|여러분|어떻게|어느|다음|무엇|누구|얼마나|대해|대한|관련|정도|조사|결과|문항|응답|전체|그럼|그렇다면|하십니까|생각하십니까|평가하십니까|지지하십니까|입니까|있습니까|보십니까)/;
export function topicStems(title) {
  const out = new Set();
  for (const word of String(title || "").replace(/\(.*?\)|\[.*?\]/g, " ").split(/[\s·/,]+/)) {
    const whole = squeeze(word).replace(/[?？.]$/, ""), cut = whole.replace(STEM_PARTICLE, ""), stem = cut.length >= 2 ? cut : whole;
    if (stem.length >= 2 && !STEM_FILLER.test(stem) && !/\d/.test(stem)) out.add(stem);
  }
  return [...out];
}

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
  textCache = articleText || null;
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
        // 앞 문장까지 보면 칸 이름이 둘이어도("더불어민주당 후보를 선택한 비율은 … / 30대(52.9%) … 국민의힘 후보가 우세했다"),
        // 이 문장에 나온 칸 이름이 하나뿐이면 그 칸이다(2026-12-29 충청일보 17426·17427).
        const here = said.length > 1 ? said.filter(col => columnSaid(squeeze(articleText.slice(sentences[at].start, sentences[at].end)), t.title, col, nearest ? bare(nearest) : "전체")) : [];
        if (said.length !== 1 && here.length !== 1) continue;
        column = said.length === 1 ? said[0] : here[0];
      }
      for (const c of t.cells) if (rowOk(c) && (c.column_label || c.column) === column) { found.push(c); tableOf.set(c, t); }
    }
    // ③ 값: 가리킨 칸(여러 표면 표마다 하나)의 값이 모두 같고 기사 값과 정확히 같아야 한다. 같은 줄·칸 이름의 칸이 여러 표에
    //    있고 값이 다르면(문항마다 있는 '40대 / 잘못함') 어느 표인지 모르므로 둔다 — 값이 우연히 맞는 표를 고르지 않는다.
    let values = new Set(found.map(c => Number(c.value)));
    // 표마다 고른 칸 이름이 다르면(정당지지도 '국민의힘' ↔ 총선 가상 투표 '국민의힘후보'), 이 문장에 더 길게(구체적으로) 나온 칸 이름의 표만 남긴다
    // ("30대(52.9%) … 국민의힘 후보가 우세했다", 2026-12-29 충청일보). 이름이 2글자 이상 더 길게 맞을 때만.
    if (values.size > 1) {
      const here = squeeze(articleText.slice(sentences[at].start, sentences[at].end));
      const score = c => Math.max(0, ...columnFormsPlus(c.column_label || c.column).filter(form => form.length >= 2 && here.includes(form)).map(form => form.length));
      const best = Math.max(...found.map(score));
      const narrowed = found.filter(c => score(c) === best);
      const second = Math.max(0, ...found.filter(c => score(c) !== best).map(score));
      if (best >= 4 && best - second >= 2 && new Set(narrowed.map(c => Number(c.value))).size === 1) { found.splice(0, found.length, ...narrowed); values = new Set(found.map(c => Number(c.value))); }
    }
    // 같은 줄·칸이 여러 표에 있고 값이 다르면(리서치뷰 17388 '40대 / 더불어민주당': 정당 지지도 표와 '절대 찍고 싶지 않은 정당' 표,
    // 2026-12-30 회색 정리), 이 문장과 앞 세 문장에 주제 낱말이 하나도 안 나온 제목의 표(낱말 2개 이상)는 뺀다. 남은 값이 하나일 때만.
    if (values.size > 1) {
      const wide = squeeze(articleText.slice(sentences[Math.max(0, at - 3)].start, sentences[at].end));
      const unrelated = c => { const stems = topicStems(tableOf.get(c)?.title || "").filter(stem => !/^(?:정당|후보|지지|평가|조사|응답)$/.test(stem));
        return stems.length >= 2 && !stems.some(stem => wide.includes(stem)); };
      const kept = found.filter(c => !unrelated(c));
      if (kept.length && kept.length < found.length && new Set(kept.map(c => Number(c.value))).size === 1) { found.splice(0, found.length, ...kept); values = new Set(found.map(c => Number(c.value))); }
    }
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
    // 같은 줄·칸 이름이 여러 문항 표에 있어 값이 갈리면("연령별로는 40대가 51%로 가장 높았고 … 직무 긍정률이 절반을 넘겼다", 2026-12-23 QA
    // 갤럽 17392), 이 문단(숫자 문장 끝까지)에 표 제목의 주제 낱말이 가장 많이 나온 표만 남긴다. 그래도 값이 하나가 아니면 그대로 둔다.
    if (values.size > 1) {
      const para = squeeze(articleText.slice(sentences.find(s => s.paragraph === sentences[at].paragraph)?.start ?? sentences[at].start, sentences[at].end));
      const score = t => topicStems(t.title).filter(w => para.includes(w)).length;
      const best = Math.max(...found.map(c => score(tableOf.get(c))));
      const narrowed = best > 0 ? found.filter(c => score(tableOf.get(c)) === best) : [];
      if (narrowed.length && new Set(narrowed.map(c => Number(c.value))).size === 1) { found.splice(0, found.length, ...narrowed); values = new Set(found.map(c => Number(c.value))); }
    }
    // 같은 줄·칸 이름이 여러 표(12쪽 국정운영 평가 ↔ 34쪽 12월 통합 국정운영 평가)에 있어 값이 갈리면, 이 문장이나 앞 문장에서
    // 이미 초록으로 확인된 숫자들이 쓴 표만 남긴다("부정평가는 대구·경북(82.3%)에서 가장 높았다. … 서울(66.9%)", 2026-12-29 충청일보 17427).
    if (values.size > 1) {
      const near = new Set(findings.filter(g => g !== f && g.status === "충족·일치" && g.article && (!g.scope || g.scope === "own") && g.pdf?.role === "statistics"
        && g.article.start >= sentences[Math.max(0, at - 1)].start && g.article.start < sentences[at].end).map(g => g.pdf.tableId?.replace(/^table\//, "") || `${g.pdf.page}:${g.pdf.table}`));
      const narrowed = near.size ? found.filter(c => near.has(String(c.table_id || `${c.page}:${c.table_title}`))) : [];
      if (narrowed.length && new Set(narrowed.map(c => Number(c.value))).size === 1) { found.splice(0, found.length, ...narrowed); values = new Set(found.map(c => Number(c.value))); }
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
  stats.joint = greenJointLists(findings, [...tables.values()], sentences, articleText);
  stats.breakdown = greenAfterBreakdown(findings, cells, sentences, articleText, cellId);
  stats.neighbor = greenNeighbors(findings, cells, sentences, cellId);
  stats.battery = greenBatteryItems(findings, cells, sentences, articleText); // 묶음 문항 표(lib/battery.mjs, 2026-12-30)
  stats.each = greenEachLists(findings, [...tables.values()], sentences, articleText); // '각각' 순서 짝(lib/eachlist.mjs, 2026-12-30)
  stats.pairs = greenGroupPairs(findings, [...tables.values()], sentences, articleText, statistics?.table_values || []); // 집단별 응답 짝 나열(lib/grouppairs.mjs, 2026-12-30)
  stats.samples = greenSampleCounts(findings, statistics?.table_values, articleText); // 집단 사람 수(lib/samplecount.mjs, 2026-12-30)
  return stats;
}

// 함께 맞는 나열(2026-12-22 밤 실제 검토 12-21~22, "한 문장에 하나는 읽고 하나는 못 읽어" 2단계).
//  ▲ 나열: "권역별 ▲서울 잘함 33.1%(-3.4%p) 못함 62.7%(+3.7%p) ▲경기인천 잘함 30.1%(…) 못함 66.7%(…)" — ▲ 한 토막마다 줄 이름 하나와
//          응답 이름·숫자 짝 둘 이상. 규칙은 하나도 못 읽고 AI가 일부만 맞혀 섞였다.
//  이름 나열: "오세훈21%·한동훈15.3%·장동혁12.9%·김민석10%" — 같은 이름이 여러 표에 있어 표를 못 정했지만 넷이 모두 맞는 표는 하나.
// 한 토막(▲ 없으면 한 문장)의 '응답 이름 + 숫자' 짝이 한 표 한 줄에서 모두 정확히 맞고(이름이 나온 칸의 값이 다르면 그 줄은 탈락),
// 그런 (표, 줄)이 딱 하나일 때만 맞은 회색 숫자를 초록으로 한다. ▲ 토막은 둘 이상, 이름 나열은 셋 이상 맞아야 한다. 빨강은 만들지 않는다.
const POSITIVE_WORD = /잘함|잘한다|잘하고\s*있|긍정/, NEGATIVE_WORD = /못함|잘못한다|잘못하고\s*있|부정/;
const isPositiveColumn = col => /^(?:긍정(?:평가)?|잘함|잘한다|잘하고있다|잘하는편)(?:\(.*\))?$/.test(bareColumn(col).replace(/\(\d\+\d\)$/, ""));
const isNegativeColumn = col => /^(?:부정(?:평가)?|못함|잘못함|잘못한다|잘못하고있다|잘못하는편)(?:\(.*\))?$/.test(bareColumn(col).replace(/\(\d\+\d\)$/, ""));
// 지역 줄 '인천/경기' ↔ 기사 '경기인천'·'경기·인천'처럼 빗금으로 나눈 두 이름의 순서를 바꾼 말도 같은 줄로 본다.
function rowFormsPlus(row) {
  const forms = [...rowForms(row).forms];
  const parts = row.split(/[\/·ㆍ,]/).map(s => s.trim()).filter(Boolean);
  if (parts.length === 2) for (const sep of ["", "·", "/"]) forms.push(parts[1] + sep + parts[0], parts[0] + sep + parts[1]);
  return forms;
}
// 괄호로 세부를 적은 뒤 합계(2026-12-22 실제 검토 17411 미디어토마토): "긍정 평가('매우 잘하고 있다' 18.9%, '대체로 잘하고 있다' 12.0%)는 31.0%".
// 괄호 속 숫자가 이미 한 표의 한 줄로 확인됐으면, 그 줄에서 괄호 바로 앞 이름(긍정 평가)의 칸 값이 기사 값과 정확히 같은 칸이 하나일 때만 초록.
// (괄호 속 칸 이름이 숫자에 더 가까워 '대체로 잘하고 있다' 칸과 비교하던 것)
function greenAfterBreakdown(findings, cells, sentences, articleText, cellId) {
  let n = 0;
  for (const f of findings) {
    if (!f.id?.startsWith("number-") || f.status !== "추가 확인 필요" || !ELIGIBLE.has(f.comparisonReason) || !f.article || f.outsidePdf
      || (f.scope && f.scope !== "own") || !/^\d+(?:\.\d+)?%$/.test(f.article.quote || "")) continue;
    const s = sentences.find(x => f.article.start >= x.start && f.article.start < x.end);
    if (!s) continue;
    const before = articleText.slice(s.start, f.article.start);
    const m = /([가-힣A-Za-z][가-힣A-Za-z\s]{1,12}?)\s*\(([^()]{4,120})\)\s*(?:은|는|이|가|도)?\s*(?:모두|합쳐|합계)?\s*$/.exec(before);
    if (!m) continue;
    const open = s.start + m.index + m[0].indexOf("("), close = s.start + m.index + m[0].lastIndexOf(")");
    const inner = findings.filter(g => g !== f && g.status === "충족·일치" && g.article && g.article.start > open && g.article.start < close
      && g.pdf?.role === "statistics" && g.pdf.rect);
    if (!inner.length) continue;
    const homes = new Set(inner.map(g => { const c = cells.find(x => cellId(x) === cellId(g.pdf)); return c ? `${c.table_id || c.page + ":" + c.table_title}|${c.row_label || c.row}` : "?"; }));
    if (homes.size !== 1 || homes.has("?")) continue;
    const [home] = homes;
    const label = squeeze(m[1]);
    const value = parseFloat(f.article.quote);
    const named = cells.filter(c => `${c.table_id || c.page + ":" + c.table_title}|${c.row_label || c.row}` === home && !META_COLUMN.test(bareColumn(c.column_label || c.column)))
      .filter(c => { const col = c.column_label || c.column;
        return columnFormsPlus(col).some(form => form.length >= 2 && label.endsWith(form))
          || (isPositiveColumn(col) && /긍정|잘하고있|잘한다/.test(label)) || (isNegativeColumn(col) && /부정|잘못하고있|잘못한다/.test(label)); });
    const exact = named.filter(c => matchesDisplayedValue(Number(c.value), value, null));
    if (exact.length !== 1 || named.length > 2) continue;
    const cell = exact[0], row = cell.row_label || cell.row, column = cell.column_label || cell.column;
    Object.assign(f, {
      status: "충족·일치", namedCell: true, expected: cell.raw, difference: 0, comparisonReason: undefined, ruleDetail: f.detail,
      pdf: { role: "statistics", page: cell.page, rect: cell.rect, quote: cell.raw, method: "text", table: cell.table_title, tableId: cell.table_id, row, column },
      detail: `기사 ${f.article.quote} ↔ 결과통계표 ${cell.table_title || "표"} / ${row} / ${column}, ${cell.page}쪽 ${cell.raw} — 일치. 괄호 속 세부 숫자(${inner.map(g => g.article.quote).join("·")})가 확인된 같은 줄에서, 괄호 앞 이름('${m[1].trim().split(/\s+/).slice(-2).join(" ")}')의 칸 값이 같습니다.`,
    });
    n++;
  }
  return n;
}
function greenJointLists(findings, tables, sentences, articleText) {
  let n = 0;
  const pct = f => f.id?.startsWith("number-") && f.article && /^\d+(?:\.\d+)?%$/.test(f.article.quote || "") && !f.outsidePdf && !f.changeKind
    && (!f.scope || f.scope === "own") && f.status !== "비해당";
  for (const s of sentences) {
    const items = findings.filter(f => pct(f) && f.article.start >= s.start && f.article.start < s.end).sort((a, b) => a.article.start - b.article.start);
    if (items.length < 2 || !items.some(f => f.status === "추가 확인 필요" && ELIGIBLE.has(f.comparisonReason))) continue;
    const text = articleText.slice(s.start, s.end);
    const marks = [...text.matchAll(/▲/g)].map(m => s.start + m.index);
    const units = marks.length >= 2 ? marks.map((m, i) => [m, marks[i + 1] ?? s.end]) : [[s.start, s.end]];
    for (const [from, to] of units) {
      const its = items.filter(f => f.article.start >= from && f.article.start < to);
      const triangle = marks.length >= 2;
      if (its.length < (triangle ? 2 : 3)) continue;
      // 숫자마다 이름 글자: 앞 숫자(또는 토막 처음) 뒤부터 이 숫자 앞까지, 괄호 속(증감·사람 수)과 따옴표는 뺀다.
      const labels = its.map((f, i) => squeeze(articleText.slice(i ? its[i - 1].article.end : from, f.article.start)
        .replace(/\([^()]*\)/g, " ").replace(/[‘’'“”"▲]/g, "")));
      const head = triangle ? labels[0] : squeeze(articleText.slice(s.start, its[0].article.start).replace(/[‘’'“”"]/g, ""));
      const fits = [];
      for (const t of tables) {
        // 줄: 토막 머리(첫 숫자 앞)에 나온 이 표의 줄 이름. ▲ 토막은 꼭 있어야 하고, 이름 나열은 없으면 전체 줄.
        let row = null, rowEnd = -1;
        for (const r of t.rows) {
          if (TOTAL.test(bare(r))) continue;
          const forms = rowFormsPlus(String(r).replace(/[\u25A0-\u25FF※*]/g, "").trim()).filter(form => form.length >= 2);
          // ▲ 토막의 줄 이름은 ▲ 바로 뒤에 온다("▲서울 잘함 33.1%": 결과표에 '잘함' 줄(국정 긍정 응답자)이 따로 있어도 줄은 '서울').
          const end = triangle ? Math.max(-1, ...forms.filter(form => head.startsWith(form)).map(form => form.length)) : lastAt(head, forms);
          if (end > rowEnd) { row = r; rowEnd = end; }
        }
        // 이름 나열의 첫 이름이 줄 이름이기도 하면("이어 조국혁신당 7.6%, 개혁신당 4.0%": 지지정당별 줄 '조국혁신당') 줄이 아니라 칸이다.
        if (!triangle && row && t.columns.some(col => columnForms(bareColumn(col)).some(form => form.length >= 2 && head.endsWith(form)))) row = null;
        if (triangle && !row) continue;
        if (!triangle && row) continue; // 이름 나열은 집단 줄 이름이 끼면 보지 않는다(줄 이름·칸 이름 헷갈림 막기)
        const rowCells = t.cells.filter(c => row ? (c.row_label || c.row) === row : TOTAL.test(bare(c.row_label || c.row)));
        if (!rowCells.length) continue;
        const columns = [...new Set(rowCells.map(c => c.column_label || c.column))].filter(col => !META_COLUMN.test(bareColumn(col)));
        let ok = true; const hits = [];
        its.forEach((f, i) => {
          if (!ok) return;
          const label = triangle && i === 0 ? labels[0].slice(Math.max(0, rowEnd)) : labels[i];
          // 이 숫자의 칸: 이름 글자 끝에 가장 가까이 나온 이 줄의 응답 이름(잘함·못함은 긍정·부정 칸).
          let column = null, end = -1, span = 0;
          for (const col of columns) {
            const forms = columnFormsPlus(col).filter(form => form.length >= 2);
            let e = lastAt(label, forms);
            // 같은 자리에서 끝나면 더 긴 이름이 이긴다("개혁신당 4.0%"의 '혁신당'은 조국혁신당이 아니다).
            const len = e < 0 ? 0 : Math.max(...forms.filter(form => label.lastIndexOf(form) >= 0 && label.lastIndexOf(form) + form.length === e).map(form => form.length), 0);
            if (e < 0 && isPositiveColumn(col) && POSITIVE_WORD.test(label)) e = label.search(POSITIVE_WORD) + 2;
            if (e < 0 && isNegativeColumn(col) && NEGATIVE_WORD.test(label)) e = label.search(NEGATIVE_WORD) + 2;
            // "'기타' 1.9%" ↔ 칸 '그외다른정당'·'기타정당'(2026-12-22 17418): 숫자 바로 앞 이름이 '기타'일 때만.
            if (e < 0 && /기타(?:\s*(?:정당|인물|후보))?(?:은|는|이|가)?$/.test(label) && /^(?:그\s*외|기타)/.test(bareColumn(col))) e = label.length;
            if (e > end || (e === end && e >= 0 && len > span)) { column = col; end = e; span = len; }
          }
          if (!column) return;
          const cs = rowCells.filter(c => (c.column_label || c.column) === column);
          const v = parseFloat(f.article.quote);
          const same = cs.filter(c => matchesDisplayedValue(Number(c.value), v, null));
          if (!same.length) { ok = false; return; } // 이름이 나온 칸 값이 다르면 이 줄이 아니다
          if (new Set(same.map(c => Number(c.value))).size !== 1) { ok = false; return; }
          hits.push({ f, cell: same[0] });
        });
        if (ok && hits.length >= (triangle ? 2 : 3) && hits.length >= its.length - (triangle ? 0 : 1)) {
          fits.push({ t, row, hits, sig: hits.map(h => `${h.f.article.start}:${h.cell.value}`).join("|") });
        }
      }
      // 같은 값으로 다시 찍힌 표(쪽 넘어 반복)는 하나로 본다.
      const sigs = new Set(fits.map(x => `${x.row || "전체"}|${x.sig}`));
      if (sigs.size !== 1) continue;
      const fit = fits[0];
      for (const { f, cell } of fit.hits) {
        if (f.status !== "추가 확인 필요" || !ELIGIBLE.has(f.comparisonReason)) continue;
        const row = cell.row_label || cell.row, column = cell.column_label || cell.column;
        Object.assign(f, {
          status: "충족·일치", namedCell: true, jointList: true, expected: cell.raw, difference: 0, comparisonReason: undefined, ruleDetail: f.detail,
          pdf: { role: "statistics", page: cell.page, rect: cell.rect, quote: cell.raw, method: "text", table: cell.table_title, tableId: cell.table_id, row, column },
          detail: `기사 ${f.article.quote} ↔ 결과통계표 ${cell.table_title || "표"} / ${row} / ${column}, ${cell.page}쪽 ${cell.raw} — 일치. `
            + `같은 ${triangle ? "▲ 토막" : "문장"}의 이름·숫자 ${fit.hits.length}개가 이 표 '${row}' 줄에서 모두 정확히 맞고, 그런 줄은 이 줄 하나뿐입니다.`,
        });
        n++;
      }
    }
  }
  return n;
}

// 짝 숫자(2026-12-22 담당자 "한 문장에 하나는 제대로 읽고 하나는 못 읽어"): "서울(긍정 32.7% vs 부정 65.7%)과 경기·인천(30.7% vs 65.9%)",
// "무당층(26%:52%)", "30대(21%·30%)"처럼 이름 없이 짝으로 붙은 숫자는, 바로 옆 숫자가 이미 초록으로 확인한 칸과 같은 표·같은 줄에서
// 기사 값과 정확히 같은 칸이 딱 하나일 때만 초록으로 한다(옆 칸 자신은 제외). 빨강은 만들지 않는다.
// 저장 기사 점검에서 같은 문장 안 초록·회색 섞인 회색 276개 가운데 가장 많은 모양이었다.
// 짝 사이에 뒤 칸 이름이 끼는 꼴("지원론 3.5% vs 심판론 90.3%"): 짝 표시 + 한글 낱말 하나(6글자까지). 짝 줄 확인(②)에서만 쓴다 —
// 두 값이 한 줄에 함께 있고 그 줄 이름·칸 이름이 문장에 나와야 하므로 낱말 하나 끼는 것은 위험하지 않다.
const PAIR_NAMED_GAP = /^[\s)）\]’”'"]*(?:vs\.?|대|:|：|·|ㆍ|,|-|–|\/)\s*[‘“'"]?[가-힣]{1,6}[’”'"]?\s*(?:은|는|이|가)?[\s(（\[‘“'"]*$/i;
const NEIGHBOR_GAP = /^[\s)）\]’”'"]*(?:vs\.?|대|:|：|·|ㆍ|,|-|–|\/|와|과|및|그리고|,\s*부정|,\s*긍정)?[\s(（\[‘“'"]*$/i;
function greenNeighbors(findings, cells, sentences, cellId) {
  let n = 0;
  const byId = new Map(cells.map(c => [cellId(c), c]));
  const keyOf = c => c.table_id || `${c.page}:${c.table_title}`;
  const greens = findings.filter(f => f.status === "충족·일치" && f.article && (!f.scope || f.scope === "own") && f.pdf?.role === "statistics" && f.pdf.rect);
  for (const f of findings) {
    // 어느 조사 문장인지 모르는 숫자(제목 "김어준 여론조사 '꽃', 李지지율 34.2%", 2026-12-29 담당자 의견 17427 충청일보)는 대통령 지지율 칸(⓪)만 보고,
    // 그 칸이 이번 조사 문장에서 이미 초록으로 확인된 바로 그 칸·같은 값일 때만 초록(본문 사실을 되풀이한 제목).
    const unsure = Boolean(f.scope && f.scope !== "own");
    if (!f.id?.startsWith("number-") || f.status !== "추가 확인 필요" || !f.article || f.outsidePdf || f.scope === "other") continue;
    if (!ELIGIBLE.has(f.comparisonReason) || !/^\d+(?:\.\d+)?%$/.test(f.article.quote || "")) continue;
    const s = sentences.find(x => f.article.start >= x.start && f.article.start < x.end);
    if (!s) continue;
    if (unsure) {
      const approval = approvalCell(f, s);
      // 쪽을 넘어 다시 찍힌 같은 표(12·13쪽)는 같은 칸이 둘이라, 이미 초록이 된 쪽의 칸을 쓴다.
      const same = approval && approval.cells.find(c => greens.some(g => cellId(g.pdf) === cellId(c) && parseFloat(g.article.quote) === parseFloat(f.article.quote)));
      if (same) {
        greenAt(f, same, `${approval.why} 어느 조사 문장인지는 분명하지 않지만, 이번 조사 문장에서 같은 칸·같은 값이 이미 확인되어 같은 사실을 되풀이한 것으로 보았습니다.`);
        f.scope = "own";
        n++;
      }
      continue;
    }
    // 바로 앞이나 뒤에 붙은 숫자(사이에 짝 표시 'vs·:·쉼표·가운뎃점'과 괄호만)
    const near = greens.filter(g => g.article.start >= s.start && g.article.start < s.end).find(g => {
      const [a, b] = g.article.start < f.article.start ? [g.article.end, f.article.start] : [f.article.end, g.article.start];
      return b - a <= 14 && NEIGHBOR_GAP.test(text(findings, a, b));
    });
    const nc = near && byId.get(cellId(near.pdf));
    // ② 짝 두 값이 한 줄에 함께 있는 표 줄(줄 이름이 이 문장의 숫자 앞에 나옴)이 딱 하나면 그 줄. "무당층은 긍·부정이 26% 대 52%"의 26%가
    //    값이 우연히 같은 정당 지지도 표(전체/무당층 26%)로 초록이 되어 ①로는 52%를 못 찾던 경우(17392 갤럽).
    // ⓪ "李 지지율 35.3%"·"이 대통령 국정지지도 43%"·"(대통령 …) 부정평가 61.5%": 대통령 국정 평가 표 / 전체 / 긍정·부정 칸.
    const approval = approvalCell(f, s);
    if (approval) { greenAt(f, approval.cell, approval.why); n++; continue; }
    const pairCell = pairRowCell(f, s);
    if (pairCell) {
      const { cell, mate, mateCell } = pairCell;
      greenAt(f, cell, `짝 숫자 ${mate.article.quote}와 함께 같은 줄('${cell.row_label || cell.row}')에 있는 칸입니다(그 줄 이름이 문장에 나옴).`);
      // 짝이 값만 우연히 같은 다른 표 칸으로 초록이었으면(정당 지지도 '전체/무당층 26%') 짝이 함께 있는 이 줄의 칸으로 옮긴다.
      if (mateCell && (mate.status !== "충족·일치" || mate.pdf?.tableId?.replace(/^table\//, "") !== String(mateCell.table_id || ""))) {
        if (mate.status !== "충족·일치" && !(ELIGIBLE.has(mate.comparisonReason))) { n++; continue; }
        greenAt(mate, mateCell, `짝 숫자 ${f.article.quote}와 함께 같은 줄('${mateCell.row_label || mateCell.row}')에 있는 칸입니다(그 줄 이름이 문장에 나옴).`);
      }
      n++; continue;
    }
    // ③ 나열(2026-12-22): "조국 9.9%, 국민의힘 이진숙 의원 5.8%, 정청래 5.7%"처럼 같은 문장의 다른 항목들이 이미 한 표의 한 줄로 확인됐으면,
    //    그 줄에서 이 숫자 바로 앞(앞 숫자 뒤부터)에 이름이 나온 칸의 값이 기사 값과 정확히 같을 때만 초록. ('국민의힘'을 집단 줄로 잘못 읽던 경우)
    const listCell = listRowCell(f, s) || listTableCell(f, s) || listColumnCell(f, s);
    if (listCell) { greenAt(f, listCell.cell, listCell.why || `같은 문장의 다른 항목(${listCell.peers})이 확인된 같은 표 '${listCell.cell.row_label || listCell.cell.row}' 줄에서, 숫자 바로 앞 이름의 칸 값이 같습니다.`); n++; continue; }
    if (!nc) continue;
    const value = parseFloat(f.article.quote);
    const same = cells.filter(c => keyOf(c) === keyOf(nc) && (c.row_label || c.row) === (nc.row_label || nc.row) && cellId(c) !== cellId(nc)
      && matchesDisplayedValue(Number(c.value), value, null));
    const distinct = new Map(same.map(c => [`${c.column_label || c.column}|${c.value}`, c]));
    if (distinct.size !== 1) continue;
    const cell = [...distinct.values()][0];
    greenAt(f, cell, `바로 옆 숫자 ${near.article.quote}가 같은 표의 '${cell.row_label || cell.row}' 줄로 확인됐고, 그 줄에서 값이 정확히 같은 칸이 이 칸 하나뿐입니다.`);
    n++;
  }
  return n;

  function greenAt(f, cell, why) {
    const row = cell.row_label || cell.row, column = cell.column_label || cell.column;
    Object.assign(f, {
      status: "충족·일치", neighborCell: true, expected: cell.raw, difference: 0, comparisonReason: undefined, ruleDetail: f.detail,
      pdf: { role: "statistics", page: cell.page, rect: cell.rect, quote: cell.raw, method: "text", table: cell.table_title, tableId: cell.table_id, row, column },
      detail: `기사 ${f.article.quote} ↔ 결과통계표 ${cell.table_title || "표"} / ${row} / ${column}, ${cell.page}쪽 ${cell.raw} — 일치. ${why}`,
    });
  }
  // f와 짝으로 붙은 숫자(앞이나 뒤, 사이에 짝 표시만) 하나를 찾아, 두 값이 모두 있는 (표, 줄)을 고른다.
  function pairRowCell(f, s) {
    const all = findings.filter(g => g !== f && g.article && /^\d+(?:\.\d+)?%$/.test(g.article.quote || "") && g.article.start >= s.start && g.article.start < s.end && !g.outsidePdf && (!g.scope || g.scope === "own"));
    const gapOf = g => g.article.start < f.article.start ? [g.article.end, f.article.start] : [f.article.end, g.article.start];
    const mate = all.find(g => { const [a, b] = gapOf(g);
      return b > a - 1 && b - a <= 16 && (NEIGHBOR_GAP.test(text(findings, a, b)) || PAIR_NAMED_GAP.test(text(findings, a, b))); });
    if (!mate) return null;
    // 짝 사이에 낱말이 끼었으면(PAIR_NAMED_GAP) 그 낱말은 뒤 숫자의 칸 이름이어야 한다("지원론 3.5% vs 심판론 90.3%").
    // 다른 낱말이 끼면 짝이 아닐 수 있다(12-22 '기타 2.6%'→추미애 칸, '중도보수(13%)'→한동훈 칸 틀린 초록).
    const gapText = text(findings, ...gapOf(mate));
    const gapWord = NEIGHBOR_GAP.test(gapText) ? "" : bare((gapText.match(/[가-힣]{1,6}/) || [""])[0]);
    const laterIsF = f.article.start > mate.article.start;
    const v = parseFloat(f.article.quote), w = parseFloat(mate.article.quote);
    // "무당(無黨)층"처럼 한자를 괄호로 덧붙인 이름은 한자를 떼고 본다.
    const prefix = squeeze(text(findings, s.start, Math.min(f.article.start, mate.article.start)).replace(/\([\u4e00-\u9fff]+\)/g, ""));
    const at = sentences.indexOf(s);
    const win = squeeze(text(findings, sentences[Math.max(0, at - 1)].start, s.end).replace(/\([\u4e00-\u9fff]+\)/g, ""));
    const hits = new Map();
    for (const [key, rowCells] of rowsOf()) {
      const mine = rowCells.filter(c => matchesDisplayedValue(Number(c.value), v, null));
      const theirs = rowCells.filter(c => matchesDisplayedValue(Number(c.value), w, null));
      if (mine.length !== 1 || !theirs.length || theirs.every(c => c === mine[0])) continue;
      const row = String(mine[0].row_label || mine[0].row || "");
      if (TOTAL.test(bare(row))) continue; // 전체 줄은 우연히 맞기 쉬워 쓰지 않는다
      if (/\d/.test(row)  && !/\d{2}\s*(?:대|세)/.test(row)) continue; // "58%" 같은 숫자 줄 이름(추이표)은 줄이 아니다. '20대·70세 이상'은 된다
      // 두 칸 가운데 하나의 응답 이름(같은 뜻 '긍정·부정' 포함)이 이 문장이나 앞 문장에 나와야 한다("정당 지지율이 각각 35%, 26%"가
      // 경제 전망 표 '서울' 줄의 '대체로 나쁘다 35·좋다 26'에 우연히 맞던 것 막기).
      const other = theirs.find(c => c !== mine[0]);
      if (gapWord) {
        const later = laterIsF ? mine[0] : (theirs.length === 1 ? theirs[0] : null);
        const col = later ? bare(String(later.column_label || later.column || "")) : "";
        if (!col || !(col === gapWord || (gapWord.length >= 2 && col.includes(gapWord)) || (col.length >= 2 && gapWord.includes(col)))) continue;
      }
      if (![mine[0], other].some(c => c && columnSaid(win, mine[0].table_title || "", c.column_label || c.column, bare(row)))) continue;
      if (lastAt(prefix, [...rowForms(bare(row)).forms]) < 0) continue;
      hits.set(key, { cell: mine[0], mate, mateCell: theirs.length === 1 && theirs[0] !== mine[0] ? theirs[0] : null });
    }
    return hits.size === 1 ? [...hits.values()][0] : null;
  }
  // ㉡ 칸 하나에 집단만 바꿔 나열("긍정 평가는 40대(63%), 50대(54%), … 조국혁신당(76%)"): 같은 문장의 확인된 숫자들이 한 표의 한 열이면,
  //    그 열에서 이 숫자 바로 앞에 이름이 나온 줄의 칸 값이 정확히 같을 때만.
  function listColumnCell(f, s) {
    const peers = greens.filter(g => g !== f && g.article.start >= s.start && g.article.start < s.end && byId.get(cellId(g.pdf)));
    if (peers.length < 2) return null; // 두 개 이상 확인돼야 '한 열 나열'로 본다
    const colKeys = new Set(peers.map(g => { const c = byId.get(cellId(g.pdf)); return `${keyOf(c)}|${c.column_label || c.column}`; }));
    if (colKeys.size !== 1) return null;
    const [tkey, column] = [...colKeys][0].split(/\|(?=[^|]*$)/);
    const prior = findings.filter(g => g.article && g.article.end <= f.article.start && g.article.start >= s.start);
    const from = prior.reduce((m, g) => Math.max(m, g.article.end), s.start);
    const seg = squeeze(text(findings, from, f.article.start)).replace(/[‘’'“”"]/g, "");
    if (seg.length < 2) return null;
    const value = parseFloat(f.article.quote);
    const colCells = cells.filter(c => keyOf(c) === tkey && (c.column_label || c.column) === column);
    const named = colCells.filter(c => { const row = bare(String(c.row_label || c.row || "")); return !TOTAL.test(row) && [...rowForms(row).forms].some(form => form.length >= 2 && seg.includes(form)); });
    const rowsNamed = new Set(named.map(c => c.row_label || c.row));
    if (rowsNamed.size !== 1) return null;
    const exact = named.filter(c => matchesDisplayedValue(Number(c.value), value, null));
    if (exact.length !== 1) return null;
    return { cell: exact[0], why: `같은 문장의 다른 숫자(${peers.map(g => g.article.quote).slice(0, 3).join("·")})가 확인된 같은 표 '${column}' 열에서, 숫자 바로 앞 줄 이름('${exact[0].row_label || exact[0].row}')의 칸 값이 같습니다.` };
  }
  function listRowCell(f, s) {
    const peers = greens.filter(g => g !== f && g.article.start >= s.start && g.article.start < s.end && byId.get(cellId(g.pdf)));
    if (peers.length < 1) return null;
    const rowKeys = new Set(peers.map(g => { const c = byId.get(cellId(g.pdf)); return `${keyOf(c)}|${c.row_label || c.row}`; }));
    if (rowKeys.size !== 1) return null; // 확인된 항목들이 한 표의 한 줄일 때만
    const rowCells = rowsOf().get([...rowKeys][0]) || [];
    // 이 숫자 바로 앞 구간: 앞 숫자(같은 문장) 끝부터 이 숫자까지
    const before = findings.filter(g => g.article && g.article.end <= f.article.start && g.article.start >= s.start).reduce((m, g) => Math.max(m, g.article.end), s.start);
    const seg = squeeze(text(findings, before, f.article.start)).replace(/[‘’'“”"]/g, "");
    if (!seg) return null;
    const value = parseFloat(f.article.quote);
    const named = rowCells.filter(c => columnForms(bareColumn(c.column_label || c.column)).some(form => form.length >= 2 && seg.includes(form)));
    const exact = named.filter(c => matchesDisplayedValue(Number(c.value), value, null));
    const distinct = new Map(exact.map(c => [`${c.column_label || c.column}|${c.value}`, c]));
    if (distinct.size !== 1 || new Set(named.map(c => c.column_label || c.column)).size !== 1) return null; // 이름이 칸 하나만 가리킬 때
    return { cell: [...distinct.values()][0], peers: peers.map(g => g.article.quote).slice(0, 3).join("·") };
  }
  // ④ 표가 항목마다 나뉜 나열(갤럽 '분야별 평가 [k/7] 공직인사'·기관별 신뢰도 표): 같은 문장에서 확인된 숫자들의 표와 같은 칸 이름(줄·열)을
  //    가진 다른 표 가운데, 제목의 항목 이름이 이 숫자 바로 앞에 나온 표가 하나뿐이고, 그 표의 같은 줄·같은 열 칸 값이 정확히 같을 때만.
  function listTableCell(f, s) {
    const peers = greens.filter(g => g !== f && g.article.start >= s.start && g.article.start < s.end && byId.get(cellId(g.pdf)));
    if (!peers.length) return null;
    const peerCells = peers.map(g => byId.get(cellId(g.pdf)));
    const slots = new Set(peerCells.map(c => `${c.row_label || c.row}|${c.column_label || c.column}`));
    const peerTables = new Set(peerCells.map(keyOf));
    // 짝의 뒤 숫자("대북 25%:50%"의 50%)는 앞 숫자 앞의 이름을 함께 쓴다.
    const prior = findings.filter(g => g.article && g.article.end <= f.article.start && g.article.start >= s.start).sort((a, b) => a.article.end - b.article.end);
    let from = prior.length ? prior[prior.length - 1].article.end : s.start;
    if (prior.length && NEIGHBOR_GAP.test(text(findings, from, f.article.start))) from = prior.length > 1 ? prior[prior.length - 2].article.end : s.start;
    const seg = squeeze(text(findings, from, f.article.start)).replace(/[‘’'“”"]/g, "");
    if (seg.length < 2) return null;
    const value = parseFloat(f.article.quote);
    const byTable = new Map();
    for (const c of cells) { if (peerTables.has(keyOf(c))) continue; const k = keyOf(c); if (!byTable.has(k)) byTable.set(k, []); byTable.get(k).push(c); }
    const named = [];
    for (const [, list] of byTable) {
      const subject = squeeze(String(list[0].table_title || "").replace(/^.*\]\s*/, "")).replace(/(?:정책|신뢰도|평가)$/, "");
      if (subject.length < 2 || subject === squeeze(list[0].table_title || "")) continue; // '[k/n] 항목' 꼴 제목만
      if (![subject, ...joinForms(subject)].some(form => seg.includes(form))) continue;
      named.push(list);
    }
    if (named.length !== 1) return null;
    const hit = named[0].filter(c => slots.has(`${c.row_label || c.row}|${c.column_label || c.column}`) && matchesDisplayedValue(Number(c.value), value, null));
    const distinct = new Map(hit.map(c => [`${c.column_label || c.column}|${c.value}`, c]));
    return distinct.size === 1 ? { cell: [...distinct.values()][0], why: `같은 문장의 다른 항목(${peers.map(g => g.article.quote).slice(0, 3).join("·")})이 확인된 표와 같은 칸 구성의 표 가운데, 숫자 바로 앞에 이름이 나온 표의 같은 칸 값이 같습니다.` } : null;
  }
  function approvalCell(f, s) {
    // 숫자 바로 앞 구간(앞 숫자 끝부터). 앞 숫자가 변화폭(%p·포인트)이면 그 앞까지 본다("지지율이 1.0%p 하락해 35.3%").
    const prior = findings.filter(g => g.article && g.article.end <= f.article.start && g.article.start >= s.start).sort((a, b) => a.article.end - b.article.end);
    let i = prior.length - 1;
    while (i >= 0 && /(?:%p|%포인트|포인트|p)$/i.test(prior[i].article.quote || "") ) i--;
    const from = i >= 0 ? prior[i].article.end : s.start;
    const seg = squeeze(text(findings, from, f.article.start)).replace(/[‘’'“”"\[\]]/g, "");
    // 어림 표현("40%선 붕괴"·"30%대")은 칸 값과 맞춰 보지 않는다.
    if (/^\s*(?:선|대|안팎|가량|정도|내외|이상|이하|미만|초과|넘|초반|중반|후반|붕괴|아래|위|까지)/.test(text(findings, f.article.end, f.article.end + 6))) return null;
    const POS = /(?:(?:李|이재명|이)?대통령(?:의)?(?:국정)?(?:수행)?(?:지지율|지지도|긍정평가|긍정률)|李(?:국정)?(?:지지율|지지도)|국정(?:수행|운영)?(?:지지율|지지도|긍정평가|긍정률))/;
    const NEG = /(?:부정평가|부정률|부정적평가)/;
    const posAt = seg.search(POS), negAt = seg.search(NEG);
    let side = null;
    if (posAt >= 0 && negAt < 0) side = "pos";
    else if (negAt >= 0 && posAt < 0) side = "neg";
    if (!side) return null;
    // 부정평가는 이 문장이나 앞 문장(제목 포함)에 대통령·국정 말이 있을 때만(정책·인물 평가의 '부정평가'와 구분).
    if (side === "neg") {
      const at = sentences.indexOf(s);
      const win = squeeze(text(findings, sentences[Math.max(0, at - 1)].start, s.end));
      if (!/李|대통령|국정/.test(win)) return null;
    }
    const value = parseFloat(f.article.quote);
    const colRe = side === "pos" ? /^(?:잘하고있다|잘하고있음|잘함|잘한다|긍정평가|긍정)$/ : /^(?:잘못하고있다|잘못하고있음|잘못함|잘못한다|부정평가|부정)$/;
    const hits = cells.filter(c => {
      const title = squeeze(c.table_title || "");
      if (!/(?:국정|직무)(?:수행|운영)?(?:평가|수행)|국정수행|국정운영평가|직무수행평가/.test(title) || /이유|신뢰|분야|과제|정책|추이|기대|전망/.test(title)) return false;
      if (!TOTAL.test(bare(String(c.row_label || c.row || "")))) return false;
      const col = squeeze(c.column_label || c.column || "").replace(/[ⓐⓑ()+＋%]|합/g, "");
      return colRe.test(col) && matchesDisplayedValue(Number(c.value), value, null);
    });
    const distinct = new Map(hits.map(c => [`${keyOf(c)}|${c.column_label || c.column}`, c]));
    if (distinct.size !== 1) return null;
    const cell = [...distinct.values()][0];
    return { cell, cells: hits, why: `숫자 바로 앞의 '${side === "pos" ? "대통령 지지율" : "부정평가"}'는 대통령 국정 평가 표 전체 줄의 '${cell.column_label || cell.column}' 칸이고, 값이 정확히 같은 칸은 이것 하나뿐입니다.` };
  }
  function rowsOf() {
    if (rowsOf.cache) return rowsOf.cache;
    const m = new Map();
    for (const c of cells) { const key = `${keyOf(c)}|${c.row_label || c.row}`; if (!m.has(key)) m.set(key, []); m.get(key).push(c); }
    return (rowsOf.cache = m);
  }
}
let textCache = null;
function text(findings, a, b) { return textCache ? textCache.slice(a, b) : ""; }
