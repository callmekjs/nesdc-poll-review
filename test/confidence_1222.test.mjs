// 2026-12-22 담당자 요청 — '95% 신뢰수준' 회색 고치기.
// ① "신뢰수준 95%에 표본오차는"(낱말이 숫자 앞) ② "표본오차 95%에 신뢰수준 ±3.1%p"·"표본오차 95%·신뢰수준 ±3.1%p"(순서 섞임)
// ③ "95% 신뢰구간"도 등록현황 신뢰수준과 대조한다.
// ④ 여러 조사 기사에서 다른 조사 설명 문장의 "95% 신뢰수준"은 회색이 아니라 다른 조사 값(연보라)이다.
import assert from "node:assert/strict";
import { reviewSources } from "../webservice/lib/review.mjs";
import { surveyProfile } from "../webservice/lib/surveys.mjs";

const page = text => ({ registration: { pages: [{ number: 1, method: "text", text, words: [] }] } });
const own = page("등록번호 17411 조사기관명 미디어토마토 조사의뢰자 뉴스토마토 조사지역 전국 조사일시 2026-12-14 조사대상 전국 만 18세 이상 남녀 "
  + "표본의 크기 전체 1032 조사방법 무선 ARS 조사방법 1 100 % 피조사자 선정방법 응답률 2.2% 95% 신뢰수준 ±3.1%p");
const lead = "미디어토마토가 뉴스토마토 의뢰로 14~15일 전국 18세 이상 1032명에게 조사했다. 무선 ARS 방식이며 응답률은 2.2%였다. ";
const confidence = (text, pdfs = own, siblings = []) => reviewSources({ article: { text }, pdfs, kind: "citation", siblings })
  .filter(f => f.article && /^95%$/.test(f.article.quote));

for (const tail of [
  "표본오차는 95% 신뢰수준에 ±3.1%p다.",             // 원래 되던 것
  "신뢰수준 95%에 표본오차는 ±3.1%p다.",             // ①
  "신뢰수준은 95%, 표본오차는 ±3.1%p다.",
  "표본오차 95%에 신뢰수준 ±3.1%p다.",               // ②
  "대통령 긍정평가의 95% 신뢰구간은 40~46%다.",       // ③
]) {
  const [f] = confidence(lead + tail);
  assert.ok(f, tail);
  assert.equal(f.status, "충족·일치", `${tail} → ${f.detail}`);
  assert.equal(f.registrationField, "confidence");
}
{ // ② 괄호 속 나열
  const [f] = confidence("미디어토마토가 뉴스토마토 의뢰로 14~15일 전국 18세 이상 1032명에게 조사했다(무선 ARS·응답률 2.2%·표본오차 95%·신뢰수준 ±3.1%p).");
  assert.equal(f.status, "충족·일치", f.detail);
}
// 등록현황과 다르면 초록이 아니다(신뢰수준 99%로 적은 기사)
assert.notEqual(confidence(lead + "신뢰수준 99%에 표본오차는 ±3.1%p다.").find(f => true)?.status, "충족·일치");
// 응답 비율 95%는 신뢰수준이 아니다
for (const tail of ["탄핵에 반대하는 응답자의 95%가 이 대통령을 부정 평가했다.", "신뢰구간 안에 모수가 있을 확률이 95%라는 뜻이다."]) {
  for (const f of confidence(lead + tail)) assert.notEqual(f.registrationField, "confidence", tail);
}

// ④ 여러 조사 기사: 다른 조사 문장의 신뢰수준은 연보라
{
  const other = page("등록번호 17410 조사기관명 한길리서치 조사의뢰자 쿠키뉴스 조사지역 전국 조사일시 2026-12-12 조사대상 전국 만 18세 이상 남녀 "
    + "표본의 크기 전체 1000 조사방법 무선 ARS 조사방법 1 100 % 피조사자 선정방법 응답률 2.3% 95% 신뢰수준 ±3.1%p");
  const text = "미디어토마토가 뉴스토마토 의뢰로 14~15일 전국 18세 이상 1032명에게 조사한 결과 국민의힘 44.1%였다. 응답률은 2.2%, 표본오차는 95% 신뢰수준에 ±3.1%p다.\n\n"
    + "한길리서치가 쿠키뉴스 의뢰로 12~14일 전국 18세 이상 1000명에게 조사한 결과 국민의힘 40.2%였다. 응답률은 2.3%, 표본오차는 95% 신뢰수준에 ±3.1%p다.";
  const found = confidence(text, own, [surveyProfile(other)]);
  assert.equal(found.length, 2);
  const [mine, theirs] = found.sort((a, b) => a.article.start - b.article.start);
  assert.equal(mine.status, "충족·일치", mine.detail);
  assert.ok(theirs.outsidePdf, `다른 조사 신뢰수준은 연보라: ${theirs.status} ${theirs.comparisonReason} ${theirs.detail}`);
  assert.notEqual(theirs.status, "충족·일치");
}
console.log("confidence_1222 ok");
