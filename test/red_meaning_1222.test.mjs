// 2026-12-22 담당자: "빨강은 틀린 거야(기사 숫자와 PDF 숫자가 다름)".
// ① 같은 기관(여론조사꽃) 조사 둘을 한 기사에서 다룰 때 소개 문장이 다른 조사 쪽에만 있으면 조사기관·의뢰자는 누락 의심 대신 회색(톱스타뉴스·TV조선·JIBS)
// ② 자동 모드 목록의 빨강은 수치·내용 불일치만, 누락 의심은 따로 ③ [결과 열기]는 빨강이 있는 탭부터 ④ 결과 화면에서 누락 의심은 주황
import { screenSource, squeezeCode } from "./serversource.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { reviewSources } from "../webservice/lib/review.mjs";
import { surveyProfile } from "../webservice/lib/surveys.mjs";

const data = JSON.parse(gunzipSync(readFileSync(new URL("./fixtures/selfreq-1222/cases.json.gz", import.meta.url))).toString());
// 세 기사 모두 같은 두 조사(17417 전화면접·17418 ARS) PDF를 쓴다.
const cases = Object.fromEntries(Object.entries(data.articles).map(([site, a]) => [site, { ...a, pdfs: data.pdfs }]));
for (const [site, c] of Object.entries(cases)) {
  for (const [number, pdfs] of Object.entries(c.pdfs)) {
    const siblings = Object.entries(c.pdfs).filter(([n]) => n !== number).map(([, p]) => surveyProfile(p));
    const findings = reviewSources({ article: { text: c.text }, pdfs, kind: c.kind, siblings });
    for (const id of ["check-agency", "check-requester"]) {
      const f = findings.find(x => x.id === id);
      // 이름이 다른 조사 문장에만 소개된 경우는 기존 결정(multisurvey 테스트)대로 회색, 누락 의심(빨강 계열)은 아니다.
      assert.ok(["충족·일치", "추가 확인 필요"].includes(f?.status), `${site} ${number} ${id}: ${f?.status} ${f?.detail}`);
    }
  }
}
// 다른 기관 이름만 있는 기사에서는 여전히 초록이 아니다(규칙이 이름 대조를 건너뛰지 않음).
{
  const c = cases.topstarnews, pdfs = c.pdfs["17418"];
  const text = c.text.replace(/여론조사\s*꽃/g, "리얼미터");
  const siblings = [surveyProfile(c.pdfs["17417"])];
  const f = reviewSources({ article: { text }, pdfs, kind: c.kind, siblings }).find(x => x.id === "check-agency");
  assert.notEqual(f?.status, "충족·일치", "이름이 없으면 초록 아님");
  assert.equal(f?.status, "누락 의심", "이름이 아예 없으면 누락 의심은 그대로");
}

const auto = squeezeCode(readFileSync(new URL("../webservice/public/automode.js", import.meta.url), "utf8")); // 2026-12-28 줄 정리 뒤 비교
assert.ok(auto.includes(squeezeCode("red:n('수치 불일치')+n('내용 불일치'),missing:n('누락 의심')")), "목록 빨강에서 누락 의심 제외");
assert.ok(auto.includes(squeezeCode("const openId=(parts.find(p=>p.c.red)")), "빨강 있는 탭부터 연다");
assert.ok(auto.includes(squeezeCode("fetch('/api/reviews/'+(c.openId||data.id))")), "결과 열기가 openId를 쓴다");
const html = screenSource(), code = screenSource({ compact: true });
assert.ok(code.includes(squeezeCode("function statusClass(s){return s==='누락 의심'?'missing':s==='수치 불일치'||s==='내용 불일치'?'issue'")), "결과표 누락 의심은 주황");
assert.ok(code.includes(squeezeCode("s==='누락 의심'?'missing':")), "기사 색칠도 주황");
assert.ok(html.includes(".mark.missing{") && html.includes('<span class="mark missing">누락 의심</span>'), "범례에 주황");
console.log("red_meaning_1222 ok");
