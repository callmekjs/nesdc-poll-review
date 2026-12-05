// 짧은 답 형식(2026-12-05 속도): AI가 표마다 열 이름을 한 번만 적고 줄마다 값만 적은 답을 예전 칸 형식으로 바꿔 판정한다.
// 열 수와 값 수가 다른 줄은 칸을 확정할 수 없어 버린다(빨강이나 틀린 초록을 만들지 않음).
import assert from "node:assert/strict";
import { compactToGroups, readImagesWithAi } from "../webservice/lib/ai.mjs";
import { applyImageReadings } from "../webservice/lib/aiimages.mjs";

assert.deepEqual(compactToGroups([
  { poll_name: "", table_id: 0, columns: ["잘하고있다", "잘못하고있다", "모름"], rows: [
    { row: "전체", raw: ["41", "50", "9"] },
    { row: "남성", raw: ["40", "", "8"] },
    { row: "여성", raw: ["42", "49"] },
  ] },
]), [
  { poll_name: "", table_id: 0, row: "전체", cells: [{ column: "잘하고있다", raw: "41" }, { column: "잘못하고있다", raw: "50" }, { column: "모름", raw: "9" }] },
  { poll_name: "", table_id: 0, row: "남성", cells: [{ column: "잘하고있다", raw: "40" }, { column: "모름", raw: "8" }] },
]);

const statistics = { table_values: [
  { page: 10, table_index: 0, table_title: "대통령 직무 수행 평가", row_label: "전체", column_label: "잘하고있다", value: 41, raw: "41", unit: "%", rect: [1, 2, 3, 4], source: "detected_table" },
  { page: 10, table_index: 0, table_title: "대통령 직무 수행 평가", row_label: "전체", column_label: "잘못하고있다", value: 50, raw: "50", unit: "%", rect: [5, 6, 7, 8], source: "detected_table" },
] };
const pdfs = { registration: { pages: [], fields: { agency: "한국갤럽조사연구소" } }, statistics };
const text = "한국갤럽 조사에서 이 대통령 직무 긍정 평가는 41%, 부정 평가는 50%였다.";
const savedFetch = globalThis.fetch;
process.env.OPENAI_API_KEY = "test-key";
const reply = content => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 });
let asked = null;
globalThis.fetch = async (_url, init) => {
  const body = JSON.parse(init.body);
  if (body.response_format.json_schema.name === "image_glance") return reply({ numbers: true });
  asked = body;
  return reply({ poll: "own", source_text: "한국갤럽", blocks: [{ poll_name: "", table_id: 0, columns: ["잘하고있다", "잘못하고있다"], rows: [{ row: "전체", raw: ["41%", "51%"] }] }] });
};
try {
  const images = [{ index: 0, offset: 5, caption: "", alt: "", raw: Buffer.from("chart"), type: "image/jpeg" }];
  const read = await readImagesWithAi({ text }, images, pdfs);
  assert.equal(asked.response_format.json_schema.name, "image_numbers_compact", "기본은 짧은 형식");
  assert.match(asked.messages[0].content, /blocks/);
  const applied = applyImageReadings(images, read.answers, pdfs, text);
  assert.equal(applied.stats.values, 2);
  assert.equal(applied.stats.confirmed, 1, "41%는 칸 값과 같아 초록");
  assert.equal(applied.findings.filter(f => /불일치/.test(f.status)).length, 0, "51%는 칸 값(50)과 달라도 빨강이 아니다");
  console.log("짧은 답 형식 시험 통과");
} finally {
  globalThis.fetch = savedFetch;
}
