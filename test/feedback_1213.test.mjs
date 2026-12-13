// 2026-12-13 담당자 의견 — TV조선 기사(KSOI 17397) "긍정 평가는 37.7%" 회색.
// 결과통계표의 표 4가 21쪽에서 22쪽으로 이어지며 머리글과 '전체' 줄을 다시 찍어, 같은 표가 둘로 보였다.
// 이어진 쪽·같은 열·같은 '전체' 줄이면 같은 표로 보고, 기사 값과 정확히 같을 때만 초록.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { reviewSources } from "../webservice/lib/review.mjs";

const c = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, "fixtures", "feedback-1213", "case-17397.json.gz"))).toString("utf8"));
const review = text => reviewSources({ article: { text }, pdfs: c.pdfs, kind: "citation", siblings: [] });
const at = (findings, text, near, quote) => {
  const from = text.indexOf(near);
  assert.ok(from >= 0, `기사에서 '${near}'를 찾지 못함`);
  const f = findings.find(x => x.article?.start === text.indexOf(quote, from));
  assert.ok(f, `'${near}' 뒤 ${quote} 판정 없음`);
  return f;
};
const GREEN = "충족·일치", RED = "수치 불일치";
const bump = (text, near, quote, to) => { const i = text.indexOf(quote, text.indexOf(near)); return text.slice(0, i) + to + text.slice(i + quote.length); };

const f = review(c.article);
const cases = [
  ["국정운영에 대한 긍정 평가는", "37.7%", 21, "긍정평가"],
  ["부정 평가는", "58.8%", 21, "부정평가"],
  ["긍정적으로 평가한 사람은", "37.7%", 21, "긍정평가"],
  ["하락한", "32.8%", 19, "더불어민주당"],
  ["상승한", "38.3%", 19, "국민의힘"],
  ["이어 조국혁신당", "3.3%", 19, "조국혁신당"],
];
for (const [near, quote, page, column] of cases) {
  const x = at(f, c.article, near, quote);
  assert.equal(x.status, GREEN, `${near} ${quote}: ${x.detail}`);
  assert.equal(x.pdf.page, page); assert.equal(x.pdf.row, "전체"); assert.equal(x.pdf.column, column);
}
assert.equal(f.filter(x => x.status === RED).length, 0);

// 기사 숫자를 바꾸면 초록이 아니다(두 표 값이 같아도 기사와 다르면 그대로 확인 필요).
for (const [near, quote, to] of [["국정운영에 대한 긍정 평가는", "37.7%", "37.9%"], ["하락한", "32.8%", "33.8%"]]) {
  const t = bump(c.article, near, quote, to);
  assert.notEqual(at(review(t), t, near, to).status, GREEN, `${quote}→${to}가 초록이 됨`);
}

// 같은 표가 아닌 경우(한쪽 '전체' 줄 값 하나를 다르게)에는 예전처럼 어느 표인지 정하지 않는다.
{
  const pdfs = structuredClone(c.pdfs);
  const v = pdfs.statistics.table_values.find(v => v.page === 22 && v.row_label === "전체" && v.raw === "20.5");
  assert.ok(v, "22쪽 전체 줄 20.5 칸 없음");
  v.value = 21.5; v.raw = "21.5";
  const g = reviewSources({ article: { text: c.article }, pdfs, kind: "citation", siblings: [] });
  assert.notEqual(at(g, c.article, "국정운영에 대한 긍정 평가는", "37.7%").status, GREEN);
}
console.log("feedback_1213 통과");
