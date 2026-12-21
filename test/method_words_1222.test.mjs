// 2026-12-22 담당자 의견 — "조사방법이 늘 ?로 나온다".
// ① 등록현황에 조사방법이 둘(조사방법 1 무선 ARS 97.8% · 조사방법 2 유선전화면접 2.2%, 한길리서치 17410)이면 둘 다 읽는다
// ② "휴대전화 100% 면접조사"(17399)는 무선 전화면접이다
// ③ "전화조사원이 직접 면접하는 방식"(이코노미스트 갤럽 17414)은 전화면접이다
import assert from "node:assert/strict";
import { parseRegistration, checkMethod } from "../webservice/lib/fields.mjs";

const GREEN = "충족·일치";
const pdfsOf = text => ({ registration: { pages: [{ number: 1, method: "text", text }] } });

// ① 한길리서치 17410 등록현황(실제 PDF 글자 순서 그대로 줄임)
const hangil = parseRegistration(pdfsOf(
  "표본의 크기 1000 지역별 강원/제주권 43 43 조사방법 무선 ARS 조사방법 1 97.8 % 피조사자 선정방법 조사대상 전국에 거주하는 만18세 이상 남ㆍ녀 무선전화번호 추출틀 RDD " +
  "피조사자 접촉현황 사용규모 232948 ※ 조사방법당 총 사용한 규모 기입 (합계와 동일) 응답률 (I/(I+R)) 2.3% 유선전화면접 조사방법 2 2.2 % 피조사자 선정방법 조사대상 전국에 거주하는 만 18세 이상 남녀 유선전화번호 추출틀 RDD"));
assert.deepEqual([...hangil.method.modes].sort(), ["ARS", "전화면접"]);
assert.deepEqual([...hangil.method.channels].sort(), ["무선", "유선"]);
for (const said of [
  "이번 조사는 유·무선 RDD(유선 전화면접 2.2%·무선 ARS 97.8%) 방식으로 실시했다.",
  "한길리서치 조사는 전국 만 18세 이상 1000명을 대상으로 유선 전화면접(2.2%)과 무선 ARS(97.8%)를 병행했다.",
]) {
  const r = checkMethod(said, hangil, "한길리서치");
  assert.equal(r.status, GREEN, `${said} → ${r.detail}`);
}
// 조사방법이 하나인 등록현황은 그대로
const single = parseRegistration(pdfsOf("표본의 크기 1000 조사방법 무선 ARS 조사방법 1 100 % 피조사자 선정방법 조사대상 전국 ※ 조사방법당 총 사용한 규모 기입"));
assert.deepEqual([...single.method.modes], ["ARS"]);
assert.deepEqual([...single.method.channels], ["무선"]);
// 기사에 등록되지 않은 방법이 섞이면 여전히 초록이 아니다
assert.notEqual(checkMethod("이번 조사는 무선 ARS와 유선 전화면접을 병행했다.", single, "한길리서치").status, GREEN);

// ②·③ 전화면접 표현
const phone = parseRegistration(pdfsOf("표본의 크기 1001 조사방법 무선 전화면접 조사방법 1 100 % 피조사자 선정방법 조사대상 전국"));
for (const said of [
  "엠브레인퍼블릭과 케이스탯리서치, 코리아리서치, 한국리서치가 7~9일 전국 성인 1001명을 대상으로 휴대전화 100% 면접조사를 실시한 결과, 긍정 43%였다.",
  "이번 조사는 이동통신3사가 제공한 무선전화 가상번호에서 무작위로 표본을 추출해 전화조사원이 직접 면접하는 방식으로 진행됐다.",
]) {
  const r = checkMethod(said, phone, "");
  assert.equal(r.status, GREEN, `${said} → ${r?.detail}`);
}
// 표본 추출 방식만 있고 조사방법이 없으면 초록이 아니다(누락은 누락)
assert.notEqual(checkMethod("이번 조사는 이동통신 3사 제공 무선전화 가상번호 무작위 추출 방식으로 진행됐다.", phone, "").status, GREEN);

console.log("method_words_1222 ok");
