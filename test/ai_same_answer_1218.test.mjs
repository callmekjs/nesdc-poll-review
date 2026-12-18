// 같은 질문엔 같은 답(2026-12-18 담당자 결정): AI 숫자 칸 고르기 답을 저장해 다시 검토할 때 그대로 쓴다.
import assert from "node:assert/strict";
import { applyAiCellPicks } from "../webservice/lib/aicells.mjs";

const cell = (row, column, value) => ({ value, unit: "%", raw: String(value), table_title: "국정 평가", row_label: row, column_label: column, page: 5,
  rect: [10, 10, 20, 20], table_index: 0, table_id: "5:0", source: "detected_table" });
const pdfs = { statistics: { table_values: [cell("전체", "잘함", 29.8), cell("민주당", "잘함", 61.6), cell("민주당", "잘못함", 37.2)] } };
const gray = (id, quote, start) => ({ id, item: "기사 수치", status: "추가 확인 필요", article: { start, end: start + quote.length, quote },
  pdf: null, detail: "대응하는 결과통계표 칸을 확정하지 못했습니다.", comparisonReason: "unresolved_cell" });
const text = "민주당 지지층 긍정률은 61.6%, 부정률은 37.2%였다.";
const fresh = () => [gray("number-3", "61.6%", text.indexOf("61.6%")), gray("number-4", "37.2%", text.indexOf("37.2%"))];

process.env.OPENAI_API_KEY = "test-key";
delete process.env.OPENAI_MODEL;
const { confirmNumbersWithAi } = await import("../webservice/lib/ai.mjs");
const originalFetch = globalThis.fetch;
let calls = 0, asked = [];
globalThis.fetch = async (_url, init) => {
  calls++;
  const { tasks } = JSON.parse(JSON.parse(init.body).messages[1].content);
  asked.push(...tasks.map(t => t.target));
  const answers = tasks.map(t => t.target === "61.6%" ? { id: t.id, table_id: 0, row: "민주당", column: "잘함" }
    : t.target === "37.2%" ? { id: t.id, table_id: 0, row: "민주당", column: "잘못함" } : { id: t.id, table_id: -1, row: "", column: "" });
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answers }) } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 });
};
const store = new Map();
const cache = { get: async key => { if (!store.has(key)) throw new Error("없음"); return store.get(key); }, set: async (key, value) => { store.set(key, value); } };
try {
  // 처음: AI에 묻고 답을 저장한다.
  const first = fresh();
  const r1 = await confirmNumbersWithAi({ text }, first, pdfs, { cache });
  assert.equal(calls, 1); assert.equal(r1.cached, 0); assert.equal(store.size, 2);
  applyAiCellPicks(first, r1.picks, r1.tables, text);

  // 다시 검토: AI를 부르지 않고 같은 답 → 같은 결과. 숫자 번호(id)가 달라져도 질문이 같으면 같은 답.
  const again = fresh().map((f, k) => ({ ...f, id: `number-${10 + k}` }));
  const r2 = await confirmNumbersWithAi({ text }, again, pdfs, { cache });
  assert.equal(calls, 1, "다시 검토 때 AI를 부르지 않음");
  assert.equal(r2.cached, 2);
  assert.deepEqual(r2.picks.map(p => p.id).sort(), ["number-10", "number-11"]);
  applyAiCellPicks(again, r2.picks, r2.tables, text);
  assert.deepEqual(again.map(f => [f.status, f.detail]), first.map(f => [f.status, f.detail]), "같은 판정");
  const strip = p => p.map(({ id, ...rest }) => rest);
  assert.deepEqual(strip(r2.picks), strip(r1.picks), "같은 답");

  // 앞뒤 글이 바뀌면 다른 질문 → 새로 묻는다. 다른 모델도 새로 묻는다.
  const changed = "국민의힘 지지층 긍정률은 61.6%였다.";
  asked = [];
  await confirmNumbersWithAi({ text: changed }, [gray("number-1", "61.6%", changed.indexOf("61.6%"))], pdfs, { cache });
  assert.equal(calls, 2); assert.deepEqual(asked, ["61.6%"]);
  await confirmNumbersWithAi({ text }, fresh(), pdfs, { cache, model: "gpt-5.4" });
  assert.equal(calls, 3, "다른 모델은 따로 묻는다");

  // 답이 없던 숫자(AI가 모르겠다)·실패한 묶음은 저장하지 않는다.
  const before = store.size;
  globalThis.fetch = async () => { calls++; return new Response("x", { status: 500 }); };
  const odd = "무당층은 12.3%였다.";
  const r3 = await confirmNumbersWithAi({ text: odd }, [gray("number-0", "12.3%", odd.indexOf("12.3%"))], pdfs, { cache });
  assert.equal(r3.state, "unavailable"); assert.equal(store.size, before);

  // 저장소가 없으면 예전처럼 매번 묻는다.
  calls = 0;
  globalThis.fetch = async (_url, init) => { calls++; const { tasks } = JSON.parse(JSON.parse(init.body).messages[1].content);
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answers: tasks.map(t => ({ id: t.id, table_id: -1, row: "", column: "" })) }) } }] }), { status: 200 }); };
  await confirmNumbersWithAi({ text }, fresh(), pdfs); await confirmNumbersWithAi({ text }, fresh(), pdfs);
  assert.equal(calls, 2);
} finally {
  globalThis.fetch = originalFetch;
  delete process.env.OPENAI_API_KEY;
}
console.log("ai_same_answer_1218 ok");
