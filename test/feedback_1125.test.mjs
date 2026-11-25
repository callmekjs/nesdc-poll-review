// 2026-11-25 운영 의견 3건(경기일보·공공뉴스·국제신문) 회귀 테스트.
// 기사 글은 운영 기록에 저장된 본문을 그대로 옮겨 둔 것이다(뉴스 사이트에 다시 접속하지 않는다).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pollScope } from "../webservice/lib/pollscope.mjs";
import { segments } from "../webservice/lib/numbers.mjs";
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
  const findings = judge(kyeonggi);
  const target = numberAt(findings, kyeonggi, "44%", "▲경기·인천");
  assert.equal(target.status, "추가 확인 필요");
  const tables = buildAiTables(pdfs);
  const party = tables.findIndex(t => t.page === 13 && /정당/.test(t.title) && t.rows.includes("인천/경기"));
  assert.ok(party >= 0, "13쪽 정당 지지도 표");
  const stats = applyAiCellPicks(findings, [{ id: target.id, table_id: party, row: "인천/경기", column: "더불어민주당" }], tables, kyeonggi);
  assert.equal(target.status, "추가 확인 필요");
  assert.equal(stats.unanchored, 1);
}

console.log("feedback 2026-11-25 regression passed");
