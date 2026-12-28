import assert from "node:assert/strict";
import { reviewSources, applyAiSuggestions } from "../webservice/lib/review.mjs";
import { suggestEvidence, suggestNumericEvidence } from "../webservice/lib/ai.mjs";
import { verifiedNumericLocation } from "../webservice/lib/numeric_examples.mjs";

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

// 기사 숫자는 PDF와 완벽히 일치해야 한다 — 칸이 확실하면 1.5 차이도 빨강(2026-11-25 사용자 정정, ±4 규칙 삭제)
const small = reviewSources({ article: { text: article.text.replace("41.5%", "43.0%") }, pdfs, kind: "initial" });
assert.equal(small.find(f => f.article?.quote === "43.0%").status, "수치 불일치");
// PDF가 기사보다 덜 자세히 적혀 있으면(PDF 42%, 기사 41.6%) PDF 반올림 안의 차이는 빨강으로 단정하지 않는다.
const coarse = structuredClone(pdfs);
coarse.statistics.table_values[0] = { ...coarse.statistics.table_values[0], value: 42, raw: "42%" };
const coarseFinding = reviewSources({ article: { text: article.text.replace("41.5%", "41.6%") }, pdfs: coarse, kind: "initial" }).find(f => f.article?.quote === "41.6%");
assert.equal(coarseFinding.status, "추가 확인 필요");
assert.match(coarseFinding.detail, /덜 자세히/);
assert.equal(reviewSources({ article: { text: article.text.replace("41.5%", "43.6%") }, pdfs: coarse, kind: "initial" }).find(f => f.article?.quote === "43.6%").status, "수치 불일치");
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
    : { article_quote: "없는 날짜", pdf_quote: "없는 PDF 문구", note: "fabricated" }) } }],
    usage: { prompt_tokens: 100, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 40 } } }) };
};
try {
  const ai = await suggestEvidence(article, pdfs, findings);
  assert.equal(ai.state, "used");
  assert.equal(ai.model, "gpt-5.4-mini");
  assert.equal(ai.suggestions.length, 1);
  assert.equal(ai.suggestions[0].pdf_quote, null);
  // 2026-12-28: 근거 찾기도 토큰 사용량을 남긴다(요청 2번 합계).
  assert.deepEqual(ai.usage, { prompt: 200, completion: 20, cached: 80 });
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

const shared = structuredClone(pdfs);
shared.statistics.table_values.push({ ...shared.statistics.table_values[0], context: "투표 의향 / 국민의힘", rect: [50, 20, 70, 40] });
const unclear = { text: "국민의힘 응답은 41.5%였다." };
const unresolved = reviewSources({ article: unclear, pdfs: shared, kind: "initial" }).find(f => f.id.startsWith("number-"));
assert.equal(unresolved.status, "추가 확인 필요", "같은 값이 다른 문항에도 있어도 일치 처리하지 않음");
assert.equal(unresolved.comparisonReason, "ambiguous_question");
assert.equal(unresolved.comparisonCandidates.length, 2);
assert.equal(unresolved.pdf, null);

const sameSurname = structuredClone(pdfs);
sameSurname.statistics.table_values = ["김민석", "김문수"].map((name, i) => ({
  ...pdfs.statistics.table_values[0], context: `개혁 방향 / ${name} 대표 방향에 동의`, rect: [10 + i * 40, 20, 30 + i * 40, 40],
}));
const abbreviated = reviewSources({ article: { text: "개혁 방향에서 김 대표 41.5%로 나타났다." }, pdfs: sameSurname, kind: "initial" })
  .find(f => f.id.startsWith("number-"));
assert.equal(abbreviated.status, "추가 확인 필요", "같은 성과 직함을 가진 두 응답은 약칭만으로 확정하지 않음");

const previousOptIn = process.env.NESDC_AI_NUMBER_EVIDENCE;
const previousKey = process.env.OPENAI_API_KEY;
process.env.OPENAI_API_KEY = "test-key";
let calls = 0;
let choice = { id: unresolved.id, index: 1, article_quote: "국민의힘 응답은" };
const evidenceCell = { page: 1, rect: [10, 20, 30, 40] };
const evidenceReview = { article: unclear, pdfs: { statistics: { table_values: [
  { ...evidenceCell, table_title: "정당 지지도", row_label: "전체", column_label: "국민의힘", source: "detected_table", unit: "%", value: 41.5 },
] } } };
const location = verifiedNumericLocation(evidenceReview, unresolved, evidenceCell, "충족·일치");
assert.deepEqual(location?.example, { excerpt: "국민의힘 응답은 [대상 수치]였다.", table: "정당 지지도", row: "전체", column: "국민의힘" });
assert.equal(verifiedNumericLocation(evidenceReview, unresolved, evidenceCell, "수치 불일치"), null);
assert.equal(verifiedNumericLocation(evidenceReview, unresolved, { ...evidenceCell, page: 12 }, "충족·일치"), null);
const examples = [{ ...location.example, table: "무관한 문항" }, location.example];
globalThis.fetch = async (_url, init) => {
  calls++;
  const request = JSON.parse(init.body);
  const [task] = JSON.parse(request.messages[1].content);
  assert.equal(task.cells.length, 2);
  assert.deepEqual(Object.keys(task.cells[0]), ["index", "table", "row", "column"]);
  assert.deepEqual(task.examples, [location.example]);
  return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ suggestions: [choice] }) } }] }) };
};
try {
  delete process.env.NESDC_AI_NUMBER_EVIDENCE;
  assert.deepEqual(await suggestNumericEvidence(unclear, [unresolved]), []);
  assert.equal(calls, 0);
  process.env.NESDC_AI_NUMBER_EVIDENCE = "1";
  const suggestions = await suggestNumericEvidence(unclear, [unresolved], examples);
  assert.equal(suggestions.length, 1);
  choice = { ...choice, index: 33 };
  assert.deepEqual(await suggestNumericEvidence(unclear, [unresolved], examples), []);
  choice = { ...choice, index: 0, article_quote: "실제 원문에 없는 근거" };
  assert.deepEqual(await suggestNumericEvidence(unclear, [unresolved], examples), []);
  applyAiSuggestions([unresolved], { suggestions }, unclear, shared);
  assert.deepEqual(unresolved.pdf.rect, [50, 20, 70, 40]);
  assert.equal(unresolved.status, "추가 확인 필요");
} finally {
  globalThis.fetch = originalFetch;
  if (previousOptIn === undefined) delete process.env.NESDC_AI_NUMBER_EVIDENCE;
  else process.env.NESDC_AI_NUMBER_EVIDENCE = previousOptIn;
  if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = previousKey;
}

console.log("webservice review tests passed");

// 2026-12-02 담당자 의견: "자세한 내용은 … 중앙선거여론조사심의위원회 홈페이지에서 확인할 수 있다"가 있으면 ⑤ 안내 항목은 충족이다.
// '선거여론조사심의위원회'만 있고 홈페이지 안내가 없으면 지금처럼 직접 확인(회색).
{
  const withHome = reviewSources({ article: { text: `${article.text}\n자세한 내용은 리서치뷰와 중앙선거여론조사심의위원회 홈페이지에서 확인할 수 있다.` }, pdfs, kind: "citation" });
  const ref = withHome.find(f => f.id === "check-nesdc_reference");
  assert.equal(ref.status, "충족·일치", ref.detail);
  const noHome = reviewSources({ article: { text: `${article.text}\n중앙선거여론조사심의위원회에 등록된 조사다.` }, pdfs, kind: "citation" });
  assert.notEqual(noHome.find(f => f.id === "check-nesdc_reference").status, "충족·일치");
}
console.log("webservice 12-02 nesdc reference tests passed");
