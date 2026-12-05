// 그림 먼저 훑어보기(2026-11-29 담당자 요청: AI는 꼭 필요한 부분만 읽기).
// 사진·썸네일은 작게 한 번만 보고 끝내고, 숫자 그림표만 결과표 목록과 함께 자세히 읽는다.
// 훑어보기가 실패하면 예전처럼 자세히 읽는다.
import assert from "node:assert/strict";
import { readImagesWithAi } from "../webservice/lib/ai.mjs";
import { applyImageReadings } from "../webservice/lib/aiimages.mjs";

const statistics = { table_values: [
  { page: 10, table_index: 0, table_title: "대통령 직무 수행 평가", row_label: "전체", column_label: "잘하고있다", value: 41, raw: "41", unit: "%", rect: [1, 2, 3, 4], source: "detected_table" },
  { page: 10, table_index: 0, table_title: "대통령 직무 수행 평가", row_label: "전체", column_label: "잘못하고있다", value: 50, raw: "50", unit: "%", rect: [5, 6, 7, 8], source: "detected_table" },
] };
const pdfs = { registration: { pages: [], fields: { agency: "한국갤럽조사연구소" } }, statistics };
const text = "한국갤럽 조사에서 이 대통령 직무 긍정 평가는 41%, 부정 평가는 50%였다.";
const image = (index, raw) => ({ index, offset: 5, caption: "", alt: "", raw: Buffer.from(raw), type: "image/jpeg" });

const savedFetch = globalThis.fetch, savedKey = process.env.OPENAI_API_KEY;
process.env.OPENAI_API_KEY = "test-key";
const calls = [];
const reply = content => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 7, completion_tokens: 3 } }), { status: 200 });
let glanceFails = false;
globalThis.fetch = async (_url, init) => {
  const body = JSON.parse(init.body);
  const kind = body.response_format.json_schema.name;
  const picture = body.messages[1].content.find(part => part.type === "image_url").image_url;
  const isPhoto = Buffer.from(picture.url.split(",")[1], "base64").toString() === "photo";
  calls.push({ kind, detail: picture.detail, isPhoto, hasTables: body.messages[1].content[0].text.includes("tables") });
  if (kind === "image_glance") {
    if (glanceFails) return new Response("err", { status: 500 });
    return reply({ numbers: !isPhoto });
  }
  return reply({ poll: "own", source_text: "한국갤럽", groups: [{ poll_name: "", table_id: 0, row: "전체", cells: [{ column: "잘하고있다", raw: "41%" }] }] });
};
try {
  // 1) 사진은 훑어보기(작은 그림, 결과표 없음)만 하고, 그림표만 자세히 읽는다.
  const images = [image(0, "photo"), image(1, "chart")];
  const read = await readImagesWithAi({ text }, images, pdfs);
  const full = calls.filter(call => call.kind.startsWith("image_numbers"));
  assert.equal(calls.filter(call => call.kind === "image_glance").length, 2);
  assert.ok(calls.filter(call => call.kind === "image_glance").every(call => call.detail === "low" && !call.hasTables));
  assert.equal(full.length, 1);
  assert.equal(full[0].isPhoto, false);
  assert.equal(read.glanced, 1);
  const applied = applyImageReadings(images, read.answers, pdfs, text);
  assert.match(images[0].note, /사진/);
  assert.equal(applied.stats.confirmed, 1, "그림표의 41%는 초록");
  assert.equal(applied.findings.filter(f => f.image.index === 0).length, 0, "사진에서는 숫자를 만들지 않는다");

  // 2) 훑어보기가 실패하면 예전처럼 자세히 읽는다.
  calls.length = 0; glanceFails = true;
  const fallback = await readImagesWithAi({ text }, [image(0, "photo")], pdfs);
  assert.equal(calls.filter(call => call.kind.startsWith("image_numbers")).length, 1);
  assert.equal(fallback.answers[0].state, "ok");

  // 3) NESDC_AI_IMAGE_GLANCE=0이면 훑어보기 없이 예전처럼 읽는다.
  calls.length = 0; glanceFails = false; process.env.NESDC_AI_IMAGE_GLANCE = "0";
  await readImagesWithAi({ text }, [image(0, "photo")], pdfs);
  assert.deepEqual(calls.map(call => call.kind), ["image_numbers_compact"]);
} finally {
  globalThis.fetch = savedFetch;
  delete process.env.NESDC_AI_IMAGE_GLANCE;
  if (savedKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = savedKey;
}
console.log("aiglance tests passed");
