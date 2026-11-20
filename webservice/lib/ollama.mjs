const PREFERRED_MODEL = process.env.OLLAMA_MODEL || "qwen3.5:4b";
const BASE = process.env.OLLAMA_URL || "http://127.0.0.1:11434";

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
  const format = { type: "object", properties: {
    article_quote: { type: "string" }, pdf_quote: { type: "string" }, note: { type: "string" },
  }, required: ["article_quote", "pdf_quote", "note"] };
  try {
    const tagsResponse = await fetch(`${BASE}/api/tags`, { signal: AbortSignal.timeout(4000) });
    if (!tagsResponse.ok) throw new Error(`Ollama HTTP ${tagsResponse.status}`);
    const tags = await tagsResponse.json();
    const installed = (tags.models || []).map(item => item.name);
    const model = installed.includes(PREFERRED_MODEL) ? PREFERRED_MODEL
      : process.env.OLLAMA_MODEL ? null
      : installed.find(name => name.startsWith("qwen3.5:")) || installed.find(name => name.startsWith("llama3.2:"));
    if (!model) throw new Error(`${PREFERRED_MODEL} 모델이 설치되지 않았습니다.`);
    const suggestions = [];
    let invalid = false;
    for (const finding of relevant) {
      const referenceRole = finding.id === "check-questions" ? "questionnaire" : "registration";
      const reference = finding.id === "check-questions"
        ? questionSection(article.text, pdfs.questionnaire)
        : (pdfs[referenceRole]?.pages || []).map(p => `[${p.number}쪽] ${p.text}`).join("\n").slice(0, 5000);
      const prompt = `보도기사와 기준 PDF에서 '${finding.item}'의 근거가 될 구절을 각각 원문 그대로 짧게 복사하세요. 질문내용이라면 기사에서는 조사 주제를 나타내는 짧은 구절만, 질문지에서는 Q 질문의 물음표까지의 문장만 복사하고 보기 괄호는 제외하세요. 못 찾으면 빈 문자열로 두세요. 법적 충족 여부와 숫자 계산은 하지 마세요.\n` +
        JSON.stringify({ article: article.text.slice(0, 5000), reference, verified_prior_cases: priorCases.slice(0, 2) }) +
        `\nJSON 객체 {"article_quote":"", "pdf_quote":"", "note":""}로 답하세요.`;
      const response = await fetch(`${BASE}/api/generate`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ model, prompt, stream: false, format, options: { temperature: 0, num_ctx: 8192, num_predict: 500 } }),
        signal: AbortSignal.timeout(45000),
      });
      if (!response.ok) throw new Error(`Ollama HTTP ${response.status}`);
      const data = await response.json();
      let item;
      try { item = JSON.parse(data.response || "{}"); }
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
