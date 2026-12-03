// 2026-11-25 운영 의견 3건(경기일보·공공뉴스·국제신문) 회귀 테스트.
// 기사 글은 운영 기록에 저장된 본문을 그대로 옮겨 둔 것이다(뉴스 사이트에 다시 접속하지 않는다).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pollScope } from "../webservice/lib/pollscope.mjs";
import { compareSurveyDate, segments } from "../webservice/lib/numbers.mjs";
import { reviewSources } from "../webservice/lib/review.mjs";
import { buildAiTables, applyAiCellPicks } from "../webservice/lib/aicells.mjs";
import { spawnSync } from "node:child_process";

const FIX = join(import.meta.dirname, "fixtures", "17369");
const own = ["한국갤럽조사연구소", "한국갤럽자체조사", "한국갤럽홈페이지"];
const scopeOf = text => pollScope(text, segments(text), own);

// 1) 사진 출처 꺾쇠(<사진제공=청와대>)는 다른 매체·다른 조사 이름이 아니다.
//    공공뉴스(idxno=108244)는 이 표기 하나 때문에 뒤 문장이 모두 '다른 조사'가 되어 숫자 38개가 회색이었다.
const news00 = readFileSync(join(FIX, "00news_article.txt"), "utf8");
assert.equal(scopeOf(news00).multi, false, "사진 출처만 있는 기사는 단일 조사 기사");
assert.equal(scopeOf("한국갤럽 조사에서 40%였다. <사진제공=리얼미터> 이어 50%였다.").multi, false);
for (const credit of ["<사진=연합뉴스>", "<사진제공=청와대>", "<사진출처: 뉴시스>", "<그래픽=김철수 기자>", "<자료제공=한국갤럽>"]) {
  const text = `한국갤럽 조사에서 40%였다. ${credit}`;
  assert.equal(scopeOf(text).multi, false, credit);
}
// 진짜 꺾쇠 매체명은 그대로 다른 조사로 본다.
const mixed = "한국갤럽 조사에서 40%였다. <아시아경제>가 의뢰한 조사에서는 35%였다.";
assert.equal(scopeOf(mixed).multi, true);
assert.equal(scopeOf(mixed).at(mixed.indexOf("35%")), "other");

// 2) 조사일자 "17∼19일"의 ∼(U+223C)도 날짜 범위 표시다(경기일보 20261120580112).
const registration = JSON.parse(readFileSync(join(FIX, "registration.json"), "utf8"));
const kyeonggi = readFileSync(join(FIX, "kyeonggi_article.txt"), "utf8");
const regOnly = { registration, questionnaire: { pages: [] }, statistics: { pages: [], table_values: [] } };
const dateOf = text => reviewSources({ article: { text }, pdfs: regOnly, kind: "citation" }).find(f => f.id === "check-date");
assert.equal(dateOf(kyeonggi.replace("17∼19일", "17~19일")).status, "충족·일치", "기준: ~ 표기");
assert.equal(dateOf(kyeonggi).status, "충족·일치", dateOf(kyeonggi).detail);
assert.equal(dateOf(kyeonggi.replace("17∼19일", "17〜19일")).status, "충족·일치");
const monthEnd = { registration: { pages: [{ text: "조사일시 2026-11-30 2026-12-01 2026-12-02 조사일수 3일" }] } };
assert.equal(compareSurveyDate("11월 30∼12월 2일", monthEnd).ok, true);
assert.equal(compareSurveyDate("11월 30∼12월 3일", monthEnd).ok, false);
const yearEnd = { registration: { pages: [{ text: "조사일시 2026-12-31 2027-01-01 2027-01-02 조사일수 3일" }] } };
assert.equal(compareSurveyDate("2026년 12월 31일부터 2027년 1월 2일까지", yearEnd).ok, true);
// 날을 나열한 조사일 "29일과 30일"·"29·30일"(2026-12-03 17387 여론조사공정). 틀린 날을 나열하면 계속 불일치.
const twoDays = { registration: { pages: [{ text: "조사일시 2026-11-29 2026-11-30 조사일수 2일" }] } };
for (const q of ["29일과 30일", "11월 29·30일", "29, 30일", "11월 29일과 30일"]) assert.equal(compareSurveyDate(q, twoDays).ok, true, q);
assert.equal(compareSurveyDate("28일과 30일", twoDays).ok, false);
{
  // 실제 등록현황(17387)으로 기사 전체 흐름에서도 조사일 초록
  const reg = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "17387", "registration.json"), "utf8"));
  const text = "여론조사공정이 펜앤마이크 의뢰로 지난달 29일과 30일 이틀간 전국 만 18세 이상 남녀 1003명을 대상으로 조사했다.";
  const f = reviewSources({ article: { text }, pdfs: { registration: reg, questionnaire: { pages: [] } }, kind: "citation" }).find(x => x.id === "check-date");
  assert.equal(f.status, "충족·일치", f.detail);
}

// 결과통계표(17369_3.pdf)를 읽는다.
const extracted = spawnSync(process.env.PYTHON || "python", [join(import.meta.dirname, "..", "webservice", "extract_pdf.py")], {
  input: JSON.stringify({ base64: readFileSync(join(FIX, "17369_3.pdf")).toString("base64") }), encoding: "utf8", maxBuffer: 100 * 1024 * 1024,
});
assert.equal(extracted.status, 0, extracted.stderr);
const pdfs = { registration, questionnaire: { pages: [] }, statistics: JSON.parse(extracted.stdout) };
const judge = text => reviewSources({ article: { text }, pdfs, kind: "citation" });
const numberAt = (findings, text, quote, after) => findings.find(f => f.id.startsWith("number-") && f.article.start === text.indexOf(quote, text.indexOf(after)));

// 3) 운영에서 AI가 "▲경기·인천(44%)…의 지지율"을 13쪽 정당 지지도 '인천/경기 / 더불어민주당'(44%)에 맞춰 거짓 초록이 됐다.
{
  const tables = buildAiTables(pdfs);
  const party = tables.findIndex(t => t.page === 13 && /정당/.test(t.title) && t.rows.includes("인천/경기"));
  assert.ok(party >= 0, "13쪽 정당 지지도 표");
  for (const text of ["▲경기·인천(44%)의 지지율을 보였다.", "인천·경기에서 민주주의 만족도는 44%를 기록했다."]) {
    const findings = judge(text);
    const target = findings.find(f => f.article?.quote === "44%");
    assert.equal(target.status, "추가 확인 필요");
    const stats = applyAiCellPicks(findings, [{ id: target.id, table_id: party, row: "인천/경기", column: "더불어민주당" }], tables, text);
    assert.equal(target.status, "추가 확인 필요");
    assert.equal(stats.unanchored, 1);
  }
  for (const text of ["김 후보는 40%의 지지도를 보였다.", "응답자의 40%가 긍정적으로 평가하지는 않았다.", "대통령 직무 수행 평가에서 응답자의 40.04%가 긍정적으로 평가했다."]) {
    const findings = judge(text);
    const target = findings.find(f => /number-/.test(f.id) && /40/.test(f.article?.quote));
    assert.equal(target.status, "추가 확인 필요");
    const approval = tables.findIndex(t => t.page === 10 && /직무/.test(t.title) && t.columns.includes("잘하고있다"));
    applyAiCellPicks(findings, [{ id: target.id, table_id: approval, row: "전체", column: "잘하고있다" }], tables, text);
    assert.equal(target.status, "추가 확인 필요");
  }
}

// 4) 뜻 단어가 숫자 '뒤'에 붙은 경우("진보층의 66%의 지지도", "응답자의 40%가 긍정적으로 평가", "10%는 의견을 유보").
//    같은 뜻 단어장 연결이므로 값이 똑같을 때만 초록, 다르면 회색(빨강 금지).
{
  const findings = judge(kyeonggi);
  for (const [region, row] of [["▲경기·인천", "인천/경기"], ["▲대전·세종·충청", "대전/세종/충청"]]) {
    const f = numberAt(findings, kyeonggi, "44%", region);
    assert.equal(f.status, "충족·일치", f.detail);
    assert.equal(f.pdf.page, 10);
    assert.equal(f.pdf.row, row);
    assert.equal(f.pdf.column, "잘하고있다");
  }
  for (const [quote, after, row] of [["66%", "진보층의", "진보"], ["16%", "보수층은", "보수"]]) {
    const f = numberAt(findings, kyeonggi, quote, after);
    assert.equal(f.status, "충족·일치", `${quote} → ${f.detail}`);
    assert.equal(f.pdf.row, row); assert.equal(f.pdf.column, "잘하고있다");
  }
  assert.equal(findings.filter(f => f.status === "수치 불일치").length, 0, "경기일보는 실제 오류가 없다");
  // '지지' 한 단어("과반 이상의 지지")는 연결하지 않는다.
  assert.notEqual(numberAt(findings, kyeonggi, "51%", "40대(").status, "충족·일치");

  const news = judge(news00);
  for (const [quote, after, column] of [["40%", "응답자의", "잘하고있다"], ["10%", "49%였으며", "의견유보"]]) {
    const f = numberAt(news, news00, quote, after);
    assert.equal(f.status, "충족·일치", `${quote} → ${f.detail}`);
    assert.equal(f.pdf.row, "전체"); assert.equal(f.pdf.column, column);
  }
  assert.equal(news.filter(f => f.status === "수치 불일치").length, 0, "공공뉴스는 실제 오류가 없다");
  const newsGreen = news.filter(f => f.id.startsWith("number-") && f.status === "충족·일치").length;
  // 11쪽 이유 표는 운영에서 AI 쪽 읽기로만 읽혀 여기엔 없으므로 운영(25)보다 적다.
  assert.ok(newsGreen >= 16, `사진 출처 수정 + 뒤 뜻 단어: 초록 ${newsGreen}`);

  // 값이 다르면 회색(빨강 금지)
  for (const [text, quote] of [["이념 성향 별로는 진보층의 61%의 지지도를 보였다.", "61%"], ["응답자의 43%가 긍정적으로 평가했다.", "43%"]]) {
    const f = judge(text).find(x => x.article?.quote === quote);
    assert.equal(f.status, "추가 확인 필요", text);
  }
  // 숫자와 뜻 단어 사이에 다른 숫자가 끼면 연결하지 않는다.
  const between = "응답은 40%, 49%의 긍정 평가로 나뉘었다.";
  assert.notEqual(judge(between).find(x => x.article?.quote === "40%")?.pdf?.column, "잘하고있다");
}

console.log("feedback 2026-11-25 regression passed");
