// 결과통계표(_3)를 받지 못한 경우에도 등록현황(_1)·질문지(_2)만으로 검토한다(2026-11-23).
// 원칙: _1·_2로 대조할 수 있는 것은 그대로 판정하고, 결과 수치는 맞다·틀리다를 말하지 않고 회색으로 둔다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { reviewSources } from "../webservice/lib/review.mjs";
import { aiConfirmTargets, buildAiTables } from "../webservice/lib/aicells.mjs";
import { applyImageReadings } from "../webservice/lib/aiimages.mjs";
import { readImagesWithAi } from "../webservice/lib/ai.mjs";
import { computeAccuracy } from "../webservice/lib/accuracy.mjs";

const directory = join(import.meta.dirname, "fixtures", "17358");
const extract = number => {
  const raw = readFileSync(join(directory, `17358_${number}.pdf`));
  const result = spawnSync(process.env.PYTHON || "python", [join(import.meta.dirname, "..", "webservice", "extract_pdf.py")], {
    input: JSON.stringify({ base64: raw.toString("base64") }), encoding: "utf8", maxBuffer: 50 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout.slice(0, 300));
  return JSON.parse(result.stdout);
};
const registration = extract(1), questionnaire = extract(2), statistics = extract(3);
const two = { registration, questionnaire };
const three = { registration, questionnaire, statistics };

const text = "에브리뉴스 의뢰로 에브리리서치가 2026년 11월 13일 ~ 14일(양일간) 전국 1,000명을 대상으로 실시했다. "
  + "표본오차는 95% 신뢰수준에서 ±3.1%p다. 정당 지지도는 국민의힘 41.5%, 서울에서 국민의힘 99.9%였다.";
const withoutThree = reviewSources({ article: { text }, pdfs: two, kind: "initial", wirelessPercentage: 100 });
const withThree = reviewSources({ article: { text }, pdfs: three, kind: "initial", wirelessPercentage: 100 });
const quote = (list, value) => list.find(item => item.article?.quote === value);

// 1) _1로 대조되는 항목은 _3이 있을 때와 같은 판정
for (const id of ["check-date", "check-sample_size", "check-margin_of_error", "check-agency", "check-requester", "check-region", "check-method"]) {
  assert.equal(withoutThree.find(item => item.id === id).status, withThree.find(item => item.id === id).status, id);
}
for (const value of ["1,000명", "3.1%p"]) assert.equal(quote(withoutThree, value)?.status, quote(withThree, value)?.status, value);
assert.equal(quote(withoutThree, "1,000명")?.status, "충족·일치");

// 2) 등록현황과 다른 표본 수는 _3이 없어도 빨강
const wrongSample = reviewSources({ article: { text: text.replace("1,000명", "1,500명") }, pdfs: two, kind: "initial" });
assert.equal(quote(wrongSample, "1,500명").status, "수치 불일치");

// 3) 결과 수치는 값이 맞든 틀리든 회색이고 이유를 알려 준다
for (const value of ["41.5%", "99.9%"]) {
  const found = quote(withoutThree, value);
  assert.equal(found.status, "추가 확인 필요", value);
  assert.equal(found.comparisonReason, "statistics_unavailable", value);
  assert.match(found.detail, /결과통계표/, value);
  assert.equal(found.pdf, null, value);
}
assert.equal(quote(withThree, "41.5%").status, "충족·일치", "_3이 있으면 기존처럼 초록");
assert.ok(!withoutThree.some(item => item.pdf?.role === "statistics"), "없는 _3을 가리키면 안 됨");

// 4) ⑪ 질문내용은 어느 문항을 보도했는지 확정할 수 없어 회색
const questions = withoutThree.find(item => item.id === "check-questions");
assert.equal(questions.status, "추가 확인 필요");
assert.match(questions.detail, /결과통계표/);

// 5) AI 칸 고르기 대상이 아니며, 그림은 AI로 보내지 않고 안내만 남긴다
assert.deepEqual(aiConfirmTargets(withoutThree).filter(item => item.comparisonReason === "statistics_unavailable"), []);
assert.deepEqual(buildAiTables(two), []);
const images = [{ index: 0, offset: 0, caption: "", raw: Buffer.from("x"), type: "image/png" }];
const savedFetch = globalThis.fetch, savedKey = process.env.OPENAI_API_KEY;
let called = 0;
globalThis.fetch = async () => { called++; throw new Error("호출되면 안 됨"); };
process.env.OPENAI_API_KEY = "test-key";
const read = await readImagesWithAi({ text }, images, two);
globalThis.fetch = savedFetch;
if (savedKey === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = savedKey;
assert.equal(called, 0);
assert.equal(read.state, "no_statistics");
const applied = applyImageReadings(images, read.answers, two, text);
assert.equal(applied.findings.length, 0);
assert.match(images[0].note, /결과통계표/);

// 6) 대조하지 못한 결과 수치는 '맞은 판정'으로 세지 않는다
const accuracy = computeAccuracy([{ id: "r", created_at: "2026-11-23", completed_at: "2026-11-23", result: { findings: withoutThree } }], []);
assert.equal(accuracy.cases[0].total, withoutThree.filter(item => item.comparisonReason !== "statistics_unavailable").length);
assert.ok(accuracy.cases[0].total < withoutThree.length);

console.log("two-PDF review tests passed");
