// 2026-12-28 친구 점검표: AI 비용 장부·하루 상한(lib/aibudget.mjs), 경력 확인 답 저장(C-05), 못 가져온 그림 수(R-06).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { usageUsd, aiCostItems, createAiLedger, WEB_SEARCH_USD } from "../webservice/lib/aibudget.mjs";
import { checkCareersWithAi } from "../webservice/lib/ai.mjs";
import { collectArticleImages } from "../webservice/lib/articleimages.mjs";

// 1) 금액: cached는 prompt 안에 포함 → 할인 단가로만 센다. gpt-5.4-mini 1백만 보낸 글(그중 40만 할인)+10만 답.
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
close(usageUsd({ prompt: 1e6, cached: 4e5, completion: 1e5 }, "gpt-5.4-mini"), 0.6 * 0.75 + 0.4 * 0.075 + 0.1 * 4.5);
close(usageUsd({ prompt: 1e6 }, "모르는-모델"), 2.5); // 모르는 모델은 gpt-5.4 값(넉넉히)

// 2) 결과의 ai 묶음에서 기능별로 모으기(모델은 가장 가까운 위 칸의 모델)
const ai = {
  state: "used", model: "gpt-5.4-mini", usage: { prompt: 1000, completion: 100, cached: 0 }, suggestions: [{ usage: { prompt: 9e9 } }],
  numberCheck: { model: "gpt-5.4-mini", usage: { prompt: 2000, completion: 200, cached: 500 } },
  numberRescue: { model: "gpt-5.4", usage: { prompt: 3000, completion: 300 } },
  careerCheck: { model: "gpt-5.4-mini", usage: { prompt: 10, completion: 1 }, searches: 3, items: [] },
  redCheck: { numbers: { model: "gpt-5.4-mini", usage: { prompt: 50, completion: 5 } }, missing: null },
  pageRead: { usage: { prompt: 0, completion: 0 } },
};
const items = aiCostItems(ai);
assert.deepEqual(items.map(i => [i.step, i.model]), [
  ["evidence", "gpt-5.4-mini"], ["numberCheck", "gpt-5.4-mini"], ["numberRescue", "gpt-5.4"], ["careerCheck", "gpt-5.4-mini"], ["redCheck.numbers", "gpt-5.4-mini"],
], "근거 후보(suggestions) 속 값·빈 사용량은 세지 않음");
close(items[3].usd, usageUsd({ prompt: 10, completion: 1 }, "gpt-5.4-mini") + 3 * WEB_SEARCH_USD);
assert.deepEqual(aiCostItems({ ai: { state: "used", model: "gpt-5.4-mini", usage: { prompt: 7, completion: 1 } } }, "gpt-5.4-mini", "initial").map(i => i.step), ["initial.ai"]);
assert.deepEqual(aiCostItems(null), []);
assert.deepEqual(aiCostItems({ state: "skipped", reason: "rules_only", model: null, suggestions: [] }), [], "규칙만 검토는 0");

// 3) 장부·하루 상한(한국 시간 날짜, 파일에 남아 서버를 다시 켜도 이어짐)
const dir = mkdtempSync(join(tmpdir(), "ledger-"));
try {
  let clock = Date.parse("2026-12-28T14:30:00Z"); // 한국 23:30
  const file = join(dir, "ai-ledger.json");
  const ledger = createAiLedger(file, { limitUsd: 1, now: () => clock });
  assert.equal(ledger.overLimit(), null);
  ledger.record([{ step: "numberCheck", model: "gpt-5.4-mini", prompt: 100, completion: 10, cached: 0, searches: 0, usd: 0.6 }]);
  assert.equal(ledger.overLimit(), null);
  ledger.record([{ step: "numberRescue", model: "gpt-5.4", prompt: 100, completion: 10, cached: 0, searches: 0, usd: 0.5 }], "ai_button");
  assert.deepEqual(ledger.overLimit(), { limitUsd: 1, spentUsd: 1.1 });
  ledger.record([{ step: "autoSearch", model: "gpt-5.4-mini", prompt: 1, completion: 1, cached: 0, searches: 1, usd: 0.01 }], "auto_search");
  await ledger.flush();
  const again = createAiLedger(file, { limitUsd: 1, now: () => clock });
  const day = again.report().days["2026-12-28"];
  assert.equal(day.reviews, 2, "자동 모드 기사 찾기는 검토 수에 넣지 않음");
  assert.equal(day.steps["numberCheck|gpt-5.4-mini"].calls, 1);
  assert.ok(again.overLimit(), "다시 켜도 오늘 쓴 금액이 이어짐");
  clock += 3600_000; // 한국 0:30 → 다음 날
  assert.equal(again.overLimit(), null, "한국 시간 0시에 풀림");
  assert.equal(createAiLedger(file, { limitUsd: 0, now: () => clock - 3600_000 }).overLimit(), null, "0이면 상한 없음");
  assert.ok(JSON.parse(readFileSync(file, "utf8")).days["2026-12-28"]);
} finally { rmSync(dir, { recursive: true, force: true }); }

// 4) 경력 확인 답 저장: 같은 질문이면 웹 검색을 다시 하지 않음. '못 찾음'은 저장하지 않음.
process.env.OPENAI_API_KEY ||= "test-key";
const store = new Map();
const cache = { get: async k => { if (!store.has(k)) throw new Error("없음"); return store.get(k); }, set: async (k, v) => { store.set(k, v); } };
const page = "<p>한라대학교 사회복지학과 박현숙 조교수</p>";
let asked = 0;
const request = async body => { asked++; const name = JSON.parse(body.input).후보;
  const answer = name === "박현숙" ? { verdict: "confirmed", quote: "한라대학교 사회복지학과 박현숙 조교수", url: "https://example.com/a", note: "" } : { verdict: "not_found", quote: "", url: "", note: "" };
  return { output: [{ type: "web_search_call" }, { type: "message", content: [{ type: "output_text", text: JSON.stringify(answer) }] }], usage: { input_tokens: 10, output_tokens: 2 } }; };
const lines = [{ id: "career-1", name: "박현숙", tense: "현", career: "한라대학교 조교수", election: "강원특별자치도교육감 선거", party: "" },
  { id: "career-2", name: "홍길동", tense: "현", career: "○○시의원", election: "강원특별자치도교육감 선거", party: "" }];
const ctx = { surveyDate: "2026-05-20 ~ 2026-05-21", region: "강원" };
const first = await checkCareersWithAi(lines, ctx, { loadPage: async () => page, request, cache });
assert.deepEqual(first.items.map(i => i.status), ["확인됨", "못 찾음"]);
assert.equal(asked, 2); assert.equal(store.size, 1, "확인됨만 저장");
const second = await checkCareersWithAi(lines, ctx, { loadPage: async () => page, request, cache });
assert.deepEqual(second.items.map(i => i.status), ["확인됨", "못 찾음"], "결과는 처음과 같음");
assert.equal(asked, 3, "저장된 줄은 다시 묻지 않음(못 찾음 줄만 다시)");
assert.equal(second.cached, 1); assert.equal(second.searches, 1);
assert.equal(second.items[0].id, "career-1");
await checkCareersWithAi(lines, { ...ctx, surveyDate: "2026-06-01 ~ 2026-06-02" }, { loadPage: async () => page, request, cache });
assert.equal(asked, 5, "조사일이 다르면 다른 질문");

// 5) 못 가져온 그림 수
const ok = { ok: () => true, url: () => "https://img.test/a.png", body: async () => Buffer.from("89504e470d0a1a0a" + "00".repeat(200), "hex") };
const fail = { ok: () => false };
const responses = new Map([["a", ok], ["b", fail]]);
const got = await collectArticleImages([{ src: "a", offset: 0 }, { src: "b", offset: 5 }, { src: "c", offset: 9 }], responses, async () => true);
assert.equal(got.length, 1); assert.equal(got.missed, 2, "응답 실패·응답 없음 2개");
console.log("ai_cost_1228 ok");
