// 2026-12-14 자동 검토(갤럽 17400, 기사 244건) 거짓 빨강 정리. 갤럽 결과표 하나로 여러 기사 글을 판정한다.
// 빨강이던 숫자가 초록(맞는 칸) 또는 회색·연보라(단정하지 않음)로 바뀌었는지, 진짜 오류(아주경제 1000명)는 빨강으로 남는지 본다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { reviewSources } from "../webservice/lib/review.mjs";

const { pdfs, articles } = JSON.parse(gunzipSync(readFileSync(new URL("./fixtures/auto-1214/case-17400.json.gz", import.meta.url))).toString());
const cache = new Map();
const run = id => {
  if (!cache.has(id)) cache.set(id, reviewSources({ article: { text: articles[id] }, pdfs, kind: "citation", siblings: [] }));
  return { text: articles[id], findings: cache.get(id) };
};
const at = (id, snippet, quote) => {
  const { text, findings } = run(id);
  const base = text.indexOf(snippet);
  assert.ok(base >= 0, `${id} 기사에 '${snippet}' 없음`);
  const f = findings.find(x => x.article && x.article.start >= base && x.article.start < base + snippet.length && x.article.quote === quote);
  assert.ok(f, `${id} ${quote} 판정 없음`);
  return f;
};
const GREEN = "충족·일치", GRAY = "추가 확인 필요";
const notRed = f => assert.ok(![ "수치 불일치", "내용 불일치", "누락 의심"].includes(f.status), `${f.article?.quote} 빨강: ${f.detail}`);

// ① "연령별로 민주당과 국민의힘 지지도는 18∼29세에서 각각 18%, 29%": '연령별로'의 '별로'는 정도 말이 아니고, 이름 순서대로 짝짓는다.
assert.equal(at("71bacdad", "18∼29세에서 각각 18%, 29%", "18%").status, GREEN);
assert.equal(at("71bacdad", "18∼29세에서 각각 18%, 29%", "29%").status, GREEN);
// ② 띄어쓰기 없이 붙은 다음 문장 + 앞 문장에 집단이 둘(18~29세·30대)이면 이어받아 단정하지 않는다.
notRed(at("972ab582", "높았다.조국혁신당은 4%", "4%"));
notRed(at("972ab582", "무당층은 29%였다", "29%"));
// ③ '국정지지층' = 결과표 '긍정 평가자' 줄
for (const q of ["38%", "29%"]) assert.equal(at("eab672b7", "국정지지층의 적합도가 38%로 가장 높고 부적합 29%", q).status, GREEN);
for (const q of ["50%", "12%"]) assert.equal(at("eab672b7", "국정지지층 적합 50%·부적합 12%", q).status, GREEN);
// ④ "73%가 청년 고용을, 18%는 정년 연장을 택했고 9%는 의견을 유보했다": 숫자에 붙은 뒤 이름, '의견을 유보' = 모름 칸
for (const q of ["73%", "18%", "9%"]) assert.equal(at("748990f3", "73%가 청년 고용을, 18%는 정년 연장을 택했고 9%는 의견을 유보", q).status, GREEN);
// ⑤ "적합과 부적합 응답이 각각 37%, 35%"·"적합하는 견해와 부적합하다는 견해는 각각 37%와 35%"
for (const q of ["37%", "35%"]) assert.equal(at("15c0db54", "적합과 부적합 응답이 각각 37%, 35%", q).status, GREEN);
for (const q of ["37%", "35%"]) assert.equal(at("7e7f0254", "부적합하다는 견해는 각각 37%와 35%", q).status, GREEN);
// ⑥ "접촉률과 응답률은 각각 42.8%, 10.7%"
for (const q of ["42.8%", "10.7%"]) assert.equal(at("394ae86f", "접촉률과 응답률은 각각 42.8%, 10.7%", q).status, GREEN);
// ⑦ 다른 기관·다른 해의 표본 수, 화살표로 적은 집단 인원
assert.equal(at("4c0bba52", "2023년 개신교인 2000명", "2000명").comparisonReason, "other_survey");
assert.equal(at("cb83c252", "남녀 1037명", "1037명").comparisonReason, "other_survey");
notRed(at("eab672b7", "국민의힘(280→303명)", "303명"));
// ⑧ 지난주 조사 설명 상자(조사기간 12월 1~3일)의 표본·응답률, 정수 결과표인데 소수점 있는 숫자(다른 ARS 조사)
assert.equal(at("4baadf17", "조사대상: 전국 만 18세 이상 1,000명", "1,000명").comparisonReason, "other_survey");
assert.equal(at("4baadf17", "응답률: 10.3%", "10.3%").comparisonReason, "other_survey");
for (const q of ["8.4%", "8.3%"]) notRed(at("4baadf17", "조국 전 조국혁신당 대표가 8.4% 김민석 민주당 대표가 8.3%", q));
// ⑨ 예전 후보자(용혜인·김승원·이혜훈) 숫자: 결과표의 사람별 표가 아니다(회색). PDF 참고 줄에 같은 값이 있으면 알려 준다.
assert.equal(at("dc59d03e", "본 비율(61%)", "61%").status, GRAY);
assert.equal(at("632ec701", "적합 응답률(22%)", "22%").status, GRAY);
for (const q of ["42%", "22%"]) assert.equal(at("e2af253a", "김승원 후보자는 민주당 지지층에서 적합 42%, 부적합 22%", q).status, GRAY);
assert.match(at("7e7f0254", "응답률 16%", "16%").detail, /같은 값\(16%\)/);
// ⑩ 강금실 문단인데 '장관으로'(한준호 표 칸 이름)로 쓴 기사: 앞에서 말한 사람과 표의 사람이 다르면 단정하지 않는다.
for (const q of ["49%", "68%"]) notRed(at("8584a839", "더불어민주당 지지층에서는 '장관으로 적합하다' 49%로 높은 반면, 국민의힘 지지층에서는 '적합하지 않다' 68%", q));
// ⑪ 정년 단락의 "대구/경북은 의견 유보가 12%": 다른 표(정년) 같은 줄 모름 칸 값과 같다.
notRed(at("bf948b91", "대구/경북은 의견 유보가 12%", "12%"));
// ⑫ "ARS 여론조사보다"는 이 조사의 방법이 아니다. '지난달 24~26일'은 지난 조사 날짜. '한국갤럽 조사(지난 8~10일 …)'는 기관 소개.
const item = (id, name) => run(id).findings.find(f => f.item === name);
notRed(item("4ae261ca", "④ 조사방법"));
for (const id of ["fde46a5f", "862999ad", "305e3930"]) assert.equal(item(id, "③ 조사일자").status, GRAY);
for (const id of ["8092e361", "d34aaf7a"]) for (const name of ["① 조사의뢰자", "② 선거여론조사기관"]) notRed(item(id, name));

// 진짜 오류는 그대로 빨강: 기사 '1000명' ↔ 등록 1003명(숫자는 완벽 일치 규칙)
assert.equal(at("afe40e21", "유권자 1000명", "1000명").status, "수치 불일치");
console.log("auto_false_red_1214 ok");
