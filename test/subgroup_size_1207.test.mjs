// 2026-12-07 담당자 의견 2건(리얼미터 17393 정당 지지도 1007명):
// ① 청년일보 "전국 만 18세 이상 1천7명에게" — '만 18세 이상'도 전체 표본 수 표지(회색 → 초록).
// ② 경북매일 "대구·경북의 실제 응답자는 88명" — 전체 표본(1007명)과 비교해 거짓 빨강이었다. 그 지역 줄의 조사완료사례수(88)다.
//    리얼미터 응답자 특성 표는 지역 이름을 "대 구 / 경 북"처럼 띄어 적어 지역 줄로 알아보지 못했다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { reviewSources } from "../webservice/lib/review.mjs";
import { rowForms } from "../webservice/lib/numbers.mjs";

const dir = join(import.meta.dirname, "fixtures", "feedback-1207b");
const pdfs = JSON.parse(readFileSync(join(dir, "17393_pdfs.json"), "utf8"));
const review = text => reviewSources({ article: { text }, pdfs, kind: "citation" });
const find = (findings, text, quote, near = quote) => findings.find(f => f.article?.start === text.indexOf(quote, text.indexOf(near)));
const RED = /불일치/;

// ① '만 18세 이상 1천7명'
{
  const text = readFileSync(join(dir, "youthdaily.txt"), "utf8");
  const x = find(review(text), text, "1천7명");
  assert.equal(x.status, "충족·일치", x.detail);
  assert.match(x.item, /표본의 크기/);
}
// ② 지역 응답자 수 88명 → 응답자 특성 표 대구/경북 조사완료사례수
{
  const text = readFileSync(join(dir, "kbmaeil.txt"), "utf8");
  const f = review(text);
  const x = find(f, text, "88명");
  assert.equal(x.status, "충족·일치", x.detail);
  assert.match(x.pdf.table, /응답자 특성/);
  assert.match(x.pdf.column, /조사완료사례수/);
  assert.equal(find(f, text, "1007명").status, "충족·일치");
  // 틀린 인원수는 빨강이 아니어야 한다(전체 표본과 비교하지 않음; 가중값 기준일 수도 있어 단정 안 함)
  const wrong = text.replace("응답자는 88명", "응답자는 90명");
  assert.ok(!RED.test(find(review(wrong), wrong, "90명").status));
}
// '60세 이상 312명'처럼 연령 집단은 전체 표본 표지가 아니다
{
  const text = "전국 60세 이상 312명이 응답했다.";
  const x = find(review(text), text, "312명");
  assert.ok(!x || !/표본의 크기/.test(x.item), x?.item);
}
// 띄어 쓴 지역 줄 이름도 지역으로 알아본다
assert.ok([...rowForms("대 구 / 경 북").forms].includes("대구"));
assert.equal(rowForms("대 구 / 경 북").demographic, true);
console.log("집단 응답자 수·만 18세 이상 표본 수 시험 통과");

// ③ 한국경제(2026-12-07 저녁): "대통령 국정수행 평가의 응답률은 2.5%, 표본오차는 … ±2.0%포인트다. 정당 지지도 조사의 응답률은 2.7% …"
//    '조사' 없이 '국정수행 평가의'로 적은 다른 조사 숫자가 빨강이었다 → 연보라(다른 조사). "임의번호"는 RDD.
{
  const text = readFileSync(join(dir, "hankyung.txt"), "utf8");
  const initial = t => reviewSources({ article: { text: t }, pdfs, kind: "initial" }); // 첫 보도: 필수 항목(⑨ 응답률 등)도 본다
  const f = initial(text);
  for (const q of ["2.5%", "2.0%포인트"]) {
    const x = find(f, text, q, "국정수행 평가의 응답률");
    assert.equal(x.comparisonReason, "other_survey", `${q}: ${x.status}`);
  }
  for (const q of ["2.7%", "3.1%포인트"]) assert.equal(find(f, text, q, "정당 지지도 조사의 응답률").status, "충족·일치", q);
  assert.equal(f.find(x => x.id === "check-response_rate").status, "충족·일치");
  assert.equal(f.find(x => x.id === "check-margin_of_error").status, "충족·일치");
  assert.equal(f.find(x => x.id === "check-sampling_method").status, "충족·일치");
  // 이번 조사 쪽 응답률이 틀리면 그대로 빨강
  const wrong = text.replace("정당 지지도 조사의 응답률은 2.7%", "정당 지지도 조사의 응답률은 2.9%");
  assert.equal(find(initial(wrong), wrong, "2.9%").status, "수치 불일치");
}
console.log("'조사' 없는 다른 조사 응답률·임의번호 시험 통과");

// ④ TV조선(2026-12-07 밤): "… 더불어민주당 32.2%, 국민의힘은 42.7%을 기록했다.(문단 끝) 양당 간 격차는 10.5%p로" — 문단이 바뀌어도
//    '격차'라고 밝힌 숫자는 바로 앞 문단 끝 문장의 두 숫자 차이로 확인(회색 → 초록). 조사일 빨강은 기사 오류라 유지, 설명은 기사 표현 그대로.
{
  const text = readFileSync(join(dir, "tvchosun.txt"), "utf8");
  const f = reviewSources({ article: { text }, pdfs, kind: "initial" });
  assert.equal(find(f, text, "10.5%p").status, "충족·일치");
  const date = f.find(x => x.id === "check-date");
  assert.equal(date.status, "수치 불일치");
  assert.match(date.detail, /'지난 달 30일에서 이달 4일까지'/);
  // 격차가 틀리면 초록이 아니다(빨강도 아님)
  const wrong = text.replace("격차는 10.5%p", "격차는 10.9%p");
  assert.notEqual(find(reviewSources({ article: { text: wrong }, pdfs, kind: "initial" }), wrong, "10.9%p").status, "충족·일치");
}
console.log("문단 넘어 격차·조사일 설명 시험 통과");
