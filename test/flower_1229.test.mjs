// 2026-12-29 담당자 의견(여론조사꽃 전화면접 17427 · ARS 17426을 함께 다룬 기사들, MBC 17425).
// ① "지난 23일부터 이틀 동안"은 23~24일 조사 — 조사일 초록.
// ② "평가한 응답자 345명" 같은 일부 응답자 수는 등록 표본(1001명)과 비교해 빨강을 내지 않는다(결과표 사례수와 같으면 초록).
// ③ 지역 나열 "부·울·경(70.6%), 강원·제주(67.2%), 서울(66.9%), 경인권(61.8%), 충청권(64.7%)에서도 부정평가가" — 앞 문장이 쓴 표의 칸.
// ④ "18~29세(전화면접35.5%,ARS54.5%), 30대(52.9%, 51.0%)" — 괄호마다 앞 숫자는 전화면접, 뒤 숫자는 ARS 조사, 칸은 '국민의힘후보'.
// ⑤ 李(U+F9E1 호환 한자)도 李로 읽는다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { reviewSources } from "../webservice/lib/review.mjs";
import { greenNamedCells } from "../webservice/lib/namedcells.mjs";
import { surveyProfile } from "../webservice/lib/surveys.mjs";
import { unifyCompatChars, rowForms } from "../webservice/lib/numbers.mjs";

const cases = JSON.parse(gunzipSync(readFileSync(new URL("./fixtures/flower-1229/cases.json.gz", import.meta.url))).toString());
const pdfsOf = k => typeof cases[k].pdfs === "string" ? cases[cases[k].pdfs].pdfs : cases[k].pdfs;
const GREEN = "충족·일치";
const run = (k, sibling) => {
  const text = unifyCompatChars(cases[k].text), pdfs = pdfsOf(k);
  const f = reviewSources({ article: { text }, pdfs, kind: cases[k].kind || "citation", siblings: sibling ? [surveyProfile(pdfsOf(sibling))] : [] });
  greenNamedCells(f, pdfs.statistics, text);
  return f;
};
const byQuote = (list, quote) => list.filter(f => f.article?.quote === quote);
const isRed = f => /불일치/.test(f.status);

// ① 조사일
assert.equal(run("m25").find(f => f.id === "check-date")?.status, GREEN, "① 이틀 동안");

// ② 일부 응답자 수
{
  const f = run("k27", "w26");
  for (const q of ["345명", "641명"]) assert.ok(byQuote(f, q).length && byQuote(f, q).every(x => !isRed(x)), `② ${q} 빨강 아님`);
}

// ③ 지역 나열
{
  const f = run("c27", "c26");
  for (const q of ["70.6%", "67.2%", "66.9%", "61.8%", "64.7%"]) {
    const x = byQuote(f, q)[0];
    assert.equal(x?.status, GREEN, `③ ${q}`);
    assert.equal(x.pdf.column, "잘못하고있다", `③ ${q} 칸`);
  }
  // ④ 괄호 순서: 전화면접(17427) 숫자만 이 조사에서 초록, ARS 숫자는 다른 조사
  for (const q of ["35.5%", "52.9%", "48.5%"]) assert.equal(byQuote(f, q)[0]?.status, GREEN, `④ 17427 ${q}`);
  for (const q of ["54.5%", "51.0%", "52.4%"]) assert.equal(byQuote(f, q)[0]?.scope, "other", `④ 17427에서 ${q}는 다른 조사`);
  assert.equal(f.filter(x => x.article && isRed(x)).length, 0, "③④ 빨강 0");
}
{
  const f = run("c26", "c27");
  for (const q of ["54.5%", "51.0%", "52.4%"]) {
    const x = byQuote(f, q).find(y => /연령별로는/.test(cases.c26.text.slice(y.article.start - 80, y.article.start)) || y.pdf?.column === "국민의힘후보");
    assert.equal(x?.status, GREEN, `④ 17426 ${q}`);
    assert.equal(x.pdf.column, "국민의힘후보", `④ 17426 ${q} 칸`);
  }
}

// ⑤ 호환 한자와 붙여 쓴 지역 줄 이름
assert.equal(unifyCompatChars("\uF9E1 지지율"), "李 지지율");
assert.ok(rowForms("부산울산경남").forms.has("부울경"), "붙여 쓴 부산울산경남 → 부울경");
assert.ok(rowForms("인천·경기").forms.has("경인권"), "인천·경기 → 경인권");

console.log("flower_1229 ok");
