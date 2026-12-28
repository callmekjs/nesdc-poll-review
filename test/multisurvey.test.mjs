// 한 기사에 조사가 여러 개일 때(2026-11-23): 파일을 조사별로 묶고, 기사 문장을 맞는 조사에 연결한다.
// 원칙: 다른 조사 문장의 숫자는 맞다·틀리다를 말하지 않는다. 기사와 등록 내용은 시험용 가상 자료다.
import assert from "node:assert/strict";
import { SURVEY_LIMITS, fileNumber, groupSurveyFiles, surveyProblems } from "../webservice/public/surveygroups.mjs";
import { surveyProfile, surveySpans } from "../webservice/lib/surveys.mjs";
import { reviewSources } from "../webservice/lib/review.mjs";
import { imagePollScope } from "../webservice/lib/aiimages.mjs";
import { computeAccuracy } from "../webservice/lib/accuracy.mjs";
import { ownPollNames } from "../webservice/lib/pollscope.mjs";

const entry = (name, size = 10) => ({ id: name, name, size });

// ---------------------------------------------------------------- 파일 묶기
assert.equal(fileNumber("17373_1.pdf"), "17373");
assert.equal(fileNumber("다운로드 17372_3 (1).pdf"), "17372");
assert.equal(fileNumber("등록현황.pdf"), null);

{
  const grouped = groupSurveyFiles({
    registration: [entry("17373_1.pdf"), entry("17372_1.pdf")],
    questionnaire: [entry("17372_2.pdf"), entry("17373_2.pdf")],
    statistics: [entry("17372_3.pdf")],
  });
  assert.deepEqual(grouped.problems, []);
  assert.deepEqual(grouped.surveys.map(s => [s.number, s.questionnaire.name, s.statistics?.name || null]),
    [["17373", "17373_2.pdf", null], ["17372", "17372_2.pdf", "17372_3.pdf"]]);
}
{
  const wrong = groupSurveyFiles({ registration: [entry("17373_1.pdf")], questionnaire: [entry("17373_2.pdf")], statistics: [entry("17368_3.pdf")] });
  assert.ok(wrong.problems.some(p => p.includes("17368_3.pdf")), "다른 조사의 _3은 막는다");
}
{
  const single = groupSurveyFiles({ registration: [entry("등록.pdf")], questionnaire: [entry("질문.pdf")], statistics: [entry("결과.pdf")] });
  assert.deepEqual(single.problems, [], "_1이 하나면 번호 없는 파일을 자동으로 붙인다");
  assert.equal(single.surveys[0].statistics.name, "결과.pdf");
}
{
  const files = { registration: [entry("17373_1.pdf"), entry("17372_1.pdf")], questionnaire: [entry("17373_2.pdf"), entry("질문.pdf")], statistics: [] };
  const open = groupSurveyFiles(files);
  assert.deepEqual(open.unassigned.map(f => f.name), ["질문.pdf"]);
  assert.ok(open.problems.length, "번호 없는 파일은 고르기 전에 시작하지 않는다");
  const chosen = groupSurveyFiles(files, { "질문.pdf": "17372" });
  assert.deepEqual(chosen.problems, []);
  assert.equal(chosen.surveys[1].questionnaire.name, "질문.pdf");
}
{
  const missing = groupSurveyFiles({ registration: [entry("17373_1.pdf"), entry("17372_1.pdf")], questionnaire: [entry("17373_2.pdf")], statistics: [] });
  assert.ok(missing.problems.some(p => p.includes("17372") && p.includes("_2")));
  const twice = groupSurveyFiles({ registration: [entry("17373_1.pdf"), { ...entry("17373_1.pdf"), id: "b", size: 11 }], questionnaire: [entry("17373_2.pdf")], statistics: [] });
  assert.ok(twice.problems.some(p => p.includes("17373")), "같은 조사의 _1이 둘이면 막는다");
  const nums = n => Array.from({ length: n }, (_, i) => 17370 + i);
  const twelve = groupSurveyFiles({ registration: nums(12).map(n => entry(`${n}_1.pdf`)), questionnaire: nums(12).map(n => entry(`${n}_2.pdf`)), statistics: [] });
  assert.equal(SURVEY_LIMITS.surveys, 12);
  assert.deepEqual(twelve.problems, [], "조사 12개까지는 받는다");
  const many = groupSurveyFiles({ registration: nums(13).map(n => entry(`${n}_1.pdf`)), questionnaire: nums(13).map(n => entry(`${n}_2.pdf`)), statistics: [] });
  assert.ok(many.problems.some(p => p.includes(String(SURVEY_LIMITS.surveys))));
  const large = groupSurveyFiles({ registration: [entry("17373_1.pdf", SURVEY_LIMITS.totalBytes)], questionnaire: [entry("17373_2.pdf", 1)], statistics: [] });
  assert.ok(large.problems.some(p => p.includes("45MB")));
}
assert.deepEqual(surveyProblems([{ registration: { name: "17373_1.pdf" }, questionnaire: { name: "17373_2.pdf" } }]), []);
assert.ok(surveyProblems([{ registration: { name: "17373_1.pdf" }, questionnaire: { name: "17373_2.pdf" }, statistics: { name: "17368_3.pdf" } }]).length, "서버도 다시 막는다");
assert.ok(surveyProblems([{ registration: { name: "17373_1.pdf" }, questionnaire: { name: "17373_2.pdf" } }, { registration: { name: "17373_1.pdf" }, questionnaire: { name: "17373_2.pdf" } }]).length);
{
  const renamed = { registration: entry("등록현황.pdf"), questionnaire: entry("질문지.pdf"), statistics: entry("17373_3.pdf") };
  assert.deepEqual(surveyProblems([renamed]), []);
  assert.deepEqual(surveyProblems([renamed], ["17373"]), []);
  assert.match(surveyProblems([renamed], ["17372"])[0], /17373_3\.pdf.*17372/);
  const swapped = { ...renamed, questionnaire: entry("17373_3.pdf"), statistics: entry("17373_2.pdf") };
  assert.equal(surveyProblems([swapped]).length, 2);
  const groups = groupSurveyFiles(Object.fromEntries(Object.entries(swapped).map(([role, file]) => [role, [file]])));
  assert.equal(groups.problems.length, 2);
}

// ---------------------------------------------------------------- 시험용 등록 자료
const page = text => ({ number: 1, method: "text", words: [], text });
const pdfsFor = (number, method, sample) => ({
  registration: { pages: [page(`등록번호 ${number} 조사의뢰자 (주)여론조사꽃 조사기관명 (주)여론조사꽃 공동조사기관명 없음 조사지역 전국 조사일시 2026-11-20 18시 00분 ~ 2026-11-21 20시 40분 조사일수 2일 조사대상 전국 만 18세 이상 남녀 표본의 크기 구분 전체 ${sample} 조사방법 ${method} 100% 피조사자 선정방법 무선전화번호 가상번호 피조사자 접촉현황 전체 응답률 10.0% 표본오차 95% 신뢰수준 ±3.1%p`)] },
  questionnaire: { pages: [page("Q1. 가상 정책에 찬성하십니까?")] },
});
const cati = pdfsFor("17372", "무선 전화면접", 1005), ars = pdfsFor("17373", "무선 ARS", 1007);
const catiProfile = surveyProfile(cati), arsProfile = surveyProfile(ars);
assert.deepEqual([catiProfile.number, catiProfile.modes, catiProfile.sample], ["17372", ["전화면접"], 1005]);
assert.deepEqual([arsProfile.number, arsProfile.modes, arsProfile.sample], ["17373", ["ARS"], 1007]);

const twoPolls = "여론조사꽃이 지난 20일부터 21일까지 전국 만 18세 이상 남녀 1005명을 대상으로 실시한 전화면접(CATI) 조사에서 가상 정책 찬성은 44.6%, 반대는 50.1%였다. "
  + "표본오차는 95% 신뢰수준에서 ±3.1%p다. 같은 기간 1007명에게 물은 자동응답(ARS) 조사에서는 찬성 45.8%, 반대 50.7%였다. "
  + "호남에서는 CATI 조사에서 찬성 67.0%, 반대는 30.3%, ARS 조사에서는 찬성 58.1%, 반대 34.0%로 나타났다.";
const at = (text, value) => text.indexOf(value);

// ---------------------------------------------------------------- 문장을 조사에 연결
{
  const forCati = surveySpans(twoPolls, catiProfile, [arsProfile]), forArs = surveySpans(twoPolls, arsProfile, [catiProfile]);
  assert.equal(forCati.active, true);
  for (const value of ["1005명", "44.6%", "50.1%", "67.0%", "30.3%"]) {
    assert.equal(forCati.at(at(twoPolls, value)), "own", `CATI ${value}`);
    assert.equal(forArs.at(at(twoPolls, value)), "other", `ARS 탭의 ${value}`);
  }
  for (const value of ["1007명", "45.8%", "50.7%", "58.1%", "34.0%"]) {
    assert.equal(forArs.at(at(twoPolls, value)), "own", `ARS ${value}`);
    assert.equal(forCati.at(at(twoPolls, value)), "other", `CATI 탭의 ${value}`);
  }
  assert.equal(forArs.ownText.length, twoPolls.length, "글자 위치가 유지되어야 표시가 맞다");
  assert.ok(!forArs.ownText.includes("44.6%") && forArs.ownText.includes("45.8%"), "AI에는 이 조사 구간만 보낸다");
}

// AI 숫자 칸 고르기용 글(askText, 2026-12-18): 다른 조사로 정해진 구간만 지우고, 어느 조사인지 섞인 구간은 남긴다.
{
  const mixed = `${twoPolls}\n\n두 조사 공히 무당층 응답은 12.3%로 같았다.`;
  const spans = surveySpans(mixed, arsProfile, [catiProfile]);
  assert.equal(spans.askText.length, mixed.length);
  assert.ok(!spans.askText.includes("44.6%"), "다른 조사(CATI) 숫자는 지움");
  assert.ok(spans.askText.includes("45.8%"), "이번 조사 숫자는 남김");
  assert.ok(spans.askText.includes("두 조사 공히 무당층 응답은 12.3%"), "섞인 문단은 앞뒤 글까지 남김");
  assert.ok(!spans.ownText.includes("12.3%"), "다른 판정에 쓰는 ownText는 그대로");
}

// 두 조사에 함께 적용되는 문장은 양쪽의 근거이고, 번갈아 말한 문단 다음의 표지 없는 문단은 이어받지 않는다
{
  const shared = `${twoPolls}\n\n한편 이번 CATI 조사와 ARS 조사 모두 표본오차는 95% 신뢰수준에서 ±3.2%p다. 자세한 사항은 홈페이지를 참조하면 된다.\n\n별도 문단의 수치는 12.3%다.`;
  for (const profile of [[catiProfile, arsProfile], [arsProfile, catiProfile]]) {
    const spans = surveySpans(shared, profile[0], [profile[1]]);
    assert.equal(spans.at(at(shared, "±3.2%p")), "own");
    assert.equal(spans.at(at(shared, "홈페이지")), "own");
    assert.equal(spans.at(at(shared, "12.3%")), "unclear");
  }
}

// 조사를 1개만 넣어도 기사 속 다른 조사를 알아본다
assert.equal(surveySpans(twoPolls, arsProfile, []).at(at(twoPolls, "1005명")), "other");
assert.equal(surveySpans(twoPolls, catiProfile, []).at(at(twoPolls, "1007명")), "other");

// 두 조사 기사로 오인하면 안 되는 경우
assert.equal(surveySpans("이번 조사는 ARS 조사로 1007명에게 물었다. 지난 조사는 전화면접 조사였다.", arsProfile, []).active, false, "지난 조사 언급");
assert.equal(surveySpans("전화면접 조사로 1007명에게 물었다.", arsProfile, []).active, false, "방법 하나뿐인 기사");
const mixedProfile = surveyProfile(pdfsFor("17000", "무선 ARS 50% 무선 전화면접", 1000));
assert.equal(surveySpans("1000명을 ARS 조사와 전화면접 조사로 함께 물었다.", mixedProfile, []).active, false, "한 조사가 두 방법을 쓴 혼합");

// 넣은 조사 중 하나가 기사에 전혀 없으면 기사에 나온 조사만 판정한다
{
  const onlyArs = "여론조사꽃이 1007명을 대상으로 실시한 ARS 조사에서 찬성 45.8%였다.";
  assert.equal(surveySpans(onlyArs, arsProfile, [catiProfile]).at(at(onlyArs, "45.8%")), "own");
  assert.equal(surveySpans(onlyArs, catiProfile, [arsProfile]).at(at(onlyArs, "45.8%")), "other");
}

// ---------------------------------------------------------------- 판정
const redStatuses = new Set(["수치 불일치", "내용 불일치"]);
const judged = (pdfs, siblings) => reviewSources({ article: { text: twoPolls }, pdfs, kind: "citation", siblings });
const quoted = (list, value) => list.find(item => item.article?.quote === value);
{
  const text = "전화면접 조사에서 1005명을 대상으로 물었다. ARS 조사에서 1007명을 대상으로 물었다. 인터넷 조사에서는 전국 800명을 대상으로 조사했다.";
  for (const siblings of [[], [catiProfile]]) {
    const list = reviewSources({ article: { text }, pdfs: ars, kind: "citation", siblings });
    assert.equal(quoted(list, "800명").status, "비해당");
    assert.equal(quoted(list, "1007명").status, "충족·일치");
  }
}
for (const [name, pdfs, siblings, ownSample, otherSample] of [
  ["두 조사 CATI", cati, [arsProfile], "1005명", "1007명"], ["두 조사 ARS", ars, [catiProfile], "1007명", "1005명"],
  ["ARS만", ars, [], "1007명", "1005명"], ["CATI만", cati, [], "1005명", "1007명"],
]) {
  const list = judged(pdfs, siblings);
  assert.deepEqual(list.filter(item => redStatuses.has(item.status)).map(item => item.item), [], `${name}: 거짓 빨강 없음`);
  assert.equal(list.find(item => item.id === "check-method").status, "충족·일치", `${name}: 조사방법`);
  assert.equal(quoted(list, ownSample).status, "충족·일치", `${name}: 이번 조사 표본`);
  assert.equal(quoted(list, otherSample).status, "비해당", `${name}: 다른 조사 표본`);
  assert.equal(quoted(list, otherSample).comparisonReason, "other_survey");
  // 기관 이름은 CATI를 설명하는 문장에만 나온다.
  assert.equal(list.find(item => item.id === "check-agency").status, name.includes("ARS") ? "추가 확인 필요" : "충족·일치", `${name}: 조사기관`);
}
assert.equal(judged(ars, [catiProfile]).find(item => item.id === "check-date").status, "충족·일치", "'같은 기간'이면 앞 조사의 날짜를 쓴다");
{
  // 표본오차가 다른 조사 문장에만 있으면 누락이 아니라 회색
  const margin = reviewSources({ article: { text: twoPolls }, pdfs: ars, kind: "initial", siblings: [catiProfile] }).find(item => item.id === "check-margin_of_error");
  assert.equal(margin.status, "추가 확인 필요");
  assert.match(margin.detail, /다른 조사/);
}
// 기사에 방법이 하나뿐이고 등록과 다르면 진짜 오류이므로 빨강을 유지한다
{
  const wrongMethod = reviewSources({ article: { text: "여론조사꽃이 전국 1007명을 대상으로 실시한 전화면접 조사다." }, pdfs: ars, kind: "citation" });
  assert.equal(wrongMethod.find(item => item.id === "check-method").status, "내용 불일치");
}

// ---------------------------------------------------------------- 그림과 정확도
{
  const spans = surveySpans(twoPolls, arsProfile, [catiProfile]);
  const scope = (caption, source = "") => imagePollScope({ caption, alt: "" }, { poll: "own", source_text: source }, twoPolls, ars, spans);
  assert.equal(scope("여론조사꽃"), "unclear", "같은 기관 이름만으로는 어느 조사인지 모른다");
  assert.equal(scope("여론조사꽃 ARS 조사"), "own");
  assert.equal(scope("", "여론조사꽃 전화면접(CATI)"), "other");
}
{
  const text = "여론조사꽃이 실시한 전화면접 조사에서 찬성은 40%였다.";
  const spans = surveySpans(text, catiProfile, [arsProfile]);
  assert.equal(imagePollScope({ caption: "여론조사꽃 ARS 조사" }, { poll: "unclear" }, text, cati, spans), "other");
  assert.equal(imagePollScope({ caption: "여론조사꽃" }, { poll: "unclear" }, text, cati, spans), "unclear");
  const checklist = reviewSources({ article: { text }, pdfs: ars, kind: "citation", siblings: [catiProfile] });
  assert.equal(checklist.find(f => f.id === "check-agency").status, "추가 확인 필요");
}
// 같은 기관의 두 조사를 함께 말한 문장("여론조사꽃의 정기여론조사 결과")의 기관 이름은 두 조사 모두에 맞다.
// 이번 조사 구간에 사진 설명("출처 : 여론조사꽃")만 있어도 기관 이름은 초록(2026-12-03 굿모닝충청 17384).
{
  const text = "30일 발표된 여론조사꽃의 정기여론조사 결과가 나왔다. ARS 조사에선 민주당이 36.6%였고, 전화면접 조사에선 민주당이 38.1%였다.(출처 : 여론조사꽃)";
  const agency = reviewSources({ article: { text }, pdfs: cati, kind: "citation", siblings: [arsProfile] }).find(f => f.id === "check-agency");
  assert.equal(agency.status, "충족·일치", agency.detail);
}
{
  const web = surveyProfile(pdfsFor("17374", "인터넷 조사", 500));
  const text = "인터넷 조사에서 500명에게 물었다. 여론조사꽃이 실시한 CATI 조사와 ARS 조사 모두 표본오차는 95% 신뢰수준에서 ±3.1%p였다.";
  const index = at(text, "3.1%p");
  assert.equal(surveySpans(text, web, [catiProfile, arsProfile]).at(index), "other");
  assert.equal(surveySpans(text, arsProfile, [web, catiProfile]).at(index), "own");
  const both = "CATI 조사에서 찬성은 40%였다. ARS 조사에서 찬성은 50%였다. 두 조사 모두 표본오차는 95% 신뢰수준에서 ±3.1%p였다.";
  for (const [self, other] of [[catiProfile, arsProfile], [arsProfile, catiProfile]]) {
    assert.equal(surveySpans(both, self, [other]).at(at(both, "3.1%p")), "own");
  }
}
{
  const table = (title, agree, disagree) => [agree, disagree].map((value, i) => ({ value, raw: value.toFixed(1), unit: "%",
    table_title: title, row_label: "전체", column_label: i === 0 ? "찬성" : "반대", table_id: title,
    page: 1, rect: [10 + i * 20, 5, 20 + i * 20, 10], source: "detected_table" }));
  const catiWithStats = { ...cati, statistics: { pages: [], table_values: table("특검법 찬반", 40, 60) } };
  const arsWithStats = { ...ars, statistics: { pages: [], table_values: table("특검법 찬반", 50, 50) } };
  const run = (text, pdfs, other) => reviewSources({ article: { text }, pdfs, kind: "initial", siblings: [other] });
  const switchArticle = "전화면접 조사 결과를 먼저 살펴봤다. 찬성은 40%였고, ARS 조사에서는 찬성은 50%였다.";
  assert.equal(quoted(run(switchArticle, catiWithStats, arsProfile), "40%").status, "충족·일치");
  assert.equal(quoted(run(switchArticle, arsWithStats, catiProfile), "40%").status, "비해당");
  assert.equal(quoted(run(switchArticle, arsWithStats, catiProfile), "50%").status, "충족·일치");
  const gapArticle = "전화면접 조사에서 특검법 찬성은 40%, 반대는 60%였다. ARS 조사에서 경제정책 찬반 격차는 20%p였다.";
  const gapPdfs = { ...ars, statistics: { pages: [], table_values: [...table("특검법 찬반", 40, 60), ...table("경제정책 찬반", 30, 70)] } };
  assert.equal(quoted(run(gapArticle, gapPdfs, catiProfile), "20%p").status, "추가 확인 필요");
  const ownGap = "전화면접 조사에서 특검법 찬성은 40%였다. ARS 조사에서 경제정책 찬성은 30%, 반대는 70%로 격차는 40%p였다.";
  assert.equal(quoted(run(ownGap, gapPdfs, catiProfile), "40%p").status, "충족·일치");
  // 조사 이름이 문장 뒤쪽에 나오면 쉼표 앞 숫자가 어느 조사인지 단정하지 않는다(거짓 빨강 방지).
  const arsOther = { ...ars, statistics: { pages: [], table_values: table("특검법 찬반", 45, 55) } };
  for (const sentence of ["찬성은 45%, 반대는 55%로 ARS 조사에서 나타났다.", "찬성은 45%였고, 반대는 55%로 ARS 조사에서 나타났다."]) {
    const article = `전화면접 조사에서 찬성은 40%였다. ${sentence}`;
    assert.equal(quoted(run(article, catiWithStats, arsProfile), "45%").status, "추가 확인 필요", `${sentence}: 전화면접 쪽 빨강 금지`);
    assert.equal(quoted(run(article, catiWithStats, arsProfile), "55%").status, "비해당");
    assert.equal(quoted(run(article, arsOther, catiProfile), "45%").status, "추가 확인 필요");
    assert.equal(quoted(run(article, arsOther, catiProfile), "55%").status, "충족·일치");
  }
  const bareComma = "전화면접 조사에서 찬성은 40%였다. 찬성은 45%, ARS 조사에서는 반대가 55%였다.";
  assert.equal(quoted(run(bareComma, catiWithStats, arsProfile), "45%").status, "추가 확인 필요");
  assert.equal(quoted(run(bareComma, arsOther, catiProfile), "45%").status, "추가 확인 필요");
  // 결과 숫자가 없는 앞 절(날짜 등)은 뒤에 나온 조사의 설명이다.
  const dated = "지난 20~21일, 전국 1005명을 대상으로 전화면접 조사를 했고 찬성은 40%였다. ARS 조사에서 찬성은 45%였다.";
  assert.equal(surveySpans(dated, catiProfile, [arsProfile]).at(at(dated, "20~21일")), "own");
  assert.equal(surveySpans(dated, arsProfile, [catiProfile]).at(at(dated, "20~21일")), "other");
}
{
  const findings = judged(ars, [catiProfile]);
  const accuracy = computeAccuracy([{ id: "r", created_at: "2026-11-23", completed_at: "2026-11-23", result: { findings } }], []);
  assert.equal(accuracy.cases[0].total, findings.filter(item => item.comparisonReason !== "other_survey" && item.comparisonReason !== "statistics_unavailable").length);
  assert.ok(accuracy.cases[0].total < findings.length, "다른 조사 수치는 정확도에서 뺀다");
}

// 2026-12-02 위키트리(갤럽 17380 + 리서치뷰 17388): 등록 기관명은 한국갤럽조사연구소인데 기사는 한국갤럽으로 쓴다.
// 짧은 이름도 이번 조사 이름으로 쓰고, 자체조사·홈페이지·보도자료 같은 일반 낱말은 이름으로 쓰지 않는다.
{
  const reg = text => ({ registration: { pages: [{ number: 1, text }] } });
  const gallup = ownPollNames(reg("조사의뢰자 한국갤럽조사연구소 자체조사 조사기관명 한국갤럽조사연구소 공동조사기관명 없음 공표·보도 매체명 한국갤럽 홈페이지 최초 공표"));
  assert.ok(gallup.includes("한국갤럽"), JSON.stringify(gallup));
  assert.ok(gallup.includes("갤럽"), JSON.stringify(gallup));
  assert.ok(!gallup.some(n => /자체조사$|홈페이지$/.test(n)), JSON.stringify(gallup));
  const view = ownPollNames(reg("조사의뢰자 리서치뷰 조사기관명 (주)리서치뷰 공동조사기관명 없음 공표·보도 매체명 보도자료 최초 공표"));
  assert.ok(!view.includes("보도자료"), JSON.stringify(view));
  assert.ok(view.includes("리서치뷰"), JSON.stringify(view));
}

// 2026-12-28 NBS 17399(JIBS): 공동조사기관명(케이스탯리서치)도 이번 조사 이름이다. '/'로 이어 적은 의뢰자도 하나씩 나눈다.
// '공동조사기관명 없음'은 이름이 아니고, 뒤 항목 글자가 이름에 섞이지 않는다.
{
  const reg = text => ({ registration: { pages: [{ number: 1, text, words: [] }] } });
  const nbs = ownPollNames(reg("조사의뢰자 코리아리서치인터내셔널/(주)엠브레인퍼블릭 조사기관명 (주)한국리서치 공동조사기관명 케이스탯리서치 조사지역 전국"));
  for (const n of ["케이스탯리서치", "케이스탯", "엠브레인퍼블릭", "한국리서치"]) assert.ok(nbs.includes(n), `${n} 없음: ${JSON.stringify(nbs)}`);
  const none = ownPollNames(reg("조사의뢰자 리서치뷰 조사기관명 (주)리서치뷰 공동조사기관명 없음 공표·보도 매체명 보도자료 최초 공표"));
  assert.ok(!none.some(n => /없음|공표|매체/.test(n)), JSON.stringify(none));
  // 공동 조사기관이 기사 끝 조사 방법 문장에만 나와도, 앞 제목·첫 문단 숫자는 이번 조사 숫자다.
  const text = "李 대통령 지지율 43% 제자리. 이재명 대통령의 국정 지지율이 43%에 머물렀다. 이번 조사는 엠브레인퍼블릭·케이스탯리서치·코리아리서치·한국리서치가 진행했다.";
  const r = reviewSources({ article: { text }, pdfs: reg("조사의뢰자 코리아리서치인터내셔널/(주)엠브레인퍼블릭 조사기관명 (주)한국리서치 공동조사기관명 케이스탯리서치 조사지역 전국"), kind: "citation", siblings: [] });
  for (const f of r.filter(x => x.article?.quote === "43%")) assert.notEqual(f.scope, "unknown", JSON.stringify(f.scope));
}

// 2026-12-28 뉴스핌(한길 17420): "폴리뉴스·KNA25 공동 의뢰"의 '공동'은 다른 의뢰자 이름이 아니다.
{
  const reg = text => ({ registration: { pages: [{ number: 1, text, words: [] }] } });
  const pdfs = reg("조사의뢰자 폴리뉴스, KNA25 조사기관명 한길리서치 공동조사기관명 없음 조사지역 전국");
  const text = "李대통령 지지율 34.1%. 한길리서치는 이같은 정기조사(폴리뉴스·KNA25 공동 의뢰, 20~21일 조사)를 했다. 정당 지지도는 민주당 34.1%였다. 직전 조사(쿠키뉴스 의뢰)와 비교했다.";
  const r = reviewSources({ article: { text }, pdfs, kind: "citation", siblings: [] });
  const party = r.find(x => x.article && text.slice(x.article.start - 8, x.article.start).includes("민주당"));
  assert.ok(party, "민주당 34.1% 판정 없음");
  assert.equal(party.scope, "own", JSON.stringify(party.scope));
}

// 2026-12-03 굿모닝충청: 리얼미터 ARS(1003명)·여론조사꽃 ARS(1008명)·여론조사꽃 전화면접(1004명) 세 조사.
// 'ARS'·'여론조사꽃'은 각각 두 조사에 해당하지만, 둘이 겹치는 조사(꽃 ARS)로 좁혀 나눈다. 좁혀지지 않으면 어느 조사인지 모름.
{
  const realmeter = { number: "17383", modes: ["ARS"], sample: 1003, names: ["리얼미터", "아시아경제"] };
  const flowerArs = { number: "17385", modes: ["ARS"], sample: 1008, names: ["여론조사꽃"] };
  const flowerCati = { number: "17384", modes: ["전화면접"], sample: 1004, names: ["여론조사꽃"] };
  const text = "리얼미터 조사에서 민주당은 31.8%였다. 조사 방법은 ARS 자동응답조사이며 응답률은 2.9%이다.\n\n"
    + "같은 날 발표된 여론조사 꽃의 조사 결과에서도 하락했다. ARS 자동응답조사의 경우 민주당 지지율은 36.6%에 그쳤다. 전화면접조사 또한 민주당 지지율은 38.1%를 기록했다.\n\n"
    + "여론조사 꽃 ARS 자동응답조사의 경우 당선 당시 45.9%였다.\n\n"
    + "ARS 조사에서는 민주당이 40.0%였다.";
  const at = (own, siblings, quote) => surveySpans(text, own, siblings).at(text.indexOf(quote));
  assert.equal(at(flowerArs, [realmeter, flowerCati], "36.6%"), "own");
  assert.equal(at(flowerArs, [realmeter, flowerCati], "38.1%"), "other");
  assert.equal(at(flowerArs, [realmeter, flowerCati], "2.9%"), "other", "리얼미터 문단의 ARS는 리얼미터");
  assert.equal(at(realmeter, [flowerArs, flowerCati], "2.9%"), "own");
  assert.equal(at(flowerCati, [realmeter, flowerArs], "36.6%"), "other", "전화면접 조사와 비교하지 않는다(거짓 빨강 방지)");
  assert.equal(at(flowerCati, [realmeter, flowerArs], "38.1%"), "own");
  const named = surveySpans(text, flowerArs, [realmeter, flowerCati]);
  assert.ok(named.ownText.includes("여론조사 꽃 ARS"), "이름과 ARS가 붙은 절은 이름부터 그 조사");
  // 앞 문맥 없이 'ARS'만 → 리얼미터인지 꽃 ARS인지 모름(빨강 대상 아님)
  const bare = "ARS 조사에서는 민주당이 40.0%였다.\n\n리얼미터 조사는 1003명, 여론조사꽃 전화면접 조사는 1004명이 대상이다.";
  assert.equal(surveySpans(bare, flowerArs, [realmeter, flowerCati]).at(bare.indexOf("40.0%")), "unclear");
  assert.equal(named.identify("여론조사꽃 ARS"), "own");
  assert.equal(named.identify("여론조사꽃"), null);
}

console.log("multi-survey tests passed");
