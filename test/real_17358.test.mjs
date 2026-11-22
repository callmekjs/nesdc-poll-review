// 17358 원본 PDF 회귀 테스트. 기본은 test/fixtures/17358, 다른 폴더는 인자로 넘긴다.
// (2026-11-21 외부 검토 지적: 원본 PDF 테스트가 기본 테스트 명령에 빠져 있었다 → npm test에 포함)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { reviewSources } from "../webservice/lib/review.mjs";

const directory = process.argv[2] || join(import.meta.dirname, "fixtures", "17358");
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
  // 2026-11-21: 실제로 비교한 등록현황(_1) 칸을 가리킨다(이전엔 결과통계표 3쪽의 같은 문구).
  assert.equal(found.pdf.role, "registration", id);
  assert.ok(found.pdf.rect, id);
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
// 2026-11-22 QA: "30대 남성"·"20대 여성"처럼 결과표에 없는 교차 집단은 한쪽 행('남성'·'여성')과 같거나 달라도 판정하지 않는다.
for (const [text, quote] of [["30대 남성에서는 국민의힘 지지가 44.6%였다.", "44.6%"], ["20대 여성의 국민의힘 지지는 20.0%였다.", "20.0%"], ["남성 30대의 국민의힘 지지율은 44.6%였다.", "44.6%"]]) {
  const found = reviewSources({ article: { text }, pdfs, kind: "initial" }).find(item => item.article?.quote === quote);
  assert.equal(found.status, "추가 확인 필요", text);
  assert.match(found.detail, /교차 집단/);
}
for (const [text, quote] of [["30대에서는 국민의힘 40.9%였다.", "40.9%"], ["남성은 국민의힘 44.6%, 여성은 국민의힘 38.5%", "38.5%"]]) {
  assert.equal(reviewSources({ article: { text }, pdfs, kind: "initial" }).find(item => item.article?.quote === quote).status, "충족·일치", text);
}

// 2026-11-22 운영 확인(에브리뉴스 48877)에서 회색이던 표현:
// ① 평가 보기의 어미 차이('매우 잘하고 있다' ↔ 표 칸 '매우잘함'), 다른 표 행 이름 "매우 잘하고 있다"가 있어도 같은 응답
// ② 집단(값) 나열 뒤에 응답 이름이 한 번 나오는 문장 — 맞을 때만 초록, 틀리면 회색(빨강 단정 안 함)
const rated = reviewSources({ article: { text: "긍정평가는 35.0%('매우 잘하고 있다' 25.5% + '잘하는 편이다' 9.5%)였다. 부정평가는 61.9%('매우 잘못하고 있다' 51.3%)였다." }, pdfs, kind: "initial" });
for (const quote of ["25.5%", "51.3%"]) assert.equal(rated.find(item => item.article?.quote === quote).status, "충족·일치", quote);
assert.equal(reviewSources({ article: { text: "긍정평가는 35.0%('매우 잘하고 있다' 29.5%)였다." }, pdfs, kind: "initial" }).find(item => item.article?.quote === "29.5%").status, "수치 불일치");
const listed = "국민의힘 지지층 93.0%, 개혁신당 지지층 71.7%, 조국혁신당 지지층에서 59.4%로 각 정당의 '부정평가'가 앞섰다.";
const listedFindings = reviewSources({ article: { text: listed }, pdfs, kind: "initial" });
for (const quote of ["93.0%", "71.7%", "59.4%"]) assert.equal(listedFindings.find(item => item.article?.quote === quote).status, "충족·일치", quote);
assert.equal(reviewSources({ article: { text: listed.replace("93.0%", "99.0%") }, pdfs, kind: "initial" }).find(item => item.article?.quote === "99.0%").status, "추가 확인 필요");

// 결과통계표를 여러 프로세스로 나눠 추출해도(속도 개선) 한 프로세스로 추출한 것과 결과가 같다.
const single = spawnSync(process.env.PYTHON || "python", [join(import.meta.dirname, "..", "webservice", "extract_pdf.py")], {
  input: JSON.stringify({ base64: readFileSync(join(directory, "17358_3.pdf")).toString("base64") }), encoding: "utf8", maxBuffer: 50 * 1024 * 1024,
  env: { ...process.env, EXTRACT_WORKERS: "1" },
});
assert.deepEqual(JSON.parse(single.stdout), pdfs.statistics, "병렬 추출 결과가 한 프로세스 추출과 같아야 함");
console.log("17358 original PDF regression passed");
