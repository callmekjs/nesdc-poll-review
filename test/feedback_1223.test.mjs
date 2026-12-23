// 2026-12-23 의견·로그 분석 고침 시험
// ① 17422(미디어디펜스·고령군): 등록현황에 조사방법이 둘(무선 가상번호·유선 RDD)이면 선정방법 칸도 둘 다 읽는다 — 기사 "유선 RDD"는 빨강이 아니다
// ② 17420(한길리서치): 표 제목 없이 질문('문1) …')만 있는 결과표 — 장 제목 '통계표'도 제목 없음으로 보고, 질문 낱말은 조사를 떼고 찾는다,
//    합계 칸 '+잘함'은 '잘함', 보기 '아주 잘하고 있다' = 기사 '매우 잘하고 있다', 건강 검사는 질문 있는 표를 제목 못 읽음으로 세지 않는다
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { parseRegistration, checkSampling } from "../webservice/lib/fields.mjs";
import { compareNumbers } from "../webservice/lib/numbers.mjs";
import { pdfHealth } from "../webservice/lib/pdfhealth.mjs";

const GREEN = "충족·일치";

// ① 17422 등록현황(실제 글자 순서를 줄임)
{
  const reg = parseRegistration({ registration: { pages: [{ number: 2, method: "text", text:
    "표본의 크기 502 조사방법 무선 ARS 조사방법 1 80 % 피조사자 선정방법 조사대상 경상북도 고령군에 거주하는 만 18세 이상 남녀 무선전화번호 추출틀 가상번호 " +
    "표본 추출틀 전체 규모 9534 구축방법 SK(4802), KT(3132), LGU+(1600) 가입자 리스트로부터 무작위 추출 표본추출방법 통신사제공 피조사자 접촉현황 사용규모 9534 " +
    "응답률 10.5% 유선 ARS 조사방법 2 20 % 피조사자 선정방법 조사대상 경상북도 고령군에 거주하는 만 18세 이상 남녀 유선전화번호 추출틀 RDD 표본 추출틀 전체 " +
    "규모 29997 구축방법 3개 국번별 0001~9999까지 무작위 생성 및 추출 표본추출방법 RDD 기타 피조사자 접촉현황 사용규모 29997" }] } });
  assert.deepEqual([...reg.sampling.frames].sort(), ["RDD", "가상번호"]);
  const article = "이번 조사는 미디어디펜스가 여론조사공정㈜에 의뢰해 2026년 12월 21일과 22일 양일간 경상북도 고령군에 거주하는 만 18세 이상 남녀 502명을 대상으로 실시했다. " +
    "조사 방법은 구조화된 설문지를 이용한 무선 ARS 80%, 유선 RDD ARS 20% 방식으로 진행했다. 무선전화는 SKT·KT·LG유플러스 가입자 리스트에서 무작위 추출했으며, 유선전화는 3개 국번을 이용해 생성한 전화번호에서 무작위 추출했다.";
  const r = checkSampling(article, reg, "여론조사공정");
  assert.notEqual(r.status, "내용 불일치", r.detail);
  // 기사가 두 방법을 다른 문장에 나눠 적어도 둘 다 모은다 → 초록
  const both = checkSampling("조사는 무선 가상번호 ARS 80%, 유선 ARS 20%로 실시했다. 유선전화는 RDD 방식으로 추출했다.", reg, "여론조사공정");
  assert.equal(both.status, GREEN, both.detail);
  // 등록에 없는 방법만 적으면 여전히 빨강
  const single = parseRegistration({ registration: { pages: [{ number: 1, method: "text", text: "피조사자 선정방법 조사대상 전국 무선전화번호 추출틀 가상번호 피조사자 접촉현황" }] } });
  assert.equal(checkSampling("조사는 유선 RDD 방식으로 실시했다.", single, "여론조사공정").status, "내용 불일치");
}

// ② 17420 뉴스핌 기사 + 실제 한길리서치 결과통계표
{
  const { article, pdfs } = JSON.parse(gunzipSync(readFileSync(new URL("./fixtures/fb-1223/case-17420.json.gz", import.meta.url))).toString());
  const fs = compareNumbers(article.text, pdfs);
  const at = (before, quote) => {
    const i = article.text.indexOf(before + quote);
    assert.ok(i >= 0, before + quote);
    return fs.find(f => f.article?.start === i + before.length);
  };
  for (const [before, quote] of [
    ["국정수행 긍정평가는 ", "34.1%"], ["부정평가는 ", "65.0%"], ["'매우 잘하고 있다'는 ", "25.4%"], ["'매우 잘못하고 있다'는 ", "58.5%"],
    ["20대 이하 ", "33.5%"], ["▲서울 ", "25.2%"], ["국민의힘의 야당 역할에 대해서는 부정평가 ", "71.0%"],
  ]) {
    const f = at(before, quote);
    assert.equal(f?.status, GREEN, `${before}${quote} → ${f?.detail}`);
  }
  assert.ok(!fs.some(f => f.status === "수치 불일치"), "빨강 없음");
  const health = pdfHealth(pdfs.statistics);
  assert.equal(health.ok, true, JSON.stringify(health.problems));
  // 질문도 제목도 없으면 여전히 경고
  assert.equal(pdfHealth({ ...pdfs.statistics, table_values: pdfs.statistics.table_values.map(v => ({ ...v, table_title: "", table_question: undefined })) }).ok, false);
}
console.log("feedback_1223 ok");
