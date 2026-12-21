// 기사 그림 속 숫자 대조(2026-11-23). AI는 그림의 숫자를 읽고 표·행·열 이름을 고르기만 한다.
// PDF 값은 AI에게 보내지 않고, 고른 칸의 실제 값은 프로그램이 비교한다.
// 그림 읽기는 잘못 읽을 수 있으므로 값이 같을 때만 초록, 달라도 회색이다(빨강 금지).
// 다른 조사의 그림은 값이 우연히 같아도 대조하지 않는다.
import { buildAiTables } from "./aicells.mjs";
import { PARTYLESS_NONE, approvalOnlyElsewhere, isCurrentWeek, isPastPoint, partylessOptions, periodRowName, segments } from "./numbers.mjs";
import { ownPollNames, pollScope } from "./pollscope.mjs";
// 지난 시점을 낱말로 적은 그림 이름표(날짜 없이). '지난주'·'지난달'도 포함, '이번'은 아님.
const PAST_LABEL = /(?:지난|직전|이전|앞선)\s*(?:조사|회차|차|번|주|달|달\s*조사)|전\s*회\s*조사/;

const TOTAL_ROW = /^(?:전\s*체|합\s*계|총\s*계)$/;
// "◈전체◈"(리얼미터)처럼 기호로 둘러싼 이름도 전체 줄이다.
const isTotalRow = name => TOTAL_ROW.test(String(name ?? "").replace(/[^가-힣]/g, ""));
const MAX_VALUES_PER_IMAGE = 300;
const clean = value => String(value ?? "").replace(/\s+/g, " ").trim();
const squeeze = value => String(value ?? "").replace(/\s+/g, "");
const percent = raw => {
  // 그림에는 소수점을 쉼표로 쓴 경우가 있다("35,0"). 천 단위 쉼표("1,000")는 비율이 아니다.
  const match = clean(raw).match(/^(\d{1,3}(?:[.,]\d{1,2})?)\s*%?$/);
  const value = match ? Number(match[1].replace(",", ".")) : NaN;
  return Number.isFinite(value) && value <= 100 ? value : null;
};

/** 이 그림이 이번 조사의 그림인지 정한다: "own" | "other" | "unclear" */
export function imagePollScope(image, answer, articleText, pdfs, surveys = null) {
  if (answer?.poll === "other") return "other";
  const own = ownPollNames(pdfs);
  const label = [image.caption, image.alt, answer?.source_text].filter(Boolean).join(" ");
  // 한 기사에 조사가 여럿이면 같은 기관 이름만으로는 구분할 수 없다. 방법·표본 수가 보일 때만 정한다.
  const named = own.some(name => squeeze(label).includes(name));
  const others = label ? pollScope(label, [{ start: 0, end: label.length }], own).others : [];
  if (others.length) return named ? "unclear" : "other";
  if (surveys?.active) return surveys.identify(label) || "unclear";
  if (named) return "own";
  // 그림에 이름이 없으면, 기사 전체가 한 조사만 다룰 때만 이번 조사로 본다.
  return pollScope(articleText, segments(articleText), own).multi ? "unclear" : "own";
}

const cellKey = cell => `${cell.page}/${(cell.rect || []).join(",")}`;

/** AI가 읽은 값을 검증해 그림 항목(findings)을 만든다. images에는 표시용 정보를 덧붙인다. */
const isPartyTable = table => table.columns.some(c => /더불어민주당|국민의힘/.test(c));

export function applyImageReadings(images, answers, pdfs, articleText, surveys = null) {
  const tables = buildAiTables(pdfs);
  const stats = { images: images.length, read: 0, other: 0, failed: 0, timedOut: 0, values: 0, confirmed: 0, mismatched: 0, unusable: 0 };
  const findings = [];
  if (!pdfs?.statistics) {
    for (const image of images) image.note = "결과통계표(_3)가 없어 그림 속 숫자는 대조하지 않았습니다. 직접 확인하세요.";
    return { findings, stats };
  }
  // (2026-12-08 리얼미터 17393 기사 5건) 결과표에 대통령 국정 평가 문항이 없고 기사가 함께 발표된 국정수행 조사(표본 수가 다름)를
  // 설명하면, 그림의 긍정·부정 평가 숫자는 그 다른 조사의 값이다. 이번 PDF에 없는 정보(연보라)로 둔다.
  const approvalElsewhere = approvalOnlyElsewhere(articleText, pdfs);
  const approvalReading = item => {
    const text = `${clean(item.label)} ${clean(item.row)} ${clean(item.column)}`;
    return /긍정|부정|잘하고|잘못하고|국정|직무/.test(text) && !/민주|국민의힘|국힘|혁신|정당|무당|진보당|개혁/.test(text);
  };
  for (const image of images) {
    const answer = (answers || []).find(item => item.index === image.index);
    if (!answer || answer.state !== "ok") {
      if (answer?.state === "timeout") { stats.timedOut++; image.note = "AI가 제한 시간 안에 이 그림을 다 읽지 못했습니다. 그림 속 숫자를 직접 확인하세요."; }
      else if (answer) { stats.failed++; image.note = "AI가 이 그림을 읽지 못했습니다. 그림 속 숫자를 직접 확인하세요."; }
      continue;
    }
    stats.read++;
    image.pollScope = imagePollScope(image, answer, articleText, pdfs, surveys);
    // 여러 조사기관을 줄별로 비교한 그림: 이번 조사 줄만 대조하고 다른 기관의 줄은 뺀다.
    const own = ownPollNames(pdfs);
    const rowScope = item => {
      const identified = surveys?.identify(item.poll_name);
      if (identified) return identified;
      const name = squeeze(item.poll_name);
      if (!name) return null;
      return own.some(o => name.includes(o) || (name.length >= 2 && o.includes(name))) ? "own" : "other";
    };
    const rowsNamed = (answer.values || []).some(item => rowScope(item));
    const hasOwnRow = (answer.values || []).some(item => rowScope(item) === "own");
    if (rowsNamed && !surveys?.active) image.pollScope = hasOwnRow ? "own" : "other";
    if (image.pollScope === "other") {
      stats.other++;
      image.note = `다른 조사${clean(answer.source_text) ? `(${clean(answer.source_text).slice(0, 30)})` : ""}의 그림으로 보여 이번 결과표와 대조하지 않았습니다.`;
      continue;
    }
    const allRows = [...new Set(tables.flatMap(t => t.rows))], allColumns = [...new Set(tables.flatMap(t => t.columns))];
    const readings = (answer.values || []).flatMap(item => {
      const value = percent(item.raw);
      if (value === null || rowScope(item) === "other") return [];
      let table = Number.isInteger(item.table_id) && item.table_id >= 0 ? tables[item.table_id] : null;
      // AI가 이름을 띄어 쓰거나 붙여 쓰면("정부·여당 지원론" ↔ 표 "정부·여당지원론") 표에 있는 이름으로 맞춘다(2026-12-05 이데일리).
      const known = (name, list) => list.includes(name) ? name : list.find(n => squeeze(n) === squeeze(name)) ?? name;
      let picked = known(clean(item.row), allRows), column = known(clean(item.column), allColumns);
      // AI가 줄과 칸을 뒤바꿔 적은 경우(2026-12-06 이데일리 추이 그림: 줄 '더불어민주당', 칸 '8월'): 칸 자리에 시점 이름이 있고
      // 줄 자리 이름이 그 표의 칸 이름이면 서로 바꾼다.
      if (table && /\d{1,2}\s*월/.test(column) && !table.columns.includes(column) && table.columns.includes(picked)) [picked, column] = [column, picked];
      // 표를 못 고른 경우도 같다(2026-12-08 뉴스1 리얼미터 추이 그림: 줄 '더불어민주당', 칸 '11월 4주', 표 -1).
      // 칸 자리가 시점 이름뿐이고 줄 자리 이름이 어느 표의 칸 이름이면 서로 바꾼다.
      else if (!table && /^\s*(?:20\d{2}\s*년\s*)?\d{1,2}\s*월/.test(column) && !allColumns.includes(column) && allColumns.includes(picked)) [picked, column] = [column, picked];
      // 고른 표에 '전체' 줄이 없으면(2026-12-02 톱스타: 줄 이름이 깨진 10쪽 '정당지지도 추이'), 제목이 서로 포함되는
      // 다른 표 중 '전체' 줄에 그 칸이 있는 표가 딱 하나면 그 표로 대조한다(값이 같을 때만 초록인 것은 그대로).
      if (table && isTotalRow(picked) && !table.rows.some(name => isTotalRow(name))) {
        const title = squeeze(table.title);
        const others = tables.filter(t => t !== table && (title.includes(squeeze(t.title)) || squeeze(t.title).includes(title))
          && t.cells.some(c => isTotalRow(c.row) && c.column === column));
        if (others.length === 1) table = others[0];
      }
      // 주간 추이 그림의 이번 조사 주("11월 4주", 2026-12-05 뉴스1·시사위크 리얼미터): 그 값은 이번 조사 전체 줄이다.
      // AI가 표를 못 고른 경우(table_id -1)는 '전체' 줄에 그 칸이 있는 표가 하나뿐일 때만(정당 칸이면 정당 지지도 표로 좁혀서) 쓴다.
      const thisWeek = (!table || !table.rows.includes(picked)) && (isCurrentWeek(picked, pdfs) || isCurrentWeek(item.label, pdfs));
      if (thisWeek && !table) {
        let found = tables.filter(t => t.cells.some(c => isTotalRow(c.row) && c.column === column));
        if (found.length > 1) found = found.filter(t => isPartyTable(t) && /정당\s*지지/.test(t.title));
        if (found.length === 1) table = found[0];
      }
      // 표마다 첫 줄 이름이 '전체' 또는 '합계'로 다르다(천지일보 17368은 '합계').
      // 기관별 비교 그림의 이번 조사 줄은 그 조사의 전체 값이다.
      // 지난 시점 이름("11월 3주", "10월")이 붙은 값은 이번 조사 기관 그림이라도 전체 줄로 보지 않는다(2026-12-05 시사위크: 지난주 값이 이번 칸을 함께 가리켜 이번 주 값까지 회색).
      const pastPoint = !thisWeek && /\d{1,2}\s*월/.test(picked);
      const wantsTotal = isTotalRow(picked) || (rowScope(item) === "own" && !pastPoint) || thisWeek;
      let row = table && !table.rows.includes(picked) && wantsTotal ? table.rows.find(name => isTotalRow(name)) || picked : picked;
      // 월별 추이 그림: AI가 줄 이름을 "8월"·"11월 초"로 적으면 결과표 월별 줄('2026년 8월(8/29~31)')로 바꾼다(2026-12-02 이데일리).
      if (table && !table.rows.includes(row)) row = periodRowName(table, picked, pdfs) || row;
      // 괄호 날짜가 붙은 시점 이름("10월 (11/7~8)")은 띄어쓰기·앞자리 0을 무시하고 그 이름을 포함한 줄이 하나뿐이면 그 줄이다.
      if (table && !table.rows.includes(row) && /\d{1,2}\s*월/.test(picked)) {
        const norm = name => squeeze(name).replace(/(^|\D)0+(\d)/g, "$1$2");
        const hits = table.rows.filter(name => norm(name).includes(norm(picked)));
        if (hits.length === 1) row = hits[0];
      }
      let cells = table ? table.cells.filter(cell => cell.row === row && cell.column === column) : [];
      // 시점 이름이 붙은 그림 숫자("정부·여당 지원론 8월 39.1")인데 AI가 표를 못 고르거나 그 칸이 없는 표를 고른 경우
      // (2026-12-13 QA 뉴스1 리서치뷰 17388: 결과표 11쪽 '2028총선 프레임 공감도'에 '2026년 8월(8/29~31)' 줄이 있는데 연보라).
      // 그 칸 이름이 있는 표 중 그 시점 줄이 있는 표가 딱 하나일 때만 그 표·줄로 대조한다(값이 같아야 초록인 것은 그대로).
      const when = /\d{1,2}\s*월/.test(picked) ? picked : clean(item.label).match(/(?:20\d{2}\s*년\s*)?\d{1,2}\s*월(?:\s*\d\s*주)?/)?.[0];
      if (!cells.length && when && (!table || !table.columns.includes(column))) {
        const norm = name => squeeze(name).replace(/(^|\D)0+(\d)/g, "$1$2");
        const rowOf = t => {
          if (t.rows.includes(when)) return when;
          const named = periodRowName(t, when, pdfs);
          if (named) return named;
          const hits = t.rows.filter(name => norm(name).includes(norm(when)) && /\d{1,2}\s*월/.test(name));
          return hits.length === 1 ? hits[0] : null;
        };
        const found = tables.filter(t => t.columns.includes(column)).map(t => {
          const r = rowOf(t), cs = r ? t.cells.filter(c => c.row === r && c.column === column) : [];
          return cs.length && new Set(cs.map(c => c.value)).size === 1 ? { t, r, cs } : null;
        }).filter(Boolean);
        if (found.length === 1) ({ t: table, r: row, cs: cells } = found[0]);
      }
      const unique = new Set(cells.map(cell => cell.value)).size === 1;
      let cell = unique ? cells[0] : null;
      // 한 표에 같은 이름 줄이 여러 번 나오는 교차표(2026-12-06 이데일리 11쪽: '연령' 18/20대 → '남성' 18/20대 → '여성' 18/20대).
      // 묶음 이름이 빠져 구분이 안 되므로, 그림 이름에 다른 줄 이름(남성·여성 등)이 없을 때만 맨 앞 묶음(그 집단 전체)을 쓴다. 값이 같아야 초록인 것은 그대로.
      if (!cell && cells.length > 1 && !isTotalRow(row)) {
        const text = squeeze(`${item.label} ${item.row}`).replace(squeeze(row), "").replace(squeeze(column), "");
        const qualified = table.rows.some(name => name !== row && squeeze(name).length >= 2 && text.includes(squeeze(name)));
        const pos = c => [c.page, c.rect?.[1] ?? 0];
        const first = [...cells].sort((a, b) => pos(a)[0] - pos(b)[0] || pos(a)[1] - pos(b)[1])[0];
        if (!qualified && first) cell = first;
      }
      // 무당층(2026-12-02 톱스타 그림 '없음 18.3'): 결과표에 따라 '없음'·'없음/모름'(합친 칸)·'없음'+'모름'(두 칸 합) 중 하나다.
      // 정당 지지도 표에서 AI가 고른 무당층 칸 값이 다르면, 같은 줄의 다른 무당층 선택지 중 값이 같은 것을 쓴다(없으면 그대로 회색).
      if (cell && cell.value !== value && isPartyTable(table) && (PARTYLESS_NONE.test(squeeze(column)) || /무당|없음/.test(squeeze(column)) || /무당/.test(clean(item.label)))) {
        const options = partylessOptions(table.cells.filter(c => c.row === row).map(c => ({ ...c, column: squeeze(c.column) })));
        const hit = options.find(o => o.value === value);
        if (hit) cell = { ...hit, column: hit.column_label || hit.column };
      }
      // 이번 조사보다 앞선 시점 값("11월 3주", "8월")인데 결과표에 그 시점 줄이 없으면 이번 PDF에 원래 없는 정보다(연보라, 판정은 회색 그대로).
      // 그림 이름표가 '지난 조사'·'직전 조사'·'이전 조사'(2026-12-21 한국경제 조원씨앤아이 추이 그림 12.7·13.8·14.3)여도 지난 시점이다.
      // 이번 칸과 값이 맞은 숫자(cell 있음)는 건드리지 않는다.
      const past = !cell && (isPastPoint(picked, pdfs) || (!table?.rows.includes(picked) && isPastPoint(item.label, pdfs))
        || PAST_LABEL.test(String(item.label || "")));
      return [{ item, value, table, row, column: cell?.column ?? column, cell, past }];
    }).slice(0, MAX_VALUES_PER_IMAGE);
    const used = new Map();
    for (const { cell } of readings) if (cell) used.set(cellKey(cell), (used.get(cellKey(cell)) || 0) + 1);
    // 두 조사를 나란히 실은 그림(2026-12-08 디지털타임스: 여론조사꽃 전화면접 15.1·28.4… 와 ARS 24.8·13.0…가 같은 칸을 가리킴).
    // 같은 칸을 가리키는 숫자가 둘씩인 칸이 셋 이상이고, 그 칸마다 '값이 같은 숫자'가 꼭 하나씩이면, 같은 쪽은 이번 조사 값,
    // 다른 쪽은 함께 실린 다른 조사 값으로 본다. 한 칸이라도 그렇지 않으면 지금처럼 모두 회색.
    const pairedOwn = new Set(), pairedOther = new Set();
    {
      const byCell = new Map();
      readings.forEach((r, k) => { if (r.cell && used.get(cellKey(r.cell)) > 1) byCell.set(cellKey(r.cell), [...(byCell.get(cellKey(r.cell)) || []), k]); });
      const groups = [...byCell.values()];
      const clean = groups.length >= 3 && groups.every(ks => ks.length === 2 && ks.filter(k => readings[k].cell.value === readings[k].value).length === 1);
      // 일곱 칸이 모두 한쪽만 정확히 같은 것은 우연이 아니므로, 이번 조사 그림인지 불분명(unclear)한 그림에도 쓴다.
      if (clean && image.pollScope !== "other") for (const ks of groups) for (const k of ks) (readings[k].cell.value === readings[k].value ? pairedOwn : pairedOther).add(k);
    }
    // 이번 조사 그림인지 불분명한 그림(2026-12-08 디지털타임스: 한 기사·두 조사 검토에서 두 조사가 함께 실린 그림)이라도,
    // 같은 표의 서로 다른 칸 4개 이상이 그림 숫자와 정확히 같으면 우연이 아니므로 그 숫자들은 이번 조사 값으로 본다(맞는 숫자만 초록).
    if (image.pollScope === "unclear") {
      const exact = readings.map((r, k) => ({ r, k })).filter(({ r }) => r.cell && r.cell.value === r.value && used.get(cellKey(r.cell)) === 1);
      if (exact.length >= 4 && new Set(exact.map(({ r }) => r.table)).size === 1) for (const { k } of exact) pairedOwn.add(k);
    }
    readings.forEach(({ item, value, table, row, column, cell, past }, k) => {
      stats.values++;
      const raw = clean(item.raw), label = clean(item.label).slice(0, 40);
      const name = `그림 ${image.index + 1}의 ${label ? `${label} ` : ""}${raw}`;
      const finding = { id: `image-${image.index}-${k}`, item: `그림 ${image.index + 1} 수치`, status: "추가 확인 필요",
        article: null, pdf: null, image: { index: image.index, raw, label }, detail: "" };
      if (approvalElsewhere && approvalReading(item) && !(cell && cell.value === value)) {
        stats.unusable++;
        Object.assign(finding, { outsidePdf: true, comparisonReason: "other_survey",
          detail: `${name}: 대통령 국정 평가 숫자입니다. 이번 조사 결과통계표에는 이 문항이 없고, 기사에 따로 적힌 다른 조사(표본 수가 다름)의 값이라 이번 PDF로 확인할 수 없습니다.` });
      } else if (!cell && past && image.pollScope === "own") {
        stats.unusable++;
        Object.assign(finding, { outsidePdf: true, changeKind: "prior",
          detail: `${name}: 이번 조사보다 앞선 시점의 값이라 이번 결과통계표에는 없는 정보입니다(지난 조사 자료로 확인하세요).` });
      } else if (!cell) {
        stats.unusable++;
        finding.detail = `${name}: 대응하는 결과표 칸을 확정하지 못했습니다. 직접 확인하세요.`;
      } else {
        const where = `${table.title} / ${row} / ${column}, ${cell.page}쪽`;
        finding.pdf = { role: "statistics", page: cell.page, rect: cell.rect, quote: cell.raw, method: "text",
          table: table.title, tableId: table.key, row, column };
        finding.expected = cell.raw;
        finding.difference = Number(Math.abs(cell.value - value).toFixed(10));
        const same = cell.value === value;
        if (pairedOther.has(k)) {
          stats.unusable++;
          Object.assign(finding, { pdf: null, expected: undefined, difference: undefined, outsidePdf: true, comparisonReason: "other_survey",
            detail: `${name}: 같은 그림에 함께 실린 다른 조사의 값으로 보입니다. 같은 항목의 이번 조사 값(${cell.raw})은 그림의 다른 숫자와 정확히 일치합니다. 이번 PDF로는 확인할 수 없습니다.` });
        } else if (same && ((image.pollScope === "own" && used.get(cellKey(cell)) === 1) || pairedOwn.has(k))) {
          Object.assign(finding, { status: "충족·일치", aiConfirmed: true,
            detail: `AI 그림 확인 일치: ${name} ↔ 결과통계표 ${where} ${cell.raw}. AI가 그림을 읽고 칸을 고른 뒤, 프로그램이 그 칸의 값이 같음을 확인했습니다.` });
          stats.confirmed++;
        } else if (same) {
          stats.unusable++;
          finding.detail = `${name}: 결과통계표 ${where} ${cell.raw}와 값은 같지만, ${image.pollScope === "own" ? "같은 칸을 가리키는 숫자가 여럿" : "이번 조사의 그림인지 불분명"}이라 직접 확인이 필요합니다.`;
        } else {
          stats.mismatched++;
          finding.detail = `${name}: AI가 고른 칸(${where})의 값은 ${cell.raw}입니다. 그림을 잘못 읽었을 수 있으니 직접 확인하세요.`;
        }
      }
      findings.push(finding);
    });
    if (!readings.length) image.note = answer.glance === "no_numbers"
      ? "숫자 그래프·표가 아닌 그림(사진 등)으로 보여 AI가 자세히 읽지 않았습니다. 숫자가 있다면 직접 확인하세요."
      : "그림에서 대조할 % 숫자를 찾지 못했습니다.";
  }
  return { findings, stats };
}

// 한 기사·여러 조사 검토(2026-12-08 디지털타임스 17394·17395: "그림 속 CATI 부분은 못 읽는다"): 같은 그림의 숫자가
// 한 조사 탭에서는 결과표와 일치(초록)했는데 다른 조사 탭에서는 칸을 못 정해 회색이면, 그 숫자는 함께 실린 다른 조사의 값이다.
// 회색을 연보라(이번 PDF에 없는 정보)로 바꾸고 어느 조사 값인지 적는다. 초록·빨강은 건드리지 않는다.
export function markSiblingImageValues(surveys) {
  const value = f => Number(String(f.image?.raw ?? "").replace(/[^\d.]/g, ""));
  surveys.forEach((own, k) => {
    for (const f of own.findings) {
      if (!f.image || f.status !== "추가 확인 필요" || f.outsidePdf) continue;
      const v = value(f);
      if (!Number.isFinite(v)) continue;
      const other = surveys.find((s, j) => j !== k && s.findings.some(g => g.image?.index === f.image.index && g.status === "충족·일치" && value(g) === v));
      if (!other) continue;
      const label = other.number ? `등록번호 ${other.number}` : "다른 조사";
      Object.assign(f, { outsidePdf: true, comparisonReason: "other_survey",
        detail: `그림 ${f.image.index + 1}의 ${f.image.label ? `${f.image.label} ` : ""}${f.image.raw}: 같은 그림에 함께 실린 다른 조사(${label})의 값입니다. 그 조사 탭에서 결과표와 일치를 확인했습니다. 이번 PDF에는 없는 정보입니다.` });
    }
  });
  // (2026-12-09 디지털타임스 의견 "그림에는 ARS와 CATI가 있어, 지금 읽은 건 CATI야") AI가 탭마다 그림을 따로 읽어, 한 탭에서는
  // 이번 조사 줄만 읽고 다른 조사 줄은 빠뜨리기도 한다. 다른 탭에서 결과표와 일치(초록)를 확인한 그림 숫자가 이 탭에 아예 없으면,
  // 이 탭에도 '다른 조사 값(연보라)'으로 넣어 같은 그림의 숫자가 두 탭에서 모두 보이게 한다. 판정 색은 연보라뿐(초록·빨강 안 만듦).
  const additions = surveys.map(() => []);
  surveys.forEach((own, k) => {
    const images = new Set(own.findings.filter(f => f.image).map(f => f.image.index));
    surveys.forEach((other, j) => {
      if (j === k) return;
      const label = other.number ? `등록번호 ${other.number}` : "다른 조사";
      for (const g of other.findings) {
        if (!g.image || g.status !== "충족·일치" || !images.has(g.image.index)) continue;
        const v = value(g);
        if (!Number.isFinite(v) || own.findings.some(f => f.image?.index === g.image.index && value(f) === v)
          || additions[k].some(f => f.image.index === g.image.index && value(f) === v)) continue;
        additions[k].push({ id: `image-${g.image.index}-sib${j}-${additions[k].length}`, item: g.item, status: "추가 확인 필요", article: null, pdf: null,
          image: { ...g.image }, outsidePdf: true, comparisonReason: "other_survey", siblingCopy: true,
          detail: `그림 ${g.image.index + 1}의 ${g.image.label ? `${g.image.label} ` : ""}${g.image.raw}: 같은 그림에 함께 실린 다른 조사(${label})의 값입니다. 그 조사 탭에서 AI가 읽고 결과표와 일치를 확인했습니다. 이번 PDF에는 없는 정보입니다.` });
      }
    });
  });
  surveys.forEach((own, k) => own.findings.push(...additions[k]));
}

// 그림 다시 읽기(2026-12-08 담당자 결정 "3번은 지금 바로 하자"): gpt-5-mini가 읽고도 회색으로 남은 그림 숫자가 있는 그림만
// 더 좋은 모델(gpt-5)로 한 번 더 읽는다. 다시 읽은 결과에서 '초록'이 된 숫자만, 같은 그림·같은 값의 회색 숫자에 옮긴다.
// 초록·빨강·연보라였던 숫자는 건드리지 않고, 새 빨강·새 연보라도 만들지 않는다. 이미 초록 숫자가 가리키는 칸은 다시 쓰지 않는다.
export function imagesToRescue(findings) {
  return new Set(findings.filter(f => f.image && f.status === "추가 확인 필요" && !f.outsidePdf).map(f => f.image.index));
}
export function mergeImageRescue(findings, rescued, model) {
  const value = f => Number(String(f.image?.raw ?? "").replace(/[^\d.]/g, ""));
  const cellOf = f => f.pdf ? `${f.pdf.tableId}|${f.pdf.page}|${f.pdf.row}|${f.pdf.column}` : null;
  const taken = new Set(findings.filter(f => f.image && f.status === "충족·일치").map(f => `${f.image.index}|${cellOf(f)}`));
  const used = new Set();
  let adopted = 0;
  for (const f of findings) {
    if (!f.image || f.status !== "추가 확인 필요" || f.outsidePdf) continue;
    const v = value(f);
    if (!Number.isFinite(v)) continue;
    const candidates = rescued.filter(g => g.image?.index === f.image.index && g.status === "충족·일치" && value(g) === v
      && !used.has(g) && !taken.has(`${g.image.index}|${cellOf(g)}`));
    // 같은 값이 여러 칸에서 초록이면 이름이 같은 것을 고르고, 그래도 여럿이면 어느 칸인지 모르므로 회색 그대로 둔다.
    const sameLabel = candidates.filter(g => g.image.label === f.image.label);
    const pick = candidates.length === 1 ? candidates[0] : sameLabel.length === 1 ? sameLabel[0] : null;
    if (!pick) continue;
    used.add(pick); taken.add(`${pick.image.index}|${cellOf(pick)}`);
    Object.assign(f, { status: "충족·일치", aiConfirmed: true, aiRescue: model, pdf: pick.pdf, expected: pick.expected, difference: pick.difference,
      image: { ...f.image, label: pick.image.label || f.image.label },
      detail: `${pick.detail} (처음 AI가 확인하지 못해 ${model}로 그림을 다시 읽었습니다.)` });
    adopted++;
  }
  return adopted;
}
