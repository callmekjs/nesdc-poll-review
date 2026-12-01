// 전국지표조사(NBS) 193호 결과통계표와 키즈맘 기사 회귀 테스트(2026-12-02 담당자 의견: "여전히 회색이 많아").
// 1) 표 선 없이 글자와 '-----' 줄로 그린 교차표를 표로 읽지 못해 21쪽에서 칸이 1개만 나왔다 → '-----' 조각 위치로 칸을 나눠 읽는다.
// 2) 합산 칸 'T2(①+②)'은 기사가 쓰는 말('잘하고있다', '올바른방향으로가고있다')로 이름을 붙인다. 늘 100인 '계' 칸은 뺀다.
// 3) 기사의 "전국지표조사(NBS)"를 다른 조사 이름으로 보아 숫자가 모두 '이번 조사인지 불확실'이 되고 AI 확인도 하지 않았다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { reviewSources } from "../webservice/lib/review.mjs";
import { aiConfirmTargets } from "../webservice/lib/aicells.mjs";

const FIX = join(import.meta.dirname, "fixtures", "17379");
const run = spawnSync(process.env.PYTHON || "python", [join(import.meta.dirname, "..", "webservice", "extract_pdf.py")],
  { input: JSON.stringify({ base64: readFileSync(join(FIX, "17379_3.pdf")).toString("base64") }), encoding: "utf8", maxBuffer: 200 * 1024 * 1024 });
assert.equal(run.status, 0, run.stderr);
const statistics = JSON.parse(run.stdout);
const registration = JSON.parse(readFileSync(join(FIX, "registration.json"), "utf8"));
const article = readFileSync(join(FIX, "kizmom_article.txt"), "utf8").replace(/\r\n/g, "\n");
const cells = statistics.table_values;
const value = (title, row, column) => {
  const hits = cells.filter(c => c.table_title === title && c.row_label === row && c.column_label === column);
  assert.equal(hits.length, 1, `${title} / ${row} / ${column}: ${hits.length}개`);
  return [hits[0].value, hits[0].unit];
};

// 1) 표 15개를 읽는다(원본과 대조한 값).
assert.ok(cells.length > 5000, `칸 ${cells.length}개`);
for (const title of ["국정운영 평가", "국정 방향성 평가", "정당지지도", "대법원장 탄핵 평가", "사회 갈등_1) 성별 갈등"]) assert.ok(cells.some(c => c.table_title === title), title);
assert.deepEqual(value("국정운영 평가", "전체", "잘하고있다"), [43, "%"]);
assert.deepEqual(value("국정운영 평가", "전체", "잘못하고있다"), [45, "%"]);
assert.deepEqual(value("국정운영 평가", "전체", "매우잘하고있다"), [18, "%"]);
assert.deepEqual(value("국정운영 평가", "서울", "잘하고있다"), [42, "%"]);
assert.deepEqual(value("국정운영 평가", "18-29세", "조사완료사례수"), [140, "명"]);
assert.deepEqual(value("국정운영 평가", "18-29세", "가중값적용사례수"), [145, "명"]);
assert.deepEqual(value("국정 방향성 평가", "전체", "올바른방향으로가고있다"), [42, "%"]);
assert.deepEqual(value("국정 방향성 평가", "전체", "잘못된방향으로가고있다"), [46, "%"]);
assert.deepEqual(value("정당지지도", "전체", "더불어민주당"), [35, "%"]);
assert.deepEqual(value("정당지지도", "전체", "국민의힘"), [23, "%"]);
assert.deepEqual(value("정당지지도", "전체", "지지하는정당이없다"), [34, "%"]);
// 여러 대분류에 같은 이름('모름/무응답')이 있으면 대분류 이름을 붙여 구분한다.
assert.ok(cells.some(c => c.row_label === "이념성향 모름/무응답"));
assert.ok(!cells.some(c => /^(?:계|합계)$/.test(c.column_label)), "'계' 칸은 빼야 함");
assert.ok(!cells.some(c => /[▣■]/.test(c.row_label)), "줄 이름의 장식 기호는 뺀다");

// 2) 기사 대조: 결과표에 있는 숫자는 초록, 빨강 없음.
const pdfs = { registration, questionnaire: { pages: [] }, statistics };
const review = text => reviewSources({ article: { text }, pdfs, kind: "initial" });
const findings = review(article).filter(f => f.id.startsWith("number-"));
const status = quote => findings.filter(f => f.article.quote === quote).map(f => f.status);
for (const quote of ["43%", "45%", "35%", "23%"]) assert.deepEqual(status(quote), ["충족·일치"], quote);
assert.ok(!findings.some(f => ["수치 불일치", "누락 의심"].includes(f.status)), "빨강 없음");
// 3) 숫자들이 이번 조사로 분류되어 AI 확인 대상이 된다(국정 방향성 42%·46%).
const asked = aiConfirmTargets(review(article)).map(f => f.article.quote);
for (const quote of ["42%", "46%"]) assert.ok(asked.includes(quote), `${quote} AI 대상 아님: ${asked}`);
// 숫자를 바꾸면 초록이 아니다.
for (const [from, to] of [["43%", "44%"], ["35%", "36%"], ["23%", "17%"]]) {
  const changed = review(article.replace(from, to)).filter(f => f.id.startsWith("number-") && f.article.quote === to);
  assert.ok(changed.length && changed.every(f => f.status !== "충족·일치"), `${to} 초록이면 안 됨`);
}
console.log("nbs_1202 tests passed");
