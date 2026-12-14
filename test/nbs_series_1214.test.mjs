// 2026-12-14 NBS(한국리서치 17399) 결과통계표: 본문 칸이 비어 숫자가 낱말로만 있는 교차표(extract_pdf.py word_grid_crosstab)와
// 표 제목 끝 이름으로 표를 고르는 나열("복지 정책 54%", "헌법재판소 47%", lib/numbers.mjs seriesTitle). 회색 → 초록만, 빨강 0.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { reviewSources } from "../webservice/lib/review.mjs";

const { pdfs, articles } = JSON.parse(gunzipSync(readFileSync(new URL("./fixtures/nbs-1214/case-17399.json.gz", import.meta.url))).toString());
const run = id => ({ text: articles[id], findings: reviewSources({ article: { text: articles[id] }, pdfs, kind: "citation", siblings: [] }) });
const results = Object.fromEntries(Object.keys(articles).map(id => [id, run(id)]));
const at = (id, snippet, quote) => {
  const { text, findings } = results[id];
  const base = text.indexOf(snippet);
  assert.ok(base >= 0, `${id} 기사에 '${snippet}' 없음`);
  const f = findings.find(x => x.article && x.article.start >= base && x.article.start < base + snippet.length && x.article.quote === quote);
  assert.ok(f, `${id} ${quote} 판정 없음`);
  return f;
};
const GREEN = "충족·일치";
// 새 표 읽기: 국정운영 평가 8쪽 지역 줄
assert.equal(at("news1", "서울에서 긍정 평가가 40%, 부정 평가가 51%", "40%").status, GREEN);
assert.equal(at("news1", "서울에서 긍정 평가가 40%, 부정 평가가 51%", "51%").status, GREEN);
assert.equal(at("news1", "긍정 평가(71%)", "71%").status, GREEN);
// 표 제목 끝 이름 나열
for (const [snippet, quote] of [["외교 정책 46%", "46%"], ["경제 정책 35%", "35%"], ["대북 정책 34%", "34%"], ["부동산 정책 30%", "30%"],
  ["헌법재판소 47%", "47%"], ["경찰 41%", "41%"], ["지방자치단체 40%", "40%"], ["공소청 26%", "26%"], ["국회 22%", "22%"]]) {
  assert.equal(at("news1", snippet, quote).status, GREEN, snippet);
}
// 빨강은 하나도 없다
for (const [id, { findings }] of Object.entries(results)) {
  const reds = findings.filter(f => f.article && ["수치 불일치", "내용 불일치"].includes(f.status));
  assert.equal(reds.length, 0, `${id} 빨강: ${reds.map(f => f.article.quote + " " + f.detail).join(" / ")}`);
}
console.log("nbs_series_1214 ok");
