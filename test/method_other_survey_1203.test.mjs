// 한 기사에 두 조사(국정수행 2504명·정당 1003명)가 나올 때 방법 숫자(2026-12-03 남은 빨강 재검토):
// "대통령 국정 수행 평가 조사 표본오차는 ±2.0%p로 응답률은 2.6%다"처럼 '조사' 뒤에 바로 낱말이 와도 다른 조사로 읽는다.
// 등록 기간 밖의 날이 2일 이상인 기간(23~27일 ↔ 26~27일)은 다른 조사, 하루만 다르면(26~28일) 날짜 오류로 그대로 빨강.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { reviewSources } from "../webservice/lib/review.mjs";

const registration = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "feedback-1203", "17383_registration.json"), "utf8"));
const review = text => reviewSources({ article: { text }, pdfs: { registration, questionnaire: { pages: [] }, statistics: { pages: [], table_values: [] } }, kind: "citation" });
const at = (findings, text, near, quote) => findings.find(f => f.article?.start === text.indexOf(quote, text.indexOf(near)));
const RED = /불일치/;
{
  const text = "리얼미터가 아시아경제 의뢰로 지난 26~27일 전국 18세 이상 1003명을 대상으로 실시한 정당 지지도 조사에서 민주당은 31.8%였다. "
    + "리얼미터가 지난 23~27일 전국 18세 이상 2504명을 대상으로 실시한 대통령 국정 수행 평가 조사에서 긍정 평가는 36.3%였다. "
    + "대통령 국정 수행 평가 조사 표본오차는 95% 신뢰수준에 ±2.0%p로 응답률은 2.6%다. 정당 지지도 조사 표본오차는 95% 신뢰수준에 ±3.1%p로 응답률은 2.9%다.";
  const f = review(text);
  assert.ok(!RED.test(at(f, text, "23~27일", "2504명").status));
  assert.equal(at(f, text, "국정 수행 평가 조사 표본오차", "2.0%p").comparisonReason, "other_survey");
  assert.equal(at(f, text, "국정 수행 평가 조사 표본오차", "2.6%").comparisonReason, "other_survey");
  assert.equal(at(f, text, "정당 지지도 조사 표본오차", "3.1%p").status, "충족·일치");
  assert.equal(at(f, text, "정당 지지도 조사 표본오차", "2.9%").status, "충족·일치");
}
// 어느 조사인지 안 적힌 방법 숫자: 다른 기간·표본 조사가 함께 나오면 회색, 아니면(한 조사 기사) 빨강 그대로
{
  const tail = "(자동응답 방식. 표본오차 95% 신뢰수준에 ±2.0%p. 응답률 2.9%.)";
  const two = "리얼미터가 지난 23~27일 전국 18세 이상 2504명을 대상으로 조사한 결과 긍정 평가는 36.3%였다. 정당 지지도는 민주당 31.8%였다. " + tail;
  assert.ok(!RED.test(at(review(two), two, "자동응답", "2.0%p").status));
  const one = "리얼미터가 지난 26~27일 전국 18세 이상 1003명을 대상으로 조사한 결과 민주당은 31.8%였다. " + tail;
  assert.equal(at(review(one), one, "자동응답", "2.0%p").status, "수치 불일치");
}
// 하루만 다른 기간("26~28일")은 기사 날짜 오류로 본다: 표본 크기는 그대로 대조(같으면 초록)
{
  const text = "이번 조사는 리얼미터가 지난 26~28일 전국 성인 1003명을 대상으로 무선 자동응답 방식으로 실시했다. 민주당은 31.8%였다.";
  assert.equal(at(review(text), text, "26~28일", "1003명").status, "충족·일치");
}
// 숫자 앞에 칸 이름이 없을 때 뒤에서 가져온 이름은 불확실한 연결: "…"를 넘으면 쓰지 않고, 가까워도 다르면 빨강 대신 회색
{
  let y = 0;
  const cell = (row, column, value) => ({ value, unit: "%", raw: String(value), table_title: "정당 지지도", row_label: row, column_label: column,
    page: 8, rect: [100, (y += 12), 120, y + 8], table_index: 0, table_id: "8:0", source: "detected_table" });
  const statistics = { pages: [], table_values: [cell("전체", "더불어민주당", 30.6), cell("전체", "국민의힘", 34.9)] };
  const run = text => reviewSources({ article: { text }, pdfs: { registration, questionnaire: { pages: [] }, statistics }, kind: "citation" });
  for (const text of ["수도권 ‘여당 심판론’ 60%…민주당, 차기 총선 참패 우려", "수도권 심판 여론 60% 민주당 참패 우려"]) {
    assert.ok(!RED.test(at(run(text), text, "60%", "60%")?.status ?? ""), text);
  }
  // 기준선과 견준 숫자("30%에도 미치지 못했다", "35%를 넘지 못했다")는 칸 값이 아니다(2026-12-03 굿모닝충청)
  for (const [text, q] of [["민주당 지지율은 30%에도 미치지 못했다.", "30%"], ["국민의힘 지지율은 35%를 넘지 못했다.", "35%"], ["민주당 지지율은 31%가 안 됐다.", "31%"]]) {
    assert.ok(!RED.test(at(run(text), text, q, q)?.status ?? ""), text);
  }
  // 정확한 값은 그대로 빨강을 잡는다
  assert.ok(RED.test(at(run("민주당 지지율은 32.1%였다."), "민주당 지지율은 32.1%였다.", "32.1%", "32.1%")?.status ?? ""));
}
console.log("두 조사 기사의 방법 숫자 시험 통과");
