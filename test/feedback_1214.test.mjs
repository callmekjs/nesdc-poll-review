// 2026-12-14 담당자 의견(NBS 17399·17406): 공동 의뢰자 나눠 찾기, 기관 목록 뒤 조사 개요 줄, '심의위' 줄임, 대상·사흘간 낱말의 조사일,
// 기사 속 글자로 풀린 표(lib/articlegrid.mjs), 주소 꼬리(%26ref%3D) 중복. 회색·빨강 → 초록만, 새 빨강 0.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { reviewSources } from "../webservice/lib/review.mjs";
import { articleKey } from "../webservice/lib/automode.mjs";

const { pdfs, articles } = JSON.parse(gunzipSync(readFileSync(new URL("./fixtures/nbs-1214/case-17399.json.gz", import.meta.url))).toString());
const run = id => reviewSources({ article: { text: articles[id] }, pdfs, kind: "citation", siblings: [] });
const GREEN = "충족·일치";
const item = (list, id) => list.find(f => f.id === id)?.status;
const RED = ["수치 불일치", "내용 불일치", "누락 의심"];

const changup = run("changup"), thereport = run("thereport"), pressian = run("pressian"), dailiang = run("dailiang");
for (const list of [changup, thereport, pressian, dailiang]) assert.equal(item(list, "check-requester"), GREEN, "① 공동 의뢰자");
assert.equal(item(thereport, "check-agency"), GREEN, "② 기관 목록 뒤 조사 개요 줄");
assert.equal(item(pressian, "check-nesdc_reference"), GREEN, "⑤ 심의위 홈페이지");
assert.equal(item(dailiang, "check-date"), GREEN, "④ 12월 7일부터 9일까지 사흘간");
// 기사 속 표: 지역별·연령별·기준금리 표의 숫자가 결과표 칸과 이어져 초록
const grid = changup.filter(f => f.comparisonReason === "article_grid");
assert.ok(grid.length >= 70, `기사 속 표 초록 ${grid.length}`);
assert.ok(grid.every(f => f.status === GREEN && parseFloat(f.article.quote) === parseFloat(f.expected)));
for (const list of [changup, thereport, pressian, dailiang]) assert.equal(list.filter(f => f.article && RED.includes(f.status)).length, 0, "빨강 0");
// 주소 꼬리
assert.equal(articleKey("https://pressian.com/pages/articles/2026121011235617802%26ref%3Dgoogle"), articleKey("https://www.pressian.com/pages/articles/2026121011235617802"));
console.log("feedback_1214 ok");
