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
    const window = articleText.slice(Math.max(0, number.index - 55), number.index + number.raw.length + 25);
    const sameUnit = values.filter(v => v.unit === number.unit);
    const candidates = sameUnit.map(v => {
      if (v.column_label) {
        const before = articleText.slice(Math.max(0, number.index - 35), number.index);
        const after = articleText.slice(number.index + number.raw.length, number.index + number.raw.length + 20);
        const beforeAt = before.lastIndexOf(v.column_label);
        const afterAt = after.indexOf(v.column_label);
        if (beforeAt < 0 && afterAt < 0) return { ...v, score: 0 };
        const mentionedRows = new Set(sameUnit.filter(other => other.table_title === v.table_title && other.row_label && other.row_label !== "전체" && window.includes(other.row_label)).map(other => other.row_label));
        const rowMatched = mentionedRows.size ? mentionedRows.has(v.row_label) : v.row_label === "전체";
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
