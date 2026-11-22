// OpenAI API로 근거 구절 후보만 제안받는다. 수치 계산·최종 판정에는 쓰지 않는다.
// API 키는 환경 변수 OPENAI_API_KEY로만 받는다(코드·저장소에 넣지 않는다).
const PREFERRED_MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";
const BASE = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");

function groundedQuote(text, candidate) {
  if (typeof candidate !== "string" || !candidate.trim()) return null;
  const options = [candidate];
  if (candidate.includes("?")) options.push(candidate.slice(0, candidate.indexOf("?") + 1));
  if (candidate.includes("(")) options.push(candidate.slice(0, candidate.indexOf("(")).trim());
  const colon = candidate.search(/[:：]/);
  if (colon >= 0 && colon < 20) options.push(candidate.slice(colon + 1).trim());
  const compact = value => value.replace(/\s+/g, "");
  let normalized = "", positions = [];
  for (let i = 0; i < text.length; i++) {
    if (/\s/.test(text[i])) continue;
    normalized += text[i]; positions.push(i);
  }
  for (const option of options) {
    const needle = compact(option);
    if (needle.length < 4) continue;
    const at = normalized.indexOf(needle);
    if (at >= 0) return text.slice(positions[at], positions[at + needle.length - 1] + 1).slice(0, 300);
  }
  return null;
}

function questionSection(articleText, pdf) {
  const fullText = (pdf?.pages || []).map(p => `[${p.number}쪽] ${p.text}`).join("\n");
  const headings = [...fullText.matchAll(/\[\s*([^\]\n]+?)\s*\]/g)]
    .filter(match => !/^\d+쪽$/.test(match[1]));
  const compactArticle = articleText.replace(/\s+/g, "");
  const matched = headings.filter(match => compactArticle.includes(match[1].replace(/\s+/g, "")))
    .sort((a, b) => b[1].length - a[1].length)[0];
  if (!matched) return "";
  const next = headings.find(match => match.index > matched.index);
  return fullText.slice(matched.index, next?.index ?? fullText.length).slice(0, 2500);
}

export async function suggestEvidence(article, pdfs, findings, priorCases = []) {
  const relevant = findings.filter(f => f.id.startsWith("check-") && f.status !== "비해당" && (!f.article || f.id === "check-questions"))
    .sort((a, b) => Number(b.id === "check-questions") - Number(a.id === "check-questions")).slice(0, 2);
  if (!relevant.length) return { state: "skipped", model: PREFERRED_MODEL, suggestions: [] };
  const schema = { type: "object", additionalProperties: false, properties: {
    article_quote: { type: "string" }, pdf_quote: { type: "string" }, note: { type: "string" },
  }, required: ["article_quote", "pdf_quote", "note"] };
  try {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) throw new Error("OPENAI_API_KEY 환경 변수가 설정되지 않았습니다.");
    const model = PREFERRED_MODEL;
    const suggestions = [];
    let invalid = false;
    // 항목별 요청은 서로 독립이라 동시에 보낸다(검토 응답 속도, 2026-11-22). 결과는 항목 순서대로 처리한다.
    const answers = await Promise.all(relevant.map(async finding => {
      const referenceRole = finding.id === "check-questions" ? "questionnaire" : "registration";
      const reference = finding.id === "check-questions"
        ? questionSection(article.text, pdfs.questionnaire)
        : (pdfs[referenceRole]?.pages || []).map(p => `[${p.number}쪽] ${p.text}`).join("\n").slice(0, 5000);
      const prompt = `보도기사와 기준 PDF에서 '${finding.item}'의 근거가 될 구절을 각각 원문 그대로 짧게 복사하세요. 질문내용이라면 기사에서는 조사 주제를 나타내는 짧은 구절만, 질문지에서는 Q 질문의 물음표까지의 문장만 복사하고 보기 괄호는 제외하세요. 못 찾으면 빈 문자열로 두세요. 법적 충족 여부와 숫자 계산은 하지 마세요.\n` +
        JSON.stringify({ article: article.text.slice(0, 5000), reference, verified_prior_cases: priorCases.slice(0, 2) }) +
        `\nJSON 객체 {"article_quote":"", "pdf_quote":"", "note":""}로 답하세요.`;
      const response = await fetch(`${BASE}/chat/completions`, {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model, temperature: 0, max_tokens: 500,
          messages: [{ role: "user", content: prompt }],
          response_format: { type: "json_schema", json_schema: { name: "evidence", strict: true, schema } } }),
        signal: AbortSignal.timeout(45000),
      });
      if (!response.ok) {
        const detail = (await response.text().catch(() => "")).slice(0, 200);
        throw new Error(`OpenAI HTTP ${response.status}${response.status === 401 ? " (API 키 확인)" : ""} ${detail}`.trim());
      }
      return { finding, referenceRole, reference, data: await response.json() };
    }));
    for (const { finding, referenceRole, reference, data } of answers) {
      let item;
      try { item = JSON.parse(data.choices?.[0]?.message?.content || "{}"); }
      catch { invalid = true; continue; }
      const articleQuote = groundedQuote(article.text, item.article_quote);
      let pdfQuote = null;
      if (typeof item.pdf_quote === "string" && item.pdf_quote.trim() && reference && groundedQuote(reference, item.pdf_quote)) {
        for (const role of [referenceRole, ...Object.keys(pdfs).filter(role => role !== referenceRole)]) {
          for (const page of pdfs[role]?.pages || []) {
            const quote = groundedQuote(page.text, item.pdf_quote);
            if (quote) { pdfQuote = { role, page: page.number, quote }; break; }
          }
          if (pdfQuote) break;
        }
      }
      if (!articleQuote && !pdfQuote) continue;
      suggestions.push({ id: finding.id, article_quote: articleQuote, pdf_quote: pdfQuote,
        note: String(item.note || "").slice(0, 240) });
    }
    return { state: invalid && !suggestions.length ? "invalid_output" : "used", model, suggestions,
      reason: invalid && !suggestions.length ? "모델이 유효한 JSON을 반환하지 않았습니다." : undefined };
  } catch (error) {
    return { state: "unavailable", model: PREFERRED_MODEL, reason: String(error.message || error), suggestions: [] };
  }
}
