import { DEFAULT_CHECKLISTS, checkArticleChecklist, extractNumbersFromText } from "../../engine/rules.mjs";

const DATE = /(?:20\d{2}\s*년\s*)?\d{1,2}\s*월\s*\d{1,2}\s*일\s*(?:[~～\-–]\s*(?:(?:20\d{2})\s*년\s*)?(?:\d{1,2}\s*월\s*)?\d{1,2}\s*일)?/g;
const SAMPLE = /(?<!\d)(?:\d{1,3}(?:,\d{3})+|\d{3,6})\s*명(?!\w)/g;
const MARGIN = /(?:95\s*%\s*신뢰수준.{0,20})?±\s*\d+(?:\.\d+)?\s*%p/g;

function articleAnchor(text, quote) {
  if (!quote) return null;
  const start = text.indexOf(quote);
  return start < 0 ? null : { start, end: start + quote.length, quote };
}

function looseMatch(text, quote) {
  const normalize = value => value.replace(/\s+/g, "").replace(/[～–]/g, "~");
  const needle = normalize(quote);
  if (!needle) return null;
  let compact = "", positions = [];
  for (let i = 0; i < text.length; i++) {
    if (/\s/.test(text[i])) continue;
    compact += /[～–]/.test(text[i]) ? "~" : text[i];
    positions.push(i);
  }
  const at = compact.indexOf(needle);
  return at < 0 ? null : text.slice(positions[at], positions[at + needle.length - 1] + 1);
}

function wordRect(page, quote) {
  const pieces = quote.split(/\s+/).filter(Boolean);
  for (let start = 0; start < page.words.length; start++) {
    if (!page.words[start].text.startsWith(pieces[0])) continue;
    const matched = [page.words[start]];
    for (let next = 1; next < pieces.length && start + next < page.words.length; next++) {
      if (!page.words[start + next].text.startsWith(pieces[next])) break;
      matched.push(page.words[start + next]);
    }
    if (matched.length === pieces.length && Math.max(...matched.map(w => w.rect[3])) - Math.min(...matched.map(w => w.rect[1])) < 25) {
      return [Math.min(...matched.map(w => w.rect[0])), Math.min(...matched.map(w => w.rect[1])),
        Math.max(...matched.map(w => w.rect[2])), Math.max(...matched.map(w => w.rect[3]))];
    }
    if (matched.length === pieces.length) return matched[0].rect;
  }
  return page.words.find(w => w.text.includes(quote))?.rect || null;
}

function questionEvidence(articleText, questionnaire) {
  const compactArticle = articleText.replace(/\s+/g, "");
  for (const page of questionnaire?.pages || []) {
    for (const heading of page.text.matchAll(/\[\s*([^\]\n]+?)\s*\]/g)) {
      const topic = heading[1].trim();
      if (!compactArticle.includes(topic.replace(/\s+/g, ""))) continue;
      const rest = page.text.slice(heading.index + heading[0].length);
      const question = rest.match(/Q\d{2}\.\s*[\s\S]{0,300}?\?/);
      if (!question) continue;
      return { topic, pdf: { role: "questionnaire", page: page.number, quote: question[0].trim(),
        rect: wordRect(page, question[0].trim()), method: page.method } };
    }
  }
  return null;
}

const PDF_FIELD_LABELS = {
  requester: ["조사의뢰자", "의뢰기관"], agency: ["선거여론조사기관", "실사기관"],
  region: ["조사지역"], date: ["조사일시", "조사기간"], target: ["조사대상"],
  method: ["조사방법"], sample_size: ["표본의 크기", "표본수"],
  sampling_method: ["피조사자 선정방법", "표본 추출"], response_rate: ["응답률"],
  margin_of_error: ["표본오차"], wireless_rate: ["무선 응답비율"],
};

function findPdfField(pdfs, id) {
  for (const label of PDF_FIELD_LABELS[id] || []) {
    const found = findPdfQuote(pdfs, label, "registration");
    if (found) return found;
  }
  return null;
}

function findPdfQuote(pdfs, quote, preferredRole) {
  if (!quote) return null;
  for (const role of [preferredRole, "registration", "questionnaire", "statistics"].filter(Boolean)) {
    const pdf = pdfs[role];
    if (!pdf) continue;
    for (const page of pdf.pages) {
      if (page.method === "extraction_failed") continue;
      const actualQuote = page.text.includes(quote) ? quote : looseMatch(page.text, quote);
      if (!actualQuote) continue;
      // 같은 구절이 이 쪽에 여러 번 나오면(예: 표마다 반복되는 각주), 첫 번째 위치를
      // 쓰되 "여러 번 나온다"는 사실은 남겨서 화면에서 확인하도록 한다(2026-11-20 추가).
      const occurrences = page.text.split(actualQuote).length - 1;
      return { role, page: page.number, quote: actualQuote, rect: wordRect(page, actualQuote), method: page.method,
        ambiguous: occurrences > 1 };
    }
  }
  return null;
}

function matchingArticleQuote(text, item, engineFinding) {
  const id = item.id;
  if (id === "date") {
    for (const match of text.matchAll(DATE)) {
      const context = text.slice(Math.max(0, match.index - 40), match.index + match[0].length + 40);
      if (/조사|실시|진행|여론/.test(context)) return match[0];
    }
  }
  if (id === "sample_size") {
    for (const match of text.matchAll(SAMPLE)) {
      const context = text.slice(Math.max(0, match.index - 32), match.index + match[0].length + 32);
      if (/조사|응답|표본|대상/.test(context)) return match[0];
    }
  }
  if (id === "margin_of_error") return text.match(MARGIN)?.[0] || null;
  const keyword = engineFinding.evidence?.matched_keyword;
  return keyword || null;
}

function tokens(context) {
  return String(context).split(/[\s/()·,]+/).map(x => x.trim()).filter(x => x.length >= 2 && !/^(전체|결과|비율|사례수|조사)$/.test(x));
}

// column_label(정당명 등)은 extract_pdf.py에서 공백을 이미 다 지운 한 덩어리 토큰이라,
// "더불어민주당"을 기사가 "민주당"처럼 뒷부분만 줄여 써도(흔한 표현) 접미사로 잡는다.
// 최소 3글자로 끊어, 한두 글자짜리 흔한 조각까지 엉뚱하게 걸리는 건 피한다.
function findLabelIndex(text, label, fromEnd) {
  const direct = fromEnd ? text.lastIndexOf(label) : text.indexOf(label);
  if (direct >= 0) return direct;
  for (let len = label.length - 1; len >= 3; len--) {
    const at = fromEnd ? text.lastIndexOf(label.slice(label.length - len)) : text.indexOf(label.slice(label.length - len));
    if (at >= 0) return at;
  }
  return -1;
}

// "호남", "영남"처럼 실제 표의 행 라벨과 글자가 겹치지 않는 지역 별칭을 기사가 쓰는
// 경우가 있어(실제 17358 기사: "호남 '민주당 36.9%..."), 행(row_label) 식별에서만
// 별도로 별칭을 인정한다. column_label과 달리 접미사 매칭은 안 쓴다 — 행 라벨은
// "70세 이상"처럼 공백 섞인 여러 단어라 접미사만 보면 무관한 라벨("18세 이상")과
// 섞일 위험이 있기 때문이다(2026-11-19에 engine 쪽에서 이미 겪은 문제).
const REGION_ALIASES = {
  호남: ["전남광주/전북", "전남", "광주", "전북"],
  영남: ["대구/경북", "부산/울산/경남", "대구", "경북", "부산", "울산", "경남"],
  충청: ["대전/세종/충북/충남", "대전", "세종", "충북", "충남"],
  수도권: ["서울", "인천/경기", "인천", "경기"],
};
function regionMentioned(window, rowLabel) {
  if (window.includes(rowLabel)) return true;
  return Object.entries(REGION_ALIASES).some(([nickname, labels]) => labels.includes(rowLabel) && window.includes(nickname));
}

// 전체 합계 행 이름은 기관마다 "전체" 또는 "합계"로 다르게 쓴다(17358=전체, 17368=합계).
const TOTAL_ROW_LABELS = ["전체", "합계"];

function compareNumbers(articleText, statistics) {
  if (!statistics) return [];
  const values = statistics.table_values || [];
  if (!values.length && statistics.pages?.every(page => page.method !== "text")) {
    return [{ id: "number-extraction", item: "기사·통계표 수치", status: "추출 실패", article: null, pdf: null,
      detail: "결과통계표에서 검증 가능한 텍스트를 추출하지 못했습니다. 스캔 PDF의 OCR 상태를 확인하세요." }];
  }
  return extractNumbersFromText(articleText).map((number, i) => {
    const anchor = { start: number.index, end: number.index + number.raw.length, quote: number.raw };
    const base = { id: `number-${i}`, item: "기사 수치", article: anchor, pdf: null, status: "추가 확인 필요", detail: "대응하는 결과통계표 셀을 확정하지 못했습니다." };
    if (number.unit === "%p" || number.unit === "%대") return { ...base, detail: "증감폭·범위 표현은 단일 결과값과 직접 비교하지 않습니다." };
    // 응답률·신뢰수준·표본오차 같은 "조사방법" 수치는 결과표의 응답(정당 지지도 등) 셀과
    // 성격이 다르다 — 체크리스트 항목(④조사일자 등)에서 이미 따로 확인하므로, 여기서는
    // 결과표 셀과 억지로 맞추지 않는다(2026-11-20, 17368에서 95%/3.3%가 엉뚱한 셀에 매칭됨).
    const nearbyBefore = articleText.slice(Math.max(0, number.index - 20), number.index);
    if (/응답률|신뢰수준|표본오차/.test(nearbyBefore)) {
      return { ...base, detail: "조사방법(응답률·신뢰수준·표본오차) 수치는 결과표 셀과 비교하지 않습니다. 등록자료로 직접 확인하세요." };
    }
    const window = articleText.slice(Math.max(0, number.index - 55), number.index + number.raw.length + 25);
    const sameUnit = values.filter(v => v.unit === number.unit);
    const candidates = sameUnit.map(v => {
      if (v.column_label) {
        const before = articleText.slice(Math.max(0, number.index - 35), number.index);
        const after = articleText.slice(number.index + number.raw.length, number.index + number.raw.length + 20);
        let beforeAt = findLabelIndex(before, v.column_label, true);
        let afterAt = findLabelIndex(after, v.column_label, false);
        // "진보당 1.0% 순이었다. ...응답은 8.0%"처럼 열 이름과 지금 보는 숫자 사이에 다른 숫자가
        // 끼어 있으면, 그 열 이름은 그 다른 숫자에 붙는 것이지 지금 숫자의 열이 아니다
        // (2026-11-20, 17368에서 발견).
        if (beforeAt >= 0 && /\d(?:\.\d+)?\s*%/.test(before.slice(beforeAt + v.column_label.length))) beforeAt = -1;
        if (afterAt >= 0 && /\d(?:\.\d+)?\s*%/.test(after.slice(0, afterAt))) afterAt = -1;
        if (beforeAt < 0 && afterAt < 0) return { ...v, score: 0 };
        // 이 표의 열 이름(정당명 등)과 겹치는 row_label은 행 언급으로 치지 않는다 — 기사 문장이
        // "국민의힘은 44.7%, 민주당은 35.3%"처럼 여러 열 이름을 나란히 쓰면, 그 열 이름들이
        // 우연히 다른 교차표 구간의 행 이름과 같아서(정당지지도별 교차표) 엉뚱한 행으로
        // 오인되기 쉽다(2026-11-20, 17368에서 발견).
        // column_label은 추출 단계에서 공백이 제거되지만(extract_pdf.py) row_label은 공백이
        // 남아있어("기타 정당" 행 vs "기타정당" 열), 공백을 지우고 비교해야 같은 이름으로 인식된다.
        const columnLabelsInTable = new Set(sameUnit.filter(other => other.table_title === v.table_title).map(other => other.column_label.replace(/\s+/g, "")));
        const mentionedRows = new Set(sameUnit.filter(other => other.table_title === v.table_title && other.row_label
          && !TOTAL_ROW_LABELS.includes(other.row_label) && !columnLabelsInTable.has(other.row_label.replace(/\s+/g, "")) && regionMentioned(window, other.row_label)).map(other => other.row_label));
        const rowMatched = mentionedRows.size ? mentionedRows.has(v.row_label) : TOTAL_ROW_LABELS.includes(v.row_label);
        if (!rowMatched) return { ...v, score: 0 };
        const proximity = beforeAt >= 0 ? 100 - (before.length - beforeAt - v.column_label.length) : 40 - afterAt;
        return { ...v, score: proximity + tokens(v.table_title).filter(t => window.includes(t)).length + (mentionedRows.size ? 1 : 0) };
      }
      return { ...v, score: tokens(v.context).filter(t => window.includes(t)).length };
    });
    const bestScore = Math.max(0, ...candidates.map(v => v.score));
    const best = candidates.filter(v => v.score === bestScore && bestScore >= 2);
    if (best.length !== 1) return { ...base, detail: best.length ? "같은 문맥의 표 셀이 여럿 있어 수동 대조가 필요합니다." : base.detail };
    const match = best[0];
    const diff = Math.abs(number.value - match.value);
    const decimals = (number.raw.match(/\.(\d+)/)?.[1] || "").length;
    const tolerance = number.unit === "명" ? 0 : 0.5 * 10 ** (-decimals);
    const comparable = match.source === "detected_table" && match.rect && match.unit === number.unit;
    // 반올림 범위(tolerance) 이내=정상, ±4 이상=확정 불일치, 그 사이=확인만 필요(단정 안 함).
    const ERROR_THRESHOLD = 4;
    const status = !comparable ? "추가 확인 필요"
      : diff <= tolerance ? "충족·일치"
      : diff >= ERROR_THRESHOLD ? "수치 불일치"
      : "추가 확인 필요";
    return {
      ...base, status,
      pdf: { role: "statistics", page: match.page, rect: match.rect, quote: match.raw, method: "text" },
      detail: `기사 ${number.raw} ↔ 통계표 ${match.raw} (${match.context}); 차이 ${Number(diff.toFixed(3))}${number.unit}` +
        (comparable && status === "추가 확인 필요" ? ` (반올림 범위는 넘지만 ±${ERROR_THRESHOLD} 미만이라 확정하지 않음)` : "") +
        `. ${match.verified ? "" : "표 셀 연결은 담당자 확인이 필요합니다."}`,
      expected: `${match.value}${number.unit}`, difference: diff,
    };
  });
}

export function reviewSources({ article, pdfs, kind, wirelessPercentage }) {
  const text = article.text || "";
  const items = DEFAULT_CHECKLISTS[kind].items;
  const engine = checkArticleChecklist(text, items, {}, Number.isFinite(wirelessPercentage) ? { wirelessPercentage } : {});
  const checklist = items.map((item, index) => {
    const question = item.id === "questions" ? questionEvidence(text, pdfs.questionnaire) : null;
    const quote = question?.topic || matchingArticleQuote(text, item, engine[index]);
    const articleEvidence = articleAnchor(text, quote);
    const pdfEvidence = question?.pdf || findPdfQuote(pdfs, quote, item.id === "questions" ? "questionnaire" : "registration")
      || (!articleEvidence ? findPdfField(pdfs, item.id) : null);
    let status = engine[index].observed === "해당 없음" ? "비해당" : item.alwaysManual ? "추가 확인 필요" : articleEvidence ? "추가 확인 필요" : "누락 의심";
    if (["date", "sample_size", "margin_of_error"].includes(item.id) && articleEvidence && pdfEvidence?.method === "text") status = "충족·일치";
    if (status !== "비해당" && !pdfs.registration?.pages?.some(page => page.method === "text")) status = "추출 실패";
    if (!text.trim()) status = "추출 실패";
    let detail = item.alwaysManual
      ? "질문 주제와 실제 질문내용을 구분해 질문지 원문과 대조하세요."
      : status === "비해당" ? engine[index].explanation
      : articleEvidence ? "관련 표현을 찾았습니다. 기재 내용과 등록자료를 직접 확인하세요."
      : "기사에서 관련 표현을 찾지 못했습니다. 다른 표현이나 추출 누락을 확인하세요.";
    if (pdfEvidence?.ambiguous) detail += " (같은 문구가 이 PDF에 여러 번 나와 표시된 위치가 그 중 하나일 수 있습니다.)";
    return { id: `check-${item.id}`, item: item.label, status, detail, article: articleEvidence, pdf: pdfEvidence };
  });
  const numbers = compareNumbers(text, pdfs.statistics);
  return [...checklist, ...numbers];
}

export function applyAiSuggestions(findings, ai, article, pdfs) {
  for (const suggestion of ai.suggestions || []) {
    const finding = findings.find(item => item.id === suggestion.id);
    if (!finding) continue;
    if (!finding.article && suggestion.article_quote) {
      // AI가 찾은 구절은 참고 정보로만 덧붙인다 — 판정(status)은 규칙 검사 결과를 그대로
      // 유지한다. 원문에 실제 있는 구절인지는 확인했지만, 그게 "맞는" 근거인지(의미가
      // 통하는지)까지는 검증하지 않았으므로, 상태를 완화하면 안 된다(2026-11-20 수정).
      finding.article = articleAnchor(article.text, suggestion.article_quote);
      finding.detail += " 참고: 로컬 AI가 이 구절을 근거 후보로 찾았습니다(담당자 확인 필요).";
    }
    if (!finding.pdf && suggestion.pdf_quote) {
      finding.pdf = findPdfQuote(pdfs, suggestion.pdf_quote.quote, suggestion.pdf_quote.role);
    }
  }
  return findings;
}
