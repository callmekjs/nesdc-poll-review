// 2026-12-13 거짓 빨강 7가지(갤럽 17400 인용 기사 4건·최초 공표, 여론조사꽃 17395 AI 빨강)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { reviewSources } from "../webservice/lib/review.mjs";
import { buildAiTables, applyAiCellPicks } from "../webservice/lib/aicells.mjs";

const load = name => JSON.parse(gunzipSync(readFileSync(new URL(`./fixtures/feedback-1213/${name}`, import.meta.url))).toString());
const c = load("cases-17400.json.gz");
const run2 = load("run-17400.json.gz").articles;
const RED = new Set(["수치 불일치", "내용 불일치"]);
const run = (text, kind = "citation") => reviewSources({ article: { text }, pdfs: c.pdfs, kind });
const at = (findings, text, snippet, quote) => {
  const base = text.indexOf(snippet);
  assert.ok(base >= 0, `기사에 '${snippet}' 없음`);
  const f = findings.find(x => x.article && x.article.start >= base && x.article.start < base + snippet.length && x.article.quote === quote);
  assert.ok(f, `${quote} 판정 없음`);
  return f;
};

// 기사 전체: 숫자 빨강이 하나도 없어야 한다
for (const [key, a] of Object.entries(c.articles)) {
  const reds = run(a.text, a.kind).filter(f => f.article && RED.has(f.status) && f.id.startsWith("number-"));
  assert.equal(reds.length, 0, `${key}: ${reds.map(f => f.article.quote).join(", ")}`);
}

// ① '각각' 앞 정당 이름 순서: 개혁신당 2%, 진보당 1%
{
  const t = c.articles.newsis.text, f = run(t);
  const s = "개혁신당과 진보당은 각각 2%, 1%";
  assert.equal(at(f, t, s, "2%").status, "충족·일치");
  assert.match(at(f, t, s, "2%").pdf.column, /개혁신당/);
  assert.equal(at(f, t, s, "1%").status, "충족·일치");
  // 순서를 바꾸면(개혁신당 1%, 진보당 2%) 초록이면 안 된다
  const swapped = t.replace(s, "개혁신당과 진보당은 각각 1%, 2%");
  const g = run(swapped);
  assert.notEqual(at(g, swapped, "개혁신당과 진보당은 각각 1%, 2%", "1%").status, "충족·일치");
}
// ② '부적합' ↔ '적합하지않다'
{
  const t = c.articles.newspim.text, f = run(t);
  const s = "'적합' 37%, '부적합' 35%";
  assert.equal(at(f, t, s, "35%").status, "충족·일치");
  assert.match(at(f, t, s, "35%").pdf.column, /적합하지않다/);
  const g = c.articles.gallup686.text, gf = run(g, "initial");
  assert.equal(at(gf, g, "'장관으로 적합' 17%:부적합 54%", "54%").status, "충족·일치");
}
// ③ '전국 평균(34%)'은 전체 줄
{
  const t = c.articles.sisaweek.text, f = run(t);
  const x = at(f, t, "전국 평균(34%)", "34%");
  assert.equal(x.status, "충족·일치");
  assert.equal(x.pdf.row, "전체");
}
// ④ 한 문장 두 사람: 강금실 25%·40%는 강금실 표
{
  const t = c.articles.gallup686.text, f = run(t, "initial");
  const s = "강금실에 대해서는 '장관으로 적합하다' 25%, '적합하지 않다' 40%";
  for (const q of ["25%", "40%"]) {
    const x = at(f, t, s, q);
    assert.equal(x.status, "충족·일치", q);
    assert.match(x.pdf.table || x.pdf.tableTitle || x.detail, /강금실/, q);
  }
  // 강금실 값을 틀리게 바꾸면 초록이 아니다(빨강 또는 회색)
  const bad = t.replace(s, "강금실에 대해서는 '장관으로 적합하다' 27%, '적합하지 않다' 40%");
  assert.notEqual(at(run(bad, "initial"), bad, "강금실에 대해서는 '장관으로 적합하다' 27%", "27%").status, "충족·일치");
}
// ⑤⑥ 예시 집단 표본오차·어림 표본 수·'기준 ○명' 사례수는 빨강 아님
{
  const t = c.articles.gallup686.text, f = run(t, "initial");
  for (const [s, q] of [["기준 표본오차는 최대 ±10%포인트", "10%포인트"], ["유효표본 약 1,000명", "1,000명"], ["기준 352명", "352명"]])
    assert.ok(!RED.has(at(f, t, s, q).status), q);
  // 전체 표본오차를 틀리게 쓰면 여전히 빨강
  const m = "전국 성인 1,003명에게 물었다. 표본오차는 95% 신뢰수준에 ±4.1%포인트다.";
  const mf = run(m);
  assert.equal(at(mf, m, "±4.1%포인트", "4.1%포인트").status, "수치 불일치");
}
// ⑦ 한 집단 뒤 시점별 숫자 나열은 AI 빨강 금지(여론조사꽃 17395)
{
  const k = load("case-17395.json.gz");
  const text = k.article.text;
  const findings = reviewSources({ article: { text }, pdfs: k.pdfs, kind: k.kind });
  const tables = buildAiTables(k.pdfs, { counts: true });
  const ti = tables.findIndex(t => /범여권/.test(t.title) && t.rows.includes("진보"));
  const from = text.indexOf("진보층에서는");
  const target = findings.find(f => f.article && f.article.start > from && f.article.quote === "17.5%");
  assert.ok(target);
  applyAiCellPicks(findings, [{ id: target.id, table_id: ti, row: "진보", column: "김민석" }], tables, text, { allowRed: true });
  assert.notEqual(findings.find(f => f.id === target.id).status, "수치 불일치");
}
// 2차(같은 날 자동 검토 중 발견): 연합·한겨레·TV조선·MBC·한국경제·연합인포맥스
for (const [key, a] of Object.entries(run2)) {
  const reds = run(a.text, a.kind).filter(f => f.article && RED.has(f.status) && f.id.startsWith("number-"));
  assert.equal(reds.length, 0, `${key}: ${reds.map(f => f.article.quote).join(", ")}`);
}
{
  const g = (key, snippet, quote, column) => { const t = run2[key].text, x = at(run(t), t, snippet, quote); assert.equal(x.status, "충족·일치", key + " " + quote); if (column) assert.match(x.pdf.column, column); };
  g("yna.co.kr", "부적합하다고 한 응답은 54%", "54%", /적합하지않다/);          // '부적합하다' 속 '(적)합하다'
  g("yna.co.kr", "35%가 부적합하다고", "35%", /적합하지않다/);                 // 숫자 바로 뒤 이름
  g("hani.co.kr", "5%만 적합하다고", "5%", /^적합하다$/);                      // '만'
  g("news.einfomax.co.kr", "73%가 청년 고용", "73%", /청년고용/);             // 'A와 B 중' 보기 나열
  g("news.tvchosun.com", "한 후보자는 적합 37%", "37%", /^적합하다$/);          // 성+직함, 사례수 이웃으로 표 확정 금지
  const t = run2["yna.co.kr"].text;
  assert.ok(!RED.has(at(run(t), t, "응답률 16%", "16%").status));               // 응답 비율 '응답률'
  // 값을 틀리게 바꾸면 초록이 아니다
  const bad = t.replace("부적합하다고 한 응답은 54%", "부적합하다고 한 응답은 57%");
  assert.notEqual(at(run(bad), bad, "부적합하다고 한 응답은 57%", "57%").status, "충족·일치");
}
// 3차: '적합 응답률', '부정평가자 540명', '적합 여부', '진보층마저', '9%는 답하지 않았다', '○명에게 … 물은 결과'(조사기관 소개)
{
  for (const key of ["newscape.co.kr", "hani.co.kr#정년"]) {
    const f = run(run2[key].text);
    for (const id of ["agency", "requester"]) assert.equal(f.find(x => x.id === "check-" + id)?.status, "충족·일치", key + " " + id);
  }
  const t = run2["hankyung.com#정년"].text, f = run(t);
  assert.equal(at(f, t, "73%가 청년 고용", "73%").status, "충족·일치");
  assert.ok(!RED.has(at(f, t, "9%는 답하지", "9%").status));
  const e = run2["etnews.com"].text;
  for (const q of ["22%", "13%"]) assert.ok(!RED.has(at(run(e), e, "적합 응답률은 각각 22%, 13%", q).status), q);
}
console.log("false_red_1213 ok");
