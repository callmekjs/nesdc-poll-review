// AI 더 잘 읽기 ②(2026-12-28): 숫자 확인 AI에 기사 제목·문단 첫 문장을 함께 보내기. 기본은 꺼짐(NESDC_AI_WIDE_CONTEXT=1로 켬).
// 끈 상태에서는 보내는 글과 저장 열쇠가 예전과 똑같아야 한다(비용·저장된 답 그대로).
import assert from "node:assert/strict";

const cell = (row, column, value) => ({ value, unit: "%", raw: String(value), table_title: "국정 평가", row_label: row, column_label: column, page: 5,
  rect: [10, 10, 20, 20], table_index: 0, table_id: "5:0", source: "detected_table" });
const pdfs = { statistics: { table_values: [cell("전체", "잘함", 36), cell("50대", "잘함", 49)] } };
const text = `李 지지율 36% 취임 후 최저\n\n연령별 국정 평가는 50대에서 가장 높았다. ${"이런 내용이 길게 이어진다. ".repeat(12)}50대가 49%였다.`;
const start = text.indexOf("49%");
const gray = () => [{ id: "number-1", item: "기사 수치", status: "추가 확인 필요", article: { start, end: start + 3, quote: "49%" },
  pdf: null, detail: "", comparisonReason: "unresolved_cell" }];

process.env.OPENAI_API_KEY = "test-key";
delete process.env.OPENAI_MODEL;
const { confirmNumbersWithAi, confirmTaskKey, wideContext } = await import("../webservice/lib/ai.mjs");
const originalFetch = globalThis.fetch;
let sent = [];
globalThis.fetch = async (_url, init) => {
  const body = JSON.parse(init.body);
  sent.push({ system: body.messages[0].content, user: JSON.parse(body.messages[1].content) });
  const answers = sent.at(-1).user.tasks.map(t => ({ id: t.id, kind: "cell", table_id: 0, row: "50대", column: "잘함" }));
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answers }) } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), { status: 200 });
};
try {
  // 문단 첫 문장이 숫자 앞 200자 밖에 있을 때만 lead를 붙인다.
  const near = wideContext(text, start);
  assert.equal(near.title, "李 지지율 36% 취임 후 최저");
  assert.equal(near.lead, "연령별 국정 평가는 50대에서 가장 높았다.");
  assert.equal(wideContext("제목\n짧은 문단 50대 49%", 12).lead, "");

  // 꺼짐(기본): 예전 그대로 — title·lead 없음, 열쇠도 예전 방식.
  delete process.env.NESDC_AI_WIDE_CONTEXT;
  await confirmNumbersWithAi({ text }, gray(), pdfs);
  assert.ok(!("title" in sent[0].user), "꺼졌는데 제목을 보냄");
  assert.ok(sent[0].user.tasks.every(t => !("lead" in t) && !("title" in t)));
  assert.ok(!sent[0].system.includes("lead는"));
  const oldTask = { before: text.slice(start - 200, start), target: "49%", after: text.slice(start + 3, start + 153) };
  assert.equal(confirmTaskKey("m", [], oldTask), confirmTaskKey("m", [], { ...oldTask }));

  // 켜짐: 제목은 묶음마다 한 번, 문단 첫 문장은 숫자마다.
  process.env.NESDC_AI_WIDE_CONTEXT = "1";
  await confirmNumbersWithAi({ text }, gray(), pdfs);
  assert.equal(sent[1].user.title, "李 지지율 36% 취임 후 최저");
  assert.equal(sent[1].user.tasks[0].lead, "연령별 국정 평가는 50대에서 가장 높았다.");
  assert.ok(!("title" in sent[1].user.tasks[0]));
  assert.ok(sent[1].system.includes("lead는"));
  // 켠 질문은 다른 열쇠(예전 저장 답을 잘못 쓰지 않음)
  assert.notEqual(confirmTaskKey("m", [], oldTask), confirmTaskKey("m", [], { ...oldTask, title: near.title, lead: near.lead }));
} finally {
  globalThis.fetch = originalFetch;
  delete process.env.OPENAI_API_KEY;
  delete process.env.NESDC_AI_WIDE_CONTEXT;
}
console.log("ai_wide_context_1228 ok");
