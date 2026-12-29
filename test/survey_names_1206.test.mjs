// 2026-12-06 담당자 의견: 한 기사에 리얼미터(17383)·코리아정보리서치(17378) 두 조사 — 둘 다 ARS·1천 명대라
// 탭이 번호로만 보여 구분이 안 됨 → 조사 정보에 조사기관·의뢰자 이름을 담아 탭 이름 맨 앞에 쓴다.
import { serverSource, screenSource, squeezeCode } from "./serversource.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { surveyProfile } from "../webservice/lib/surveys.mjs";

const page = text => ({ registration: { pages: [{ text }] } });
const realmeter = surveyProfile(page("등록번호 17383 조사의뢰자 아시아경제 조사기관명 (주)리얼미터 공동조사기관명 없음 표본크기 1,003명"));
assert.equal(realmeter.agency, "리얼미터");
assert.equal(realmeter.requester, "아시아경제");
const kir = surveyProfile(page("등록번호 17378 조사의뢰자 언론사 : 천지일보 조사기관명 ㈜코리아정보리서치 공동조사기관명 -"));
assert.equal(kir.agency, "코리아정보리서치");
assert.equal(kir.requester, "천지일보");
assert.equal(surveyProfile(page("등록번호 1 표본크기 500명")).agency, null);

const html = screenSource(), code = screenSource({ compact: true });
assert.ok(code.includes(squeezeCode("const surveyLabel=m=>`${surveyOwner(m)")), "탭 이름 맨 앞에 기관 이름");
assert.match(html, /class="svtag"/, "다른 조사 숫자 옆 기관 이름표");
assert.match(html, /지금 보는 조사\(PDF\):/, "지금 보는 조사 안내(2026-12-29: 결과는 합쳐 보이고 탭은 PDF만 바꿈)");
assert.match(html, /function mergeSurveyFindings/, "조사 여러 개 결과 합쳐 보기(2026-12-29)");
const server = serverSource();
assert.match(server, /agency: profiles\[k\]\.agency, requester: profiles\[k\]\.requester/);
assert.match(server, /withMemberNames\(store\.readResult/, "예전 기록도 열 때 이름을 채움");
// 2차(같은 날 의견 "어떤 초록색이 17383 것인지 17378 것인지, 버튼 누를 필요 없이"): 초록·빨강마다 조사 번호표, 점검 항목 조사별 한 줄.
assert.ok(code.includes("consttagsFor=r=>"), "숫자마다 조사 번호표");
assert.match(code, /\$\{tagsFor\(r\)\}`:`<mark[^`]*<\/mark>\$\{tagsFor\(r\)\}`/, "지금 조사 숫자에도 번호표");
assert.match(html, /class="ckrow"/, "점검 항목 조사별 한 줄");
assert.doesNotMatch(html, //, "보이지 않는 글자 없음");
console.log("survey_names_1206 ok");
