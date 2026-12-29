// D4(2026-12-03 담당자 결정): 기사의 집단 사람 수("중도층(390명)", "내란에 해당한다고 본 응답층(497명)")를
// 결과통계표의 '가중값 적용 사례수'와 대조한다. 같으면 초록, 다르면 회색(빨강 금지 — 기사가 조사완료 사례수를 쓰기도 한다).
// 올리서치 17386처럼 표마다 줄 끝에 "(조사완료) (가중값)" 괄호 사례수가 있는 양식은 표 칸으로 읽히지 않아 쪽 낱말에서 읽는다.
import { squeeze } from "./numbers.mjs";

const PAREN = /^\(([\d,]+)\)$/;
const toNumber = raw => Number(String(raw).replace(/,/g, ""));
const hasLabel = word => /[가-힣A-Za-z]{2,}/.test(word);

// 결과통계표에서 집단 줄의 사례수를 모은다: [{label, completed, weighted, page, rect}]
export function groupCountRows(statistics) {
  const rows = [];
  for (const page of statistics?.pages || []) {
    const compact = squeeze(page.text || "");
    // 두 괄호 숫자가 '조사완료 → 가중값' 순서인 표만 읽는다.
    const done = compact.indexOf("조사완료"), weighted = compact.indexOf("가중");
    if (done < 0 || weighted < done || !page.words?.length) continue;
    const lines = [];
    for (const word of page.words) {
      const y = word.rect?.[1];
      if (!Number.isFinite(y)) continue;
      let line = lines.find(l => Math.abs(l.y - y) < 2);
      if (!line) lines.push(line = { y, words: [] });
      line.words.push(word);
    }
    for (const line of lines) {
      const words = line.words.sort((a, b) => a.rect[0] - b.rect[0]);
      const i = words.findIndex((w, k) => PAREN.test(w.text) && PAREN.test(words[k + 1]?.text || ""));
      if (i < 1) continue;
      const label = [...words.slice(0, i)].reverse().find(w => hasLabel(w.text));
      if (!label) continue;
      rows.push({ label: squeeze(label.text), completed: toNumber(PAREN.exec(words[i].text)[1]), weighted: toNumber(PAREN.exec(words[i + 1].text)[1]),
        page: page.number, rect: words[i + 1].rect, raw: words[i + 1].text });
    }
  }
  // 표 칸으로 읽힌 사례수(응답자 특성 표 등): 같은 표·같은 줄의 조사완료·가중값 열
  const byRow = new Map();
  for (const cell of statistics?.table_values || []) {
    if (cell.unit !== "명" || !cell.row_label) continue;
    const column = squeeze(cell.column_label || "");
    const kind = /가중/.test(column) ? "weighted" : /조사완료/.test(column) ? "completed" : null;
    if (!kind) continue;
    const key = `${cell.table_id || cell.page}|${squeeze(cell.row_label)}`;
    const row = byRow.get(key) || { label: squeeze(cell.row_label), page: cell.page };
    row[kind] = cell.value;
    if (kind === "weighted") Object.assign(row, { rect: cell.rect, raw: cell.raw });
    byRow.set(key, row);
  }
  for (const row of byRow.values()) if (Number.isFinite(row.weighted) && row.rect) rows.push(row);
  // 갤럽 평가 이유 표 제목의 사람 수("12월 15~17일 (부정 평가자 616명)", 가중적용 기준)(2026-12-18 통일뉴스 17414).
  // 기사가 "부정 평가(616명) 이유로는"처럼 이유를 말할 때 이 제목을 먼저 본다.
  for (const page of statistics?.pages || []) {
    if (!page.words?.length || !/이유/.test(page.text || "")) continue;
    for (const m of String(page.text || "").matchAll(/\(\s*(긍정|부정)\s*평가자\s*([\d,]+)\s*명\s*\)/g)) {
      const value = toNumber(m[2]);
      const word = page.words.find(w => toNumber(String(w.text).replace(/[^\d,]/g, "")) === value && /\d/.test(w.text) && w.rect);
      if (word) rows.push({ label: `${m[1]}평가자`, weighted: value, page: page.number, rect: word.rect, raw: word.text, heading: true });
    }
  }
  return rows;
}

// 기사 표현과 줄 이름을 같은 모양으로: "잘하고 있다" ↔ "잘한다", "잘하는 편이다" ↔ "잘하는 편".
const norm = value => squeeze(value).replace(/하고있다/g, "한다");
function stemOf(label) {
  const base = norm(label);
  const cut = base.replace(/(?:이다|다)$/, "");
  return cut.length >= 2 ? cut : base;
}
// 기사의 정당 줄임 이름이 결과표 줄 이름과 같은 정당인지("민주당"·"민주" ↔ "더불어민주당", "국힘" ↔ "국민의힘", "혁신당" ↔ "조국혁신당").
const PARTY_SHORT = { 민주당: "더불어민주당", 민주: "더불어민주당", 국힘: "국민의힘", 혁신당: "조국혁신당" };
const partyName = (label, said) => { const l = squeeze(label); return l === said || l === PARTY_SHORT[said]; };
const NO_PARTY = /^(?:지지정당없음|지지하는정당없음|지지정당없다|없음|무당층)$/;
// 갤럽 결과표 줄 '부정 평가자'를 기사는 "부정 평가(616명) 이유로는"으로 쓴다(2026-12-18 통일뉴스 17414).
const formsOf = label => [stemOf(label), ...(NO_PARTY.test(label) ? ["무당층", "무당"] : []),
  ...(/^(?:긍정|부정)평가자$/.test(squeeze(label)) ? [squeeze(label).slice(0, -1)] : [])];
// 줄 이름이 끝난 뒤 숫자까지 허용하는 글자 수("고 본 응답층(", "고 답한 응답자는 가중값 적용 기준").
const GAP = 20;

export function checkGroupCounts(findings, articleText, statistics, sentences) {
  const rows = groupCountRows(statistics);
  if (!rows.length) return;
  for (const f of findings) {
    if (!f.id?.startsWith("number-") || f.status !== "추가 확인 필요" || !f.article || !/^[\d,]+명$/.test(f.article.quote)) continue;
    if (f.scope && f.scope !== "own") continue;
    if (!["unresolved_cell", "ambiguous_cell", "cell_location_unverified"].includes(f.comparisonReason)) continue;
    const sentence = sentences.find(s => f.article.start >= s.start && f.article.start < s.end);
    if (!sentence) continue;
    const window = norm(articleText.slice(sentence.start, f.article.start));
    // 숫자 바로 앞에 가장 늦게 끝나는 줄 이름(같으면 긴 이름)
    let best = null;
    for (const row of rows) for (const form of formsOf(row.label)) {
      const i = window.lastIndexOf(form);
      if (i < 0) continue;
      const end = i + form.length;
      if (window.length - end > GAP) continue;
      if (!best || end > best.end || (end === best.end && form.length > best.form.length)) best = { end, form };
    }
    // "민주당 지지층에서는 … 해당 지지층 조사 응답자는 371명"(2026-12-09 뉴스핌): '해당 지지층'은 앞 문장에서 말한 지지층이다.
    // 앞 문장에 'X 지지층'이 하나뿐일 때만 그 정당 줄로 본다(정당 이름 줄임: 민주당 → 더불어민주당).
    if (!best && /(?:해당|이)\s*(?:지지층|지지자)/.test(articleText.slice(sentence.start, f.article.start))) {
      const k = sentences.indexOf(sentence), prev = sentences[k - 1];
      const prevText = prev ? squeeze(articleText.slice(prev.start, prev.end)) : "";
      const named = [...prevText.matchAll(/([가-힣]{2,7}?)(?:지지층|지지자)/g)].map(m => m[1]);
      const hit = named.length && new Set(named).size === 1 && rows.filter(row => partyName(row.label, named[0]));
      if (hit?.length) best = { end: 0, form: stemOf(hit[0].label) };
    }
    if (!best) continue;
    // 같은 이름(같은 모양)의 줄은 표마다 반복된다. 가중값이 모두 같을 때만 쓴다(다르면 어느 표 집단인지 모른다).
    let same = rows.filter(row => formsOf(row.label).includes(best.form));
    // 이유를 말하는 문장이면 평가 이유 표 제목의 사람 수만 본다(다른 표에서 잘못 읽힌 같은 이름 줄이 있어도, 2026-12-18 17414).
    const heads = same.filter(row => row.heading);
    if (heads.length && /이유/.test(articleText.slice(sentence.start, sentence.end)) && new Set(heads.map(row => row.weighted)).size === 1) same = heads;
    else same = same.filter(row => !row.heading);
    const weighted = new Set(same.map(row => row.weighted));
    if (!same.length || weighted.size !== 1) continue;
    const row = same[0];
    const value = Number(f.article.quote.replace(/[,명]/g, ""));
    const pdf = { role: "statistics", page: row.page, rect: row.rect, quote: row.raw || String(row.weighted), method: "text",
      row: row.label, column: "가중값 적용 사례수" };
    const where = `결과통계표 '${row.label}' 줄의 가중값 적용 사례수 ${row.weighted}명(${row.page}쪽)`;
    if (row.weighted === value) {
      Object.assign(f, { status: "충족·일치", pdf, expected: String(row.weighted), difference: 0, comparisonReason: undefined,
        ruleDetail: f.detail, detail: `기사 ${f.article.quote} ↔ ${where}. 같습니다.` });
      continue;
    }
    if (!f.pdf) f.pdf = pdf;
    f.detail += row.completed === value
      ? ` 기사 값은 ${where.replace("가중값 적용 사례수", "조사완료 사례수")
        .replace(`${row.weighted}명`, `${row.completed}명`)}와 같고, 가중값 적용 사례수는 ${row.weighted}명입니다. 직접 확인하세요.`
      : ` ${where}와 다릅니다${Number.isFinite(row.completed) ? `(조사완료 사례수 ${row.completed}명)` : ""}. 가중값 적용 기준이 아닐 수 있어 빨강으로 단정하지 않습니다. 직접 확인하세요.`;
  }
}

// "긍정적으로 평가한 응답자 345명에게 이유를 물은 결과 외교 성과가 25.0%"(2026-12-29 담당자 의견 17427: "25.0 바로 옆에 345를 읽어야"):
// 따로 물은 질문(numbers.mjs asked_subset)의 응답자 수는, 같은 문장에서 초록이 된 퍼센트가 나온 표(같은 쪽)의 '전체' 줄 사례수와 대조한다.
// 그 표의 전체 줄 사례수(조사완료 또는 가중값 적용)와 같을 때만 초록, 아니면 회색 그대로(빨강 금지).
export function checkAskedCounts(findings, articleText, statistics, sentences) {
  const cells = (statistics?.table_values || []).filter(c => c.unit === "명" && /사례\s*수/.test(c.column_label || "") && /^전체$/.test(squeeze(c.row_label || "")));
  if (!cells.length) return;
  for (const f of findings) {
    if (f.comparisonReason !== "asked_subset" || f.status !== "추가 확인 필요" || !f.article) continue;
    const sentence = sentences.find(s => f.article.start >= s.start && f.article.start < s.end);
    if (!sentence) continue;
    const value = Number(f.article.quote.replace(/[,명\s]/g, ""));
    // 같은 문장에서 이 사람 수 뒤에 나온, 결과통계표와 맞은 퍼센트들의 쪽
    const pages = new Set(findings.filter(g => g !== f && g.id?.startsWith("number-") && g.status === "충족·일치" && g.article
      && g.article.start > f.article.start && g.article.start < sentence.end && g.pdf?.role === "statistics" && /%$/.test(g.article.quote)).map(g => g.pdf.page));
    const cell = cells.find(c => pages.has(c.page) && c.value === value);
    if (!cell) continue;
    const column = squeeze(cell.column_label || "사례수");
    Object.assign(f, { status: "충족·일치", comparisonReason: undefined, expected: String(cell.value), difference: 0, ruleDetail: f.detail,
      pdf: { role: "statistics", page: cell.page, rect: cell.rect, quote: cell.raw || String(cell.value), method: "text", row: "전체", column },
      detail: `기사 ${f.article.quote} ↔ 결과통계표 ${cell.page}쪽 같은 질문 표 '전체' 줄 ${column} ${cell.value}명. 같습니다(같은 문장의 퍼센트가 이 표에서 맞음).` });
  }
}
