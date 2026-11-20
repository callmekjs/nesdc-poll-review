// Optional regression against the original 17358 PDFs. Pass the directory containing 17358_1/2/3.pdf.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { reviewSources } from "../webservice/lib/review.mjs";

const directory = process.argv[2];
if (!directory) throw new Error("Usage: node test/real_17358.test.mjs <PDF directory>");
const pdfs = {};
for (const [role, number] of [["registration", 1], ["questionnaire", 2], ["statistics", 3]]) {
  const raw = readFileSync(join(directory, `17358_${number}.pdf`));
  const result = spawnSync(process.env.PYTHON || "python", [join(import.meta.dirname, "..", "webservice", "extract_pdf.py")], {
    input: JSON.stringify({ base64: raw.toString("base64") }), encoding: "utf8", maxBuffer: 50 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.stderr || result.stdout.slice(0, 300));
  pdfs[role] = JSON.parse(result.stdout);
}
assert.equal(pdfs.registration.page_count, 3);
assert.equal(pdfs.questionnaire.page_count, 2);
assert.equal(pdfs.statistics.page_count, 14);
const cell = pdfs.statistics.table_values.find(v => v.page === 12 && v.table_title === "정당 지지도" &&
  v.row_label === "전체" && v.column_label === "국민의힘");
assert.equal(cell?.value, 41.5);
assert.ok(cell.rect && cell.rect[0] > 0);

// This is a test sentence based on the reported article wording; it is not a captured article copy.
const article = { text: "조사는 2026년 11월 13일 ~ 14일(양일간) 전국 1,000명을 대상으로 실시했다. 표본오차는 95% 신뢰수준에서 ±3.1%p다. 정당 지지도는 국민의힘 41.5%." };
const findings = reviewSources({ article, pdfs, kind: "initial", wirelessPercentage: 100 });
for (const id of ["check-date", "check-sample_size", "check-margin_of_error"]) {
  const found = findings.find(item => item.id === id);
  assert.equal(found.status, "충족·일치", `${id}: ${found.detail}`);
  assert.equal(found.pdf.page, 3);
  assert.ok(found.pdf.rect);
}
const question = findings.find(item => item.id === "check-questions");
assert.equal(question.status, "추가 확인 필요");
assert.equal(question.pdf.page, 2);
assert.match(question.pdf.quote, /^Q03\./);
const number = findings.find(item => item.article?.quote === "41.5%");
assert.equal(number.status, "충족·일치");
assert.equal(number.pdf.page, 12);
assert.deepEqual(number.pdf.rect, cell.rect);
const regional = reviewSources({ article: { text: "서울에서 국민의힘 47.2%" }, pdfs, kind: "initial" })
  .find(item => item.article?.quote === "47.2%");
assert.equal(regional.status, "충족·일치");
assert.match(regional.detail, /서울/);
const mutated = reviewSources({ article: { text: "서울에서 국민의힘 41.5%" }, pdfs, kind: "initial" })
  .find(item => item.article?.quote === "41.5%");
assert.equal(mutated.status, "수치 불일치");
assert.match(mutated.detail, /서울/);
console.log("17358 original PDF regression passed");
