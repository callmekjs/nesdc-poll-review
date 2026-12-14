// 2026-12-13 QA에서 찾은 거짓 빨강 3가지(저장 기사 144건 점검)
// ① 의뢰자 칸에 조사기관과 같은 이름만 적힌 자체 조사(여론조사꽃·리서치뷰): 기사에 그 기관이 조사기관으로 소개되면 의뢰자도 충족
// ② 함께 소개된 다른 조사(리얼미터 국정수행)의 표본 수 2510명 → 빨강 아님(같은 문장에 이번 조사 1007명이 따로 나올 때)
// ③ "13.0% 급락해 37.4%": %p를 %로 적은 증감 폭은 이번 값과 비교하지 않음(뒤의 37.4%는 그대로 대조)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { reviewSources } from "../webservice/lib/review.mjs";

const load = name => JSON.parse(gunzipSync(readFileSync(new URL(`./fixtures/qa-1213/${name}`, import.meta.url))).toString());
const RED = new Set(["수치 불일치", "내용 불일치", "누락 의심"]);
const run = (c, id, text = c.articles[id].text) => ({ text, findings: reviewSources({ article: { text }, pdfs: c.pdfs, kind: c.articles[id].kind }) });
const at = ({ text, findings }, snippet, quote) => {
  const base = text.indexOf(snippet);
  assert.ok(base >= 0, `기사에 '${snippet}' 없음`);
  const f = findings.find(x => x.article && x.article.start >= base && x.article.start < base + snippet.length && x.article.quote === quote);
  assert.ok(f, `${quote} 판정 없음`);
  return f;
};
const requester = r => r.findings.find(f => f.id === "check-requester");

// ① 자체 조사 의뢰자
for (const [file, ids] of [["case-17395.json.gz", ["0135debf", "9e85dbf6"]], ["case-17388.json.gz", ["eb1df2c1", "c29013eb"]]]) {
  const c = load(file);
  for (const id of ids) {
    const r = run(c, id), f = requester(r);
    assert.equal(f.status, "충족·일치", `${id}: ${f.detail}`);
    assert.match(f.detail, /자체 조사/);
    // 기관 이름을 기사에서 지우면 초록이 아니다(이름을 정말 찾았을 때만 초록).
    const blank = run(c, id, r.text.replace(/여론조사\s?꽃|리서치뷰/g, "어느 기관"));
    assert.notEqual(requester(blank).status, "충족·일치", `${id}: 이름 없이도 초록`);
  }
}

// ②·③ 리얼미터 17393(정당 지지도 12월 3~4일 1007명)
{
  const c = load("case-17393.json.gz");
  // ② 같은 문장에 이번 조사 1007명이 따로 있으면 2510명은 다른 조사 표본
  const r = run(c, "7a8046de");
  const other = at(r, "2510명, 정당 지지도는", "2510명");
  assert.ok(!RED.has(other.status), other.detail);
  assert.match(other.detail, /다른 조사의 표본 수/);
  // 이번 조사 1007명을 1070명으로 바꾸면 '같은 문장에 이번 표본' 단서가 없으므로 지금처럼 빨강이 될 수 있다(규칙이 숫자 값에 묶여 있는지).
  const tampered = run(c, "7a8046de", r.text.replace("1007명", "1070명"));
  assert.ok(RED.has(at(tampered, "2510명, 정당 지지도는", "2510명").status), "이번 표본이 문장에 없는데 2510명이 빨강이 아님");

  // ③ 증감 폭(%를 잘못 쓴 %p)은 비교하지 않고, 뒤의 이번 값은 대조한다
  const s = run(c, "e7fd57b9");
  for (const [snippet, change, level] of [["13.0% 급락해 37.4%", "13.0%", "37.4%"], ["15.1% 급락해 36.1%", "15.1%", "36.1%"]]) {
    assert.ok(!RED.has(at(s, snippet, change).status), `${change} 빨강`);
    assert.equal(at(s, snippet, level).status, "충족·일치", `${level} 초록 아님`);
  }
  // 이번 값을 바꾸면 초록이 아니어야 하고, 맞는 칸(37.4)을 가리켜야 한다(증감 규칙이 틀린 값을 가리지 않음)
  const wrong = at(run(c, "e7fd57b9", s.text.replace("13.0% 급락해 37.4%", "13.0% 급락해 39.4%")), "13.0% 급락해 39.4%", "39.4%");
  assert.notEqual(wrong.status, "충족·일치");
  assert.match(wrong.detail, /37\.4/);
  // '○%로 하락'은 이번 값이다 — 증감으로 보지 않는다
  const level = run(c, "e7fd57b9", s.text.replace("13.0% 급락해 37.4%에 그쳤다", "39.4%로 하락해 13.0%p 빠졌다"));
  const asLevel = at(level, "39.4%로 하락해", "39.4%");
  assert.notEqual(asLevel.status, "충족·일치");
  assert.ok(!/증감 폭/.test(asLevel.detail), "'39.4%로 하락'을 증감으로 봄");
}

// 날짜: '지난달 30일부터 이달 4일까지'를 실제 날짜(11월 30일~12월 4일)로 읽는다.
// 등록 12월 3·4일이면 12-07 판단(정당 결과에 국정수행 기간을 적은 기사 오류)대로 빨강 유지, 등록이 같은 기간이면 초록.
{
  const c = load("case-17393-date.json.gz");
  const r = run(c, "fe0c1703");
  assert.equal(r.findings.find(x => x.id === "check-date").status, "수치 불일치");
  const reg = text => ({ registration: { pages: [{ method: "text", words: [], text: `등록번호 1 조사의뢰자 테스트일보 조사기관명 테스트리서치 공동조사기관명 없음 조사일시 ${text} 조사일수 5일 표본의 크기 전체 503 조사방법 무선 ARS` }] } });
  const dateOf = (text, pdfs) => reviewSources({ article: { text }, pdfs, kind: "citation" }).find(f => f.id === "check-date");
  const five = reg(["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"].map(d => `${d} 10 시 00 분 ~ 20 시 00 분`).join(" "));
  const same = dateOf("테스트리서치가 테스트일보 의뢰로 지난달 30일부터 이달 4일까지 503명을 대상으로 조사했다.", five);
  assert.equal(same.status, "충족·일치", same.detail);
  const off = dateOf("테스트리서치가 테스트일보 의뢰로 지난달 29일부터 이달 4일까지 503명을 대상으로 조사했다.", five);
  assert.notEqual(off.status, "충족·일치", off.detail);
}
console.log("qa_1213 ok");
