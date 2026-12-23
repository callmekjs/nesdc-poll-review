// 2026-12-23: 자동 모드가 찾은 기사 중 이미 구글 시트에 적힌 기사 찾기(주소·제목)
import assert from "node:assert/strict";
import { sheetMatchKey, titleKey, parseCsv, buildIndex, lookup } from "../webservice/lib/sheetindex.mjs";

assert.equal(sheetMatchKey("https://news.jtbc.co.kr/article/NB12334062?influxDiv=NAVER"), sheetMatchKey("https://news.jtbc.co.kr/article/NB12334062"));
assert.equal(sheetMatchKey("https://m.wikitree.co.kr/articles/1185667/"), sheetMatchKey("https://www.wikitree.co.kr/articles/1185667"));
assert.notEqual(sheetMatchKey("https://www.mediadf.co.kr/news/articleView.html?idxno=21544"), sheetMatchKey("https://www.mediadf.co.kr/news/articleView.html?idxno=21545"));
assert.equal(titleKey("짧은 제목"), "");
assert.equal(titleKey("포항시장 후보 여론조사 ‘박용선’ 오차범위 내 선두 | 이뉴스투데이"), titleKey("포항시장 후보 여론조사 '박용선' 오차범위 내 선두"));

const csv = ' ,기사 제목,URL,확인자,언론사,공표일시,처리일시,등록번호\n,"제목, 쉼표 ""따옴표"" 있는 긴 기사 제목입니다",https://a.com/1,강미선,가신문,2026-03-26,2026-03-26,15791\n,다른 아주 긴 기사 제목 하나 더 있습니다,https://b.com/2?idxno=5,정슬아,나신문,2026-12-23,2026-12-23,17421\n';
const rows = parseCsv(csv);
assert.equal(rows[1][1], '제목, 쉼표 "따옴표" 있는 긴 기사 제목입니다');
const ix = buildIndex(rows);
const [byUrl, byTitle, none] = lookup(ix, [{ url: "https://www.b.com/2?idxno=5&utm_source=x" }, { url: "https://n.news.naver.com/x", title: '제목, 쉼표 "따옴표" 있는 긴 기사 제목입니다' }, { url: "https://c.com/3", title: "전혀 다른 제목의 기사입니다 하나" }]);
assert.equal(byUrl.how, "url"); assert.equal(byUrl.row, 3); assert.equal(byUrl.checker, "정슬아");
assert.equal(byTitle.how, "title"); assert.equal(byTitle.row, 2);
assert.equal(none, null);
console.log("sheet_lookup_1223 ok");
