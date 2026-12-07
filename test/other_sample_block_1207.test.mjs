// 2026-12-07 담당자 의견(조선비즈, 리얼미터 17393 정당 지지도 1007명): 기사 끝 조사 설명에 두 조사가 나란히 나온다.
// "대통령 국정 수행 평가는 … 2510명 대상 … 응답률 2.5%, 표본 오차 ±2.0%p다. 정당 지지도 조사는 … 1007명 … 응답률은 2.7% …"
// 앞 조사(2510명)의 응답률·표본오차는 이번 PDF에 원래 없는 정보라 빨강이 아니라 연보라(다른 조사)여야 한다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { reviewSources } from "../webservice/lib/review.mjs";

const dir = join(import.meta.dirname, "fixtures", "feedback-1207");
const registration = JSON.parse(readFileSync(join(dir, "17393_registration.json"), "utf8"));
const article = readFileSync(join(dir, "17393_article.txt"), "utf8");
const review = text => reviewSources({ article: { text }, pdfs: { registration, questionnaire: { pages: [] }, statistics: { pages: [], table_values: [] } }, kind: "citation" });
const at = (findings, text, near, quote) => findings.find(f => f.article?.start === text.indexOf(quote, text.indexOf(near)));
const RED = /불일치/;
const OTHER = "대통령 국정 수행 평가는", OWN = "정당 지지도 조사는 18세";
{
  const f = review(article);
  for (const q of ["2510명", "2.5%", "2.0%p"]) {
    const x = at(f, article, OTHER, q);
    assert.ok(!RED.test(x.status), `${q}: ${x.status}`);
    assert.equal(x.comparisonReason, "other_survey", q);
    assert.equal(x.outsidePdf, true, q);
  }
  for (const q of ["1007명", "2.7%", "3.1%p"]) assert.equal(at(f, article, OWN, q).status, "충족·일치", q);
}
// 이번 조사 설명 쪽 숫자가 틀리면 그대로 빨강
{
  const text = article.replace("응답률은 2.7%", "응답률은 2.8%").replace("±3.1%p다. 자세한", "±3.2%p다. 자세한");
  const f = review(text);
  assert.equal(at(f, text, OWN, "2.8%").status, "수치 불일치");
  assert.equal(at(f, text, OWN, "3.2%p").status, "수치 불일치");
}
// 조사가 하나뿐인 기사: 표본 수가 틀려도, 응답률이 틀려도 그대로 빨강(다른 조사로 넘기지 않는다)
{
  const text = "리얼미터가 아시아경제 의뢰로 전국 18세 이상 유권자 2510명을 대상으로 조사했다. 응답률 2.5%, 표본 오차는 95% 신뢰수준에서 ±2.0%p다.";
  const f = review(text);
  for (const q of ["2510명", "2.5%", "2.0%p"]) assert.equal(at(f, text, "리얼미터", q).status, "수치 불일치", q);
}
// 다른 표본 수가 응답률·표본오차 없이 지나가면(집단 인원 등) 이번 조사 설명으로 본다
{
  const text = "이 중 무당층 유권자 300명을 대상으로 따로 물었다. 정당 지지도 조사는 18세 이상 유권자 1007명 대상으로 응답률은 2.8%, 표본 오차는 95% 신뢰수준에서 ±3.1%p다.";
  assert.equal(at(review(text), text, "1007명", "2.8%").status, "수치 불일치");
}
console.log("다른 조사 설명 덩어리(표본 수가 다른 조사) 시험 통과");
