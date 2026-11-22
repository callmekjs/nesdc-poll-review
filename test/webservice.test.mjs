import assert from "node:assert/strict";
import { reviewSources, applyAiSuggestions } from "../webservice/lib/review.mjs";
import { suggestEvidence } from "../webservice/lib/ai.mjs";

const article = { text: "조사는 2026년 11월 13일~14일 전국 1,000명을 대상으로 실시했다. 95% 신뢰수준에서 ±3.1%p. 정당 지지도에서 국민의힘 41.5%." };
const page = { number: 1, text: "2026년 11월 13일~14일 1,000명 95% 신뢰수준에서 ±3.1%p", method: "text", words: [] };
const pdfs = {
  registration: { pages: [page] }, questionnaire: { pages: [page] },
  statistics: { pages: [page], table_values: [{ value: 41.5, raw: "41.5%", unit: "%", context: "정당 지지도 / 국민의힘", page: 1, rect: [10, 20, 30, 40], source: "detected_table" }] },
};
const findings = reviewSources({ article, pdfs, kind: "initial" });
assert.equal(findings.find(f => f.id === "check-date").article.quote, "2026년 11월 13일~14일");
assert.equal(findings.find(f => f.id === "check-date").status, "충족·일치");
assert.equal(findings.find(f => f.id === "check-sample_size").article.quote, "1,000명");
assert.equal(findings.find(f => f.id === "check-questions").status, "추가 확인 필요");
assert.equal(findings.find(f => f.article?.quote === "41.5%").status, "충족·일치");

const changed = reviewSources({ article: { text: article.text.replace("41.5%", "45.5%") }, pdfs, kind: "initial" });
assert.equal(changed.find(f => f.article?.quote === "45.5%").status, "수치 불일치");

// ±4 미만 차이는 "확인 필요"로만(단정 아님) — 2026-11-20 요청으로 복원
const small = reviewSources({ article: { text: article.text.replace("41.5%", "43.0%") }, pdfs, kind: "initial" });
assert.equal(small.find(f => f.article?.quote === "43.0%").status, "추가 확인 필요");
const ambiguous = structuredClone(pdfs);
ambiguous.statistics.table_values.push({ value: 49.5, raw: "49.5%", unit: "%", context: "정당 지지도 / 국민의힘", page: 1, rect: [50, 20, 70, 40], source: "detected_table" });
assert.equal(reviewSources({ article, pdfs: ambiguous, kind: "initial" }).find(f => f.article?.quote === "41.5%").status, "추가 확인 필요");

const originalFetch = globalThis.fetch;
let generateCount = 0;
process.env.OPENAI_API_KEY = "test-key";
globalThis.fetch = async (url, init) => {
  assert.ok(String(url).endsWith("/chat/completions"));
  assert.equal(init.headers.authorization, "Bearer test-key");
  const n = ++generateCount; // 요청 순서(동시에 보내도 응답을 읽는 시점과 무관하게)
  return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(n === 1
    ? { article_quote: "정당 지지도", pdf_quote: "없는 PDF 문구", note: "candidate" }
    : { article_quote: "없는 날짜", pdf_quote: "없는 PDF 문구", note: "fabricated" }) } }] }) };
};
try {
  const ai = await suggestEvidence(article, pdfs, findings);
  assert.equal(ai.state, "used");
  assert.equal(ai.model, "gpt-4.1-mini");
  assert.equal(ai.suggestions.length, 1);
  assert.equal(ai.suggestions[0].pdf_quote, null);
  const updated = applyAiSuggestions(findings, ai, article, pdfs);
  assert.equal(updated.find(f => f.id === "check-questions").article.quote, "정당 지지도");
  assert.equal(updated.find(f => f.id === "check-questions").status, "추가 확인 필요");
  delete process.env.OPENAI_API_KEY;
  const noKey = await suggestEvidence(article, pdfs, findings);
  assert.equal(noKey.state, "unavailable");
  assert.match(noKey.reason, /OPENAI_API_KEY/);
} finally { globalThis.fetch = originalFetch; }

// AI가 구절을 찾아도 판정(status)은 바꾸지 않는다 — 참고 정보만 덧붙인다(2026-11-20 수정)
const missingFinding = [{ id: "check-region", item: "조사지역", status: "누락 의심", detail: "기사에서 관련 표현을 찾지 못했습니다.", article: null, pdf: null }];
const aiFoundSomething = { suggestions: [{ id: "check-region", article_quote: "정당 지지도", pdf_quote: null }] };
const stillMissing = applyAiSuggestions(missingFinding, aiFoundSomething, article, pdfs);
assert.equal(stillMissing[0].status, "누락 의심");
assert.ok(stillMissing[0].article);
assert.match(stillMissing[0].detail, /참고/);

// 같은 문구가 PDF 한 쪽에 여러 번 나오면 "여러 번 나옴"을 알려준다(2026-11-20 추가)
const repeatedPage = { number: 1, text: "표본오차는 ±3.1%p다. ... (표 2) 표본오차는 ±3.1%p다.", method: "text", words: [] };
const repeated = reviewSources({ article: { text: "표본오차는 ±3.1%p다." }, pdfs: { registration: { pages: [repeatedPage] }, questionnaire: { pages: [repeatedPage] }, statistics: { pages: [repeatedPage], table_values: [] } }, kind: "initial" });
assert.match(repeated.find(f => f.id === "check-margin_of_error").detail, /여러 번 나와/);

console.log("webservice review tests passed");
