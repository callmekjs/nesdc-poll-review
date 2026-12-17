// 'AI 쪽 읽기'(2026-11-24): 프로그램이 표로 읽지 못한 결과통계표 쪽을 AI가 그림으로 보고 표로 옮겨 적으면,
// 프로그램이 그 칸 하나하나를 PDF 글자 위치로 다시 확인한다. 확인된 칸만 'ai_page' 칸으로 쓴다.
//  - 어느 기사·어느 PDF에도 같은 규칙을 쓴다(특정 조사기관용 규칙 없음).
//  - AI 칸은 기사 숫자와 값이 정확히 같을 때만 초록이 되고, 빨강은 절대 만들지 않는다(lib/numbers.mjs).
//  - 기사에 회색 % 숫자가 있고, 그 값이 '못 읽은 숫자'로 남아 있는 쪽만 AI에게 보낸다(비용·시간 절약).
import { aiConfirmTargets } from "./aicells.mjs";

export const AI_PAGE_LIMIT = () => Math.max(0, Number(process.env.NESDC_AI_PAGE_LIMIT ?? 4) || 0);

const NUMERIC = /^\(?[+\-−]?\d{1,3}(?:,\d{3})*(?:\.\d+)?%?\)?$/;
const CHANGE = /^\(?[+\-−]\d+(?:\.\d+)?(?:%p?)?\)?$/;            // "(+5)", "-7" 같은 지난 조사 대비 증감 표시
const PERIOD_LABEL = /^(?:\d{1,2}월\s*\d\s*주|\d{4}\s*년|\d{2,4}[.\/-]\d{1,2}(?:[.\/-]\d{1,2})?)/;
// 표본·가중값·표준오차 표는 같은 추정치를 다시 싣거나 기사와 무관한 숫자라 보내지 않는다.
// 지난 기간 추이(그래프·표)는 이번 조사 값이 아니라서 보내지 않는다(기사의 '지난주 대비' 숫자와 섞이지 않게).
// 2026-11-29 아이뉴스24(17380): 갤럽 '1월(2~5주) 통합'처럼 지난 달들을 합친 월별 통합 쪽 4개를 AI에게 보내 58초가 걸렸고
// 바뀐 판정은 0개였다. 월별 통합 쪽도 이번 조사 값이 아니라서 보내지 않는다.
// 제목에 여러 해('2024-2026', '[참고] 문재인 정부 … 2017-2021')가 적힌 추이 그림 쪽은 지난 값이라 이번 조사와 대조하지 않는다(2026-12-05 실측 새 초록 0).
const YEARS_PAGE = /(?:19|20)\d{2}\s*[-~–]\s*(?:19|20)\d{2}|\[참고\]/;
const SKIP_PAGE = /표준\s*오차|신뢰\s*구간|응답자\s*특성|표본\s*(?:구성|특성)|가중\s*값\s*배율|추이|역대|지난\s*조사\s*대비|최근\s*\d+\s*(?:개월|주|년)|\d{1,2}\s*월\s*(?:\([^()]*\)\s*)?통합/;
// 사례수 배분 쪽: 머리글이 '조사완료 사례수 … 가중값 적용 기준 사례수 … 남자 여자 계 남자 여자 계'(2026-12-02 리얼미터 17383 4쪽).
// 사람 수 표라 % 칸이 없다(AI가 읽어도 전부 버려지고 시간만 80초 걸렸다).
const SAMPLE_PAGE = /사례\s*수[\s\S]{0,80}남\s*자?\s*여\s*자?\s*계\s*남\s*자?\s*여\s*자?\s*계/;
const JOSA = /(?:에서는|에서도|에서|으로는|으로|에게|에는|이라는|라는|이었다|였다|이다|이며|이고|은|는|이|가|을|를|의|도|로|와|과|만|층)$/;
// 숫자 앞 글(40자)의 낱말 중 그 쪽에 인쇄된 낱말이 있는지. 숫자 값만 같은 엉뚱한 쪽을 고르지 않게 한다.
function sharesWord(before, pageText) {
  return (before.match(/[가-힣A-Za-z]{2,}/g) || []).map(w => w.replace(JOSA, "")).some(w => w.length >= 2 && pageText.includes(w));
}

// 쪽의 머리(문항 제목·질문·열 머리글): 첫 '전체 1,000' 줄 앞까지. 기사 낱말은 여기서 찾는다(2026-11-29 아이뉴스24).
// 쪽 전체에서 찾으면 교차표마다 있는 집단 이름('보수'·'부정'·'대통령 직무 긍정')이 맞아 '주가지수 전망' 같은 엉뚱한 쪽이 골라졌다.
// '전체' 줄을 못 찾으면 예전처럼 쪽 전체에서 찾는다.
export function pageHead(text) {
  const row = String(text).match(/전\s*체\s*[\d,]{2,}/);
  return row ? text.slice(0, row.index) : text;
}

const center = r => [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
const inside = (r, [x, y]) => r[0] - 1 <= x && x <= r[2] + 1 && r[1] - 1 <= y && y <= r[3] + 1;
export const numberOf = text => { const m = String(text ?? "").replace(/,/g, "").match(/\d+(?:\.\d+)?/); return m ? Number(m[0]) : NaN; };
// 비교용 이름: 공백·괄호·한자·증감 표시·문장부호를 뺀다("외교 (+5)" → "외교", "인사(人事)" → "인사").
export const norm = s => String(s ?? "").replace(/\(\s*[+\-−]\s*\d+(?:\.\d+)?\s*\)/g, "").replace(/[㐀-鿿豈-﫿]/g, "")
  .replace(/[①-⑳]/g, "").replace(/[\s()（）\[\]{}·ㆍ,.:'"‘’“”*]/g, "");

// 칸 이름에 붙은 증감 표시("(+5)")·한자 표기("(人事)")를 뺀다(결과표 읽기와 같은 이름 규칙).
const tidy = s => String(s ?? "").replace(/\(\s*[+\-−]\s*\d+(?:\.\d+)?\s*\)/g, "").replace(/\(?[㐀-鿿豈-﫿]+\)?/g, "")
  .replace(/\s+/g, " ").trim();

// 표 제목에서 조사 날짜·사례 수 표기("2026년 11월 17~19일 (긍정 평가자 401명)")를 뺀다. 기사 문장의 문항 이름과 맞추기 위해서다.
const tidyTitle = s => tidy(String(s ?? "").replace(/\([^()]*\d[\d,]*\s*명\)/g, "").replace(/\d{4}\s*년|\d{1,2}\s*월(?:\s*\d{1,2}\s*(?:~\s*\d{1,2}\s*)?일)?/g, ""));

// 같은 줄(세로 가운데가 가까운) 낱말들, 왼쪽부터.
function lineOf(words, word) {
  const [, y] = center(word.rect), h = Math.max(2, (word.rect[3] - word.rect[1]) * 0.45);
  return words.filter(w => Math.abs(center(w.rect)[1] - y) <= h).sort((a, b) => a.rect[0] - b.rect[0]);
}

// 숫자 바로 왼쪽의 줄 이름: 왼쪽으로 숫자 칸들을 건너뛴 뒤 처음 만나는 글자 낱말 묶음.
// adjacent는 숫자와 이름 사이에 다른 숫자 칸이 없는지(목록형 표 확인용).
function rowLabelLeft(line, word) {
  const left = line.filter(w => w.rect[2] <= word.rect[0] + 0.5 && w !== word);
  let i = left.length - 1, adjacent = true;
  while (i >= 0 && (NUMERIC.test(left[i].text) || CHANGE.test(left[i].text) || left[i].text === "-")) {
    if (!CHANGE.test(left[i].text)) adjacent = false;
    i--;
  }
  const parts = [];
  // 이름 낱말 사이에 "70 대이상"처럼 숫자가 섞일 수 있어, 바로 붙은(8pt 안) 숫자는 이름에 넣는다.
  while (i >= 0) {
    const w = left[i];
    const isNumber = NUMERIC.test(w.text) || CHANGE.test(w.text);
    if (isNumber && !(parts.length && parts[0].rect[0] - w.rect[2] < 8)) break;
    parts.unshift(w); i--;
  }
  return { text: parts.map(w => w.text).join(" "), adjacent };
}

// 숫자 위쪽, 같은 세로 칸에 있는 머리글 낱말들을 위에서 아래로 이어 붙인다. 칸의 좌우 범위는 같은 줄의 양옆
// 숫자와의 가운데까지로 본다(머리글 "현 정부 지원 / 여당 다수 당선"처럼 숫자보다 넓은 머리글도 잡히게).
function headerAbove(words, line, word) {
  const numbers = line.filter(w => w !== word && NUMERIC.test(w.text));
  const prev = numbers.filter(w => w.rect[2] <= word.rect[0]).at(-1), next = numbers.find(w => w.rect[0] >= word.rect[2]);
  const width = word.rect[2] - word.rect[0];
  let lo = prev ? (prev.rect[2] + word.rect[0]) / 2 : null, hi = next ? (word.rect[2] + next.rect[0]) / 2 : null;
  if (lo === null) lo = hi !== null ? word.rect[0] - (hi - word.rect[2]) : word.rect[0] - width - 2;
  if (hi === null) hi = prev ? word.rect[2] + (word.rect[0] - lo) : word.rect[2] + 2;
  return words.filter(w => w !== word && w.rect[3] <= word.rect[1] + 0.5
    && !NUMERIC.test(w.text) && center(w.rect)[0] >= lo && center(w.rect)[0] <= hi)
    .sort((a, b) => a.rect[1] - b.rect[1] || a.rect[0] - b.rect[0]).map(w => w.text).join("");
}

const isPeriodLine = (line, word) => PERIOD_LABEL.test(line.filter(w => w.rect[0] < word.rect[0]).map(w => w.text).join(" ").trim());

// 표로 읽힌 칸 위치 안에 들어가지 않은 숫자(=프로그램이 못 읽은 숫자). 추이표 줄(“5월 3주”)의 숫자는 뺀다.
function unreadNumbers(page, cells) {
  const rects = cells.filter(c => c.page === page.number && c.rect).map(c => c.rect);
  return page.words.filter(w => NUMERIC.test(w.text) && !CHANGE.test(w.text) && !rects.some(r => inside(r, center(w.rect)))
    && !isPeriodLine(lineOf(page.words, w), w) && !labelNumber(page.words, w));
}

// 집단 이름 속 숫자: '30'+'대', '70'+'세 이상'처럼 바로 오른쪽에 붙은 낱말이 단위 글자로 시작한다(2026-12-01 여론조사꽃).
// 값이 아니므로 '못 읽은 숫자'로 세지 않는다(세면 이미 읽은 쪽을 AI가 다시 읽는다).
const LABEL_UNIT = /^(?:대|세|살|차|월|일|년|주|시|명|위|번|개|권역)/;
function labelNumber(words, word) {
  const line = lineOf(words, word);
  const next = line.find(w => w !== word && w.rect[0] >= word.rect[2] - 0.5 && w.rect[0] - word.rect[2] <= 1.5);
  return Boolean(next && LABEL_UNIT.test(next.text));
}

// AI에게 보낼 쪽 번호들. 기사 회색 % 숫자와 같은 값이 '못 읽은 숫자'로 많이 남은 쪽부터 고른다.
export function pagesNeedingAi(statistics, findings, limit = AI_PAGE_LIMIT(), articleText = "") {
  const targets = aiConfirmTargets(findings, { counts: false }).map(f => ({ ...f, article: { ...f.article,
    before: (articleText.slice(Math.max(0, f.article.start - 40), f.article.start) || f.detail || "").replace(/\s+/g, "") } }));
  if (!limit || !targets.length || !Array.isArray(statistics?.pages)) return [];
  const cells = statistics.table_values || [];
  return statistics.pages
    .filter(p => p.method === "text" && Array.isArray(p.words) && !SKIP_PAGE.test(p.text || "") && !SAMPLE_PAGE.test(pageHead(p.text || "").slice(0, 400))
      && !YEARS_PAGE.test(pageHead(p.text || "").slice(0, 300)))
    .map(p => {
      const unread = unreadNumbers(p, cells);
      const read = cells.filter(c => c.page === p.number && c.source !== "ai_page").length;
      const values = new Set(unread.map(w => numberOf(w.text)));
      const text = pageHead(p.text || "").replace(/\s+/g, "");
      const hits = targets.filter(f => values.has(numberOf(f.article.quote)) && sharesWord(f.article.before || "", text)).length;
      return { page: p.number, hits, unread: unread.length, read };
    })
    // 프로그램이 그 쪽 숫자의 절반 이상을 이미 칸으로 읽었으면 보내지 않는다(2026-12-05 실측: 그런 쪽 20번 읽혀 새 초록 0 —
    // 남은 숫자는 대개 추이 줄·사례수라 기사 숫자와 값만 우연히 같았다). AI 쪽 읽기는 거의 못 읽은 쪽에만 쓴다.
    .filter(p => p.hits && p.unread >= 10 && p.unread > p.read)
    .sort((a, b) => b.hits - a.hits || b.unread - a.unread)
    .slice(0, limit).map(p => p.page);
}

// AI가 옮겨 적은 표(tables: [{title, percent, columns, rows:[{label, values}]}])의 칸을 PDF 글자 위치로 확인한다.
// 칸 하나가 통과하려면: ① 같은 값의 숫자가 그 쪽에 있고 ② 그 숫자 왼쪽 줄 이름이 AI의 행 이름과 같고
// ③ 그 숫자 위 머리글이 AI의 열 이름과 같고(열이 하나뿐인 목록형 표는 이름이 숫자 바로 왼쪽이면 통과)
// ④ 이 조건을 만족하는 숫자가 그 쪽에 딱 하나여야 한다. 하나라도 어긋나면 그 칸은 버린다.
export function verifyPageTables(page, tables, existingCells = []) {
  const words = page?.words || [];
  const covered = existingCells.filter(c => c.page === page.number && c.rect).map(c => c.rect);
  const accepted = [], rejected = [], stats = { proposed: 0, accepted: 0, rejected: 0, already: 0 };
  const used = new Map();
  (tables || []).forEach((table, t) => {
    const columns = (table.columns || []).map(c => String(c ?? ""));
    const valueColumns = columns.filter(c => norm(c)).length;
    for (const row of table.rows || []) {
      const label = norm(row.label);
      (row.values || []).forEach((raw, j) => {
        if (!String(raw ?? "").trim() || !/\d/.test(raw)) return;
        stats.proposed++;
        const value = numberOf(raw);
        const column = columns[j] ?? "";
        const percent = table.percent || /%/.test(raw);
        const reject = why => { stats.rejected++; rejected.push({ row: row.label, column, raw, why }); };
        if (!label || PERIOD_LABEL.test(String(row.label).trim()) || !percent || !(value >= 0 && value <= 100)) return reject("이름·기간·단위");
        const hits = words.filter(w => NUMERIC.test(w.text) && !CHANGE.test(w.text) && numberOf(w.text) === value).filter(w => {
          const line = lineOf(words, w);
          const left = rowLabelLeft(line, w), seg = norm(left.text);
          const rowOk = seg && (seg.includes(label) || (seg.length >= 2 && seg.length >= Math.ceil(label.length * 0.6) && label.endsWith(seg)));
          if (!rowOk) return false;
          const head = norm(headerAbove(words, line, w)), col = norm(column);
          if (col && head.includes(col)) return true;
          return valueColumns <= 1 && left.adjacent;
        });
        // 같은 이름 줄이 두 번 찍혀 값까지 같으면(조원씨앤아이 권역별 '서울'·지역별 '서울', 2026-12-17) 어느 쪽이든 같은 칸이라 첫 것을 쓴다.
        // 줄 이름이 정확히 같을 때만('경기'와 '인천·경기'처럼 이름 일부만 같은 줄은 그대로 버림).
        const twins = hits.length > 1 && hits.every(w => norm(rowLabelLeft(lineOf(words, w), w).text) === label);
        if (hits.length !== 1 && !twins) return reject(hits.length ? `같은 조건 숫자 ${hits.length}개` : "위치 확인 안 됨");
        const word = hits[0];
        if (covered.some(r => inside(r, center(word.rect)))) { stats.already++; return; }
        const key = word.rect.join(",");
        // 서로 다른 두 AI 칸이 같은 숫자를 가리키면 둘 다 버린다.
        if (used.has(key)) { used.get(key).conflict = true; return reject("다른 AI 칸과 같은 숫자"); }
        const cell = { value, unit: "%", raw: /%/.test(word.text) ? word.text.replace(/[()]/g, "") : `${word.text.replace(/[()]/g, "")}%`,
          // 값 칸이 하나뿐인 목록형 표("외교 24%, 경제/민생 12% …")는 응답 항목이 줄 이름으로 인쇄되지만, 판정 엔진은
          // 응답 항목을 열로 본다(기사: "긍정 평가 이유는 외교(24%)"). 그래서 '전체' 줄의 항목 칸으로 바꿔 넣는다.
          ...(valueColumns <= 1
            ? { context: `${tidyTitle(table.title)} / 전체 / ${tidy(row.label)}`, table_title: tidyTitle(table.title), row_label: "전체", column_label: tidy(row.label) }
            : { context: `${tidyTitle(table.title)} / ${tidy(row.label)} / ${tidy(column)}`, table_title: tidyTitle(table.title), row_label: tidy(row.label), column_label: tidy(column) }), page: page.number, rect: word.rect, table_index: 900 + t, source: "ai_page",
          verified: false, table_id: `ai${page.number}:${t}` };
        used.set(key, cell);
        accepted.push(cell);
      });
    }
  });
  const cells = accepted.filter(c => !used.get(c.rect.join(","))?.conflict);
  stats.rejected += accepted.length - cells.length;
  stats.accepted = cells.length;
  return { cells, stats, rejected };
}

// 같은 조사의 판정을 AI 칸을 더해 다시 돌린 결과(second)에서, 처음 결과(first)가 회색이었고 새 결과가
// AI 칸으로 초록이 된 수치만 가져온다. 나머지 판정은 하나도 바꾸지 않는다(기존 결과 불변).
export function adoptAiPageGreens(first, second) {
  const byId = new Map(second.map(f => [f.id, f]));
  let adopted = 0;
  for (const finding of first) {
    if (!finding.id.startsWith("number-") || finding.status !== "추가 확인 필요" || !finding.article) continue;
    const next = byId.get(finding.id);
    if (!next || next.status !== "충족·일치" || !next.pdf?.aiPage || next.article?.start !== finding.article.start) continue;
    Object.assign(finding, { status: "충족·일치", aiConfirmed: true, aiPage: true, pdf: next.pdf, expected: next.expected, difference: next.difference,
      comparisonReason: undefined, ruleDetail: finding.detail,
      detail: `${next.detail} AI가 결과통계표 ${next.pdf.page}쪽 그림을 표로 옮겨 적고, 프로그램이 그 숫자의 위치(줄 이름·머리글)를 PDF 글자로 확인한 칸입니다.` });
    adopted++;
  }
  return adopted;
}

// 검토 한 건의 AI 쪽 읽기 전체 흐름. 쪽 그림 만들기(render)·AI 호출(readPages)·저장(cache)·다시 판정(rerun)은
// 밖에서 넘겨받는다(서버와 시험에서 같은 흐름을 쓴다). statistics.table_values에 확인된 AI 칸을 덧붙인다.
export async function addAiPageCells({ statistics, findings, articleText, render, readPages, cache, rerun }) {
  if (process.env.NESDC_AI_PAGE_READ === "0") return { state: "off", pages: [], cells: 0, adopted: 0 };
  const wanted = pagesNeedingAi(statistics, findings, AI_PAGE_LIMIT(), articleText);
  if (!wanted.length) return { state: "skipped", pages: [], cells: 0, adopted: 0 };
  const known = new Map();
  for (const page of wanted) {
    const hit = await cache?.get(page).catch(() => null);
    if (Array.isArray(hit)) known.set(page, hit);
  }
  const missing = wanted.filter(page => !known.has(page));
  let read = { state: "cached", pages: [] };
  if (missing.length) {
    if (!process.env.OPENAI_API_KEY) read = { state: "unavailable", pages: [], reason: "OPENAI_API_KEY 환경 변수가 설정되지 않았습니다." };
    else {
      read = await readPages(await render(missing));
      for (const answer of read.pages || []) {
        if (answer.state !== "ok") continue;
        known.set(answer.page, answer.tables);
        await cache?.set(answer.page, answer.tables).catch(() => {});
      }
    }
  }
  const cells = [], pages = [];
  for (const number of wanted) {
    const page = statistics.pages.find(p => p.number === number);
    if (!known.has(number) || !page) { pages.push({ page: number, state: "failed" }); continue; }
    const checked = verifyPageTables(page, known.get(number), [...(statistics.table_values || []), ...cells]);
    cells.push(...checked.cells);
    pages.push({ page: number, state: "ok", ...checked.stats });
  }
  let adopted = 0;
  if (cells.length) {
    adopted = adoptAiPageGreens(findings, rerun([...(statistics.table_values || []), ...cells]));
    statistics.table_values = [...(statistics.table_values || []), ...cells];
  }
  const state = known.size ? "used" : read.state === "cached" ? "skipped" : read.state;
  return { state, model: read.model, pages, cells: cells.length, adopted, usage: read.usage, reason: known.size ? undefined : read.reason };
}
