// AI 시간 상한(2026-12-05 담당자 요청 '결과를 더 빨리'): 그림 하나·표 쪽 하나를 읽는 시간에 상한을 둔다.
// 상한 안에 끝난 그림은 그대로 초록 판정을 하고, 못 끝낸 그림은 '시간 초과'로 회색(직접 확인)으로 남긴다. 빨강은 만들지 않는다.
import assert from "node:assert/strict";
process.env.NESDC_AI_IMAGE_LIMIT_MS = "300";
process.env.NESDC_AI_PAGE_LIMIT_MS = "300";
const { readImagesWithAi, readTablePagesWithAi } = await import("../webservice/lib/ai.mjs");
const { applyImageReadings } = await import("../webservice/lib/aiimages.mjs");

const statistics = { table_values: [
  { page: 10, table_index: 0, table_title: "대통령 직무 수행 평가", row_label: "전체", column_label: "잘하고있다", value: 41, raw: "41", unit: "%", rect: [1, 2, 3, 4], source: "detected_table" },
] };
const pdfs = { registration: { pages: [], fields: { agency: "한국갤럽조사연구소" } }, statistics };
const text = "한국갤럽 조사에서 이 대통령 직무 긍정 평가는 41%였다.";
const image = (index, raw) => ({ index, offset: 5, caption: "", alt: "", raw: Buffer.from(raw), type: "image/jpeg" });
const reply = content => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
// 신호(signal)가 끊기면 바로 멈추는 느린 응답.
const slow = (signal, ms, value) => new Promise((resolve, reject) => {
  const t = setTimeout(() => resolve(value), ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); reject(signal.reason); });
});

const savedFetch = globalThis.fetch;
process.env.OPENAI_API_KEY = "test-key";
globalThis.fetch = async (_url, init) => {
  const body = JSON.parse(init.body);
  const kind = body.response_format.json_schema.name;
  if (kind === "image_glance") return reply({ numbers: true });
  if (kind === "page_tables") return slow(init.signal, 5000, reply({ tables: [] }));
  const picture = body.messages[1].content.find(part => part.type === "image_url").image_url;
  const name = Buffer.from(picture.url.split(",")[1], "base64").toString();
  const answer = reply({ poll: "own", source_text: "한국갤럽", groups: [{ poll_name: "", table_id: 0, row: "전체", cells: [{ column: "잘하고있다", raw: "41%" }] }] });
  return name === "slow" ? slow(init.signal, 5000, answer) : answer;
};
try {
  const started = Date.now();
  const images = [image(0, "fast"), image(1, "slow")];
  const read = await readImagesWithAi({ text }, images, pdfs);
  assert.ok(Date.now() - started < 2500, "느린 그림을 상한(0.3초)까지만 기다린다");
  assert.equal(read.state, "used");
  assert.equal(read.timedOut, 1);
  assert.deepEqual(read.answers.map(a => a.state), ["ok", "timeout"]);
  const applied = applyImageReadings(images, read.answers, pdfs, text);
  assert.equal(applied.stats.confirmed, 1, "시간 안에 읽은 그림은 그대로 초록");
  assert.equal(applied.stats.timedOut, 1);
  assert.match(images[1].note, /제한 시간/);
  assert.equal(applied.findings.filter(f => f.image.index === 1).length, 0, "시간 초과 그림은 판정을 만들지 않는다(빨강 없음)");

  // 모든 그림이 시간 초과면 이유를 쉬운 말로 남긴다.
  const allSlow = await readImagesWithAi({ text }, [image(0, "slow")], pdfs);
  assert.equal(allSlow.state, "unavailable");
  assert.match(allSlow.reason, /제한 시간/);

  // 표 쪽 읽기도 상한까지만 기다리고, 실패한 쪽은 failed(저장하지 않음)로 돌려준다.
  const pageStarted = Date.now();
  const pages = await readTablePagesWithAi([{ page: 3, images: ["AAAA"] }]);
  assert.ok(Date.now() - pageStarted < 2500);
  assert.equal(pages.pages[0].state, "failed");
  assert.match(pages.reason, /제한 시간/);
  console.log("AI 시간 상한 시험 통과");
} finally {
  globalThis.fetch = savedFetch;
}
