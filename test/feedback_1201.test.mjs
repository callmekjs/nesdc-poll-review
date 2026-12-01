// 2026-12-01 담당자 의견(17384·17385 뷰스앤뉴스, 17386 디지털타임스, 17387 TV조선)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { trimArticleTail } from "../webservice/lib/articletext.mjs";
import { ANSWER_LIMITS, answerTargets, applyAnswerPicks, tagAnswerSheets } from "../webservice/lib/answersheet.mjs";
import { reviewSources } from "../webservice/lib/review.mjs";

const read = path => readFileSync(new URL(`fixtures/${path}`, import.meta.url), "utf8");
const json = path => JSON.parse(read(path));
const review = (number, text = read(`${number}/article.txt`)) => reviewSources({ article: { text }, pdfs: { registration: json(`${number}/registration.json`) }, kind: "citation" });

// 1) 기사 뒤의 댓글·BEST 클릭 기사·주요 기사까지 읽던 문제(뷰스앤뉴스)
{
  const source = read("17385/viewsnnews_article.txt");
  const { text, cutAt } = trimArticleTail(source);
  assert.equal(cutAt, source.indexOf("\n기능\n") + 1);
  assert.match(text, /홈페이지 참조\.\n최병성 기자$/, "기자 이름까지만 남긴다");
  for (const gone of ["URL복사", "관련기사", "리얼미터", "댓글", "BEST 클릭", "주요 기사"]) assert.ok(!text.includes(gone), `${gone} 은(는) 잘려야 함`);
  assert.equal(source.slice(0, text.length), text, "남은 글자 위치는 그대로다");

  const body = `${"여론조사 결과 국민의힘 41.8%, 민주당 36.6%로 나타났다. ".repeat(12)}\n`;
  const rest = "이번 조사의 표본오차는 95% 신뢰수준에 ±3.1%p다.";
  for (const keep of [
    `댓글쓰기\n${body}${rest}`,                           // 맨 위 댓글 버튼
    `${body}댓글쓰기\n${rest}`,                           // 뒤에 조사 개요
    `${body}댓글쓰기 기능이 바뀌었다는 응답은 10%였다.\n끝`, // 문장 속 낱말
  ]) assert.equal(trimArticleTail(keep).cutAt, null);
  // 맨 위 댓글 버튼이 있어도 본문 뒤의 댓글은 자른다.
  const both = `댓글쓰기\n${body}${rest}\n댓글쓰기\n독자 글`;
  assert.equal(trimArticleTail(both).text, `댓글쓰기\n${body}${rest}`);
  // '관련기사' 아래에 기사 문장이 있으면 그 문장은 남기고 댓글만 자른다.
  const prose = `${body}관련기사\n국민의힘 지지층의 절반 이상은 이번 조사에서 현 지도부를 지지한다고 답했다.\n댓글쓰기\n독자 글`;
  assert.ok(trimArticleTail(prose).text.endsWith("지지한다고 답했다."));
}

// 2) 거짓 빨강 3개: 정답지 "▲긍정(83.1%, 4.0%)"은 민주당·국민의힘 지지층 값인데 전체 긍정 32.0%와 비교했다.
{
  const sheets = json("17387/answersheet.json"), { numbers } = tagAnswerSheets(sheets);
  const article = read("17387/article.txt");
  const run = (text, picks) => { const findings = review("17387", text); applyAnswerPicks(findings, picks, sheets, numbers, text); return findings; };
  const findings = run(article, json("17387/picks.json"));
  assert.deepEqual(findings.filter(f => f.status === "수치 불일치").map(f => f.article.quote), []);
  for (const quote of ["32.0%", "64.9%", "3.1%"]) {
    const f = findings.find(item => item.article?.quote === quote);
    assert.equal(f.status, "추가 확인 필요");
    assert.match(f.detail, /어느 집단/);
  }
  assert.equal(findings.filter(f => f.answerConfirmed && f.status === "충족·일치").length, 10, "기존 초록 10개는 그대로");
  // 묶음이 아닌 숫자는 여전히 빨강을 낸다.
  const wrong = article.replace("조국혁신당 5.5%", "조국혁신당 5.9%");
  assert.deepEqual(run(wrong, json("17387/picks.json")).filter(f => f.status === "수치 불일치").map(f => f.article.quote), ["5.9%"]);
  // 기사 쪽이 이름 없는 묶음이어도 단정하지 않는다. 이름이 붙은 묶음은 이전처럼 비교한다.
  const one = (text, quote, sheetText) => {
    const sheet = [{ id: "a", title: "정답", parts: [{ origin: "text", text: sheetText }] }], start = text.indexOf(quote);
    const list = [{ id: "number-0", status: "추가 확인 필요", comparisonReason: "statistics_unavailable", detail: "", article: { start, end: start + quote.length, quote } }];
    applyAnswerPicks(list, [{ id: "number-0", ref: "r1" }], sheet, tagAnswerSheets(sheet).numbers, text);
    return list[0].status;
  };
  assert.equal(one("서울(27.4%, 50.0%)", "27.4%", "서울 31.2%였다."), "추가 확인 필요");
  assert.equal(one("서울(민주당 27.4%, 국민의힘 50.0%)", "27.4%", "서울 민주당 31.2%였다."), "수치 불일치");
  assert.equal(one("서울(27.4%)", "27.4%", "서울(31.2%)이었다."), "수치 불일치");
}

console.log("feedback_1201 tests passed");
