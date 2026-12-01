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

console.log("feedback_1201 tests passed");
