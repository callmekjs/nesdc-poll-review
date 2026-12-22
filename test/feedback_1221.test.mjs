// 2026-12-21 담당자 의견 — 한 기사에 여러 조사(최대 12개)를 함께 검토할 때 조사 구분.
// ① 여러 조사 공통 개요 문장("두 조사는 …", "두 여론조사에 대한 …", "인용된 여론조사들의 …", "인용한 여론조사는 … 모두")은 모두의 것
// ② 한 문단에 여러 조사를 이어 적으면 숫자 앞 조사(그 문장의 마지막 표본 수)가 정한다
// ③ "(10~11일, 1012명, 무선 ARS, 응답률 2.8%)"의 1012명은 표본 수
// ④ "원외 당협위원장 81명"은 여론조사 숫자가 아님
// ⑤ "뉴스토마토·천지일보 의뢰"는 두 조사 모두의 의뢰자, 뒤의 "각각 44.1%, 50.1%"는 조사별로 나눔
// ⑥ 이번 조사 설명에 "무선 RDD 100%"만 있으면 다른 조사의 '전화면접'을 가리키지 않고 그 사실을 알림
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { reviewSources } from "../webservice/lib/review.mjs";
import { surveyProfile, sharedOverview } from "../webservice/lib/surveys.mjs";
import { greenNamedCells } from "../webservice/lib/namedcells.mjs";
import { greenGaps } from "../webservice/lib/gapgreens.mjs";
import { applyImageReadings } from "../webservice/lib/aiimages.mjs";
import { surveySpans } from "../webservice/lib/surveys.mjs";

const all = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, "fixtures", "feedback-1221", "cases.json.gz"))).toString("utf8"));
const GREEN = "충족·일치";
function run(name, number) {
  const { text, surveys } = all[name];
  const me = surveys.find(s => s.number === number);
  const siblings = surveys.filter(s => s !== me).map(s => surveyProfile(s.pdfs));
  const findings = reviewSources({ article: { text }, pdfs: me.pdfs, kind: "citation", siblings });
  if (me.pdfs.statistics) greenNamedCells(findings, me.pdfs.statistics, text); // 서버와 같은 순서
  greenGaps(findings, text);
  const at = (near, quote) => {
    const from = text.indexOf(near);
    assert.ok(from >= 0, `${name}: '${near}' 없음`);
    const f = findings.find(x => x.article?.start === text.indexOf(quote, from));
    assert.ok(f, `${name} ${number}: '${near}' 뒤 ${quote} 판정 없음`);
    return f;
  };
  return { findings, at, check: id => findings.find(f => f.id === `check-${id}`) };
}
const noRed = (name, number) => assert.ok(!run(name, number).findings.some(f => /불일치/.test(f.status)), `${name} ${number}: 빨강`);

// ① 공통 개요 문장 알아보기(결과 숫자·사람 수가 끼면 아님)
assert.equal(sharedOverview("두 조사는 무선전화 ARS 방식으로 진행됐으며 표본오차는 95% 신뢰수준에 ±3.1%포인트다."), "pair");
assert.equal(sharedOverview("(기사에 인용된 여론조사들의 상세한 내용은 중앙선거여론조사심의위원회 홈페이지를 참조하면 된다.)"), "all");
assert.equal(sharedOverview("두 조사에서 국민의힘은 각각 44.1%, 50.1%였다."), null);
assert.equal(sharedOverview("지난 4~5일 전국 1000여명 CATI·ARS 각 조사"), null);

// 한국경제(10개 조사)
for (const number of ["17412", "17402", "17411", "17408", "17400", "17404", "17410"]) {
  const r = run("hankyung", number);
  assert.equal(r.at("표본오차는 모두", "95%").status, GREEN, `${number} 95%`);
  assert.equal(r.at("표본오차는 모두", "3.1%").status, GREEN, `${number} 3.1%`);
  assert.equal(r.check("nesdc_reference").status, GREEN, `${number} ⑤`);
  assert.ok(!r.findings.some(f => f.article?.quote === "81명"), `${number} 81명은 대조 대상 아님`);
  noRed("hankyung", number);
}
// 조원씨앤아이(표본오차 ±2.2)는 기사의 '모두 ±3.1'과 달라 회색 + 안내(빨강 금지)
const zw = run("hankyung", "17409").at("표본오차는 모두", "3.1%");
assert.equal(zw.status, "추가 확인 필요");
assert.match(zw.detail, /2\.2%/);
noRed("hankyung", "17409");
// ②③ 숫자 앞 조사의 표본 수·결과
assert.equal(run("hankyung", "17402").at("리얼미터(10~11일", "1012명").status, GREEN);
assert.equal(run("hankyung", "17402").at("리얼미터(10~11일", "45.0%").status, GREEN);
assert.equal(run("hankyung", "17411").at("미디어토마토(14~15일", "1032명").status, GREEN);
assert.equal(run("hankyung", "17408").at("여론조사공정(13~14일", "1003명").status, GREEN);
assert.equal(run("hankyung", "17400").at("한국갤럽(8~10일", "1003명").status, GREEN);
// 같은 1003명이라도 다른 조사 괄호 속 것은 그 조사 몫
assert.notEqual(run("hankyung", "17408").at("한국갤럽(8~10일", "1003명").status, GREEN);

// ⑤ 아시아경제: "두 조사는 … ARS", 나란히 적은 의뢰자, 조사별 '각각'
for (const number of ["17411", "17412"]) {
  const r = run("asiae", number);
  assert.equal(r.check("method").status, GREEN, `${number} 조사방법`);
  assert.equal(r.check("requester").status, GREEN, `${number} 의뢰자`);
  assert.equal(r.at("두 조사는", "95%").status, GREEN);
  noRed("asiae", number);
}
assert.equal(run("asiae", "17411").at("국민의힘 지지율은 각각", "44.1%").status, GREEN);

// ⑤ 심의위 안내: "두 여론조사에 대한 …"(미디어워치), "인용된 여론조사들의 …"(전북중앙)
for (const number of ["17411", "17412"]) assert.equal(run("mediawatch", number).check("nesdc_reference").status, GREEN, `미디어워치 ${number}`);
for (const number of ["17412", "17411", "17409"]) assert.equal(run("jjn", number).check("nesdc_reference").status, GREEN, `전북중앙 ${number}`);

// ⑥ 에너지경제: 이번 조사 설명은 "무선 RDD 100%"뿐 — 회색 그대로, 다른 조사의 '전화면접'을 가리키지 않음
const method = run("ekn", "17412").check("method");
assert.equal(method.status, "추가 확인 필요");
assert.match(method.article.quote, /무선 RDD/);
assert.match(method.detail, /조사방법이 적혀 있지 않습니다|조사방법이 기재됐다고 볼지 직접 판단/); // 2026-12-22 문구 바뀜(판정 회색 그대로)

// ⑦ 그림 이름표가 '지난 조사'면 지난 시점(연보라). 날짜가 없어도 된다. 이름표 없는 값은 예전대로 회색.
{
  const { text, surveys, image } = all.hankyung;
  const me = surveys.find(s => s.number === "17409");
  const spans = surveySpans(text, surveyProfile(me.pdfs), surveys.filter(s => s !== me).map(s => surveyProfile(s.pdfs)));
  const answers = [{ index: image.index, state: "ok", source_text: "스트레이트뉴스·조원씨앤아이 차기 대선 후보 적합도", values: [
    { raw: "12.7", label: "지난 조사 차기 대선 후보 적합도", poll_name: "", table_id: -1, row: "지난 조사", column: "장동혁" },
    { raw: "54.0", label: "전체 보수층 직무수행 긍정평가", poll_name: "", table_id: -1, row: "보수층", column: "긍정" }] }];
  const { findings } = applyImageReadings([{ ...image }], answers, me.pdfs, text, spans);
  assert.equal(findings[0].changeKind, "prior");
  assert.equal(findings[0].outsidePdf, true);
  assert.notEqual(findings[1].changeKind, "prior");
}

console.log("feedback_1221 ok");
