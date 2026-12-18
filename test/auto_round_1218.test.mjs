// 2026-12-18 담당자 "자동 모드가 가끔 관계없는 기사를 가져온다": 정례 조사는 회차마다 기관·의뢰자·표본 수(2001명)·발표 요일이 같아서,
// 네이버 요약에 다른 조사 기간(지난 회차 '11월 28~30일')이 적혀 있어도 표본 수·발표일만으로 '이번 조사 기사'가 됐다(17409 뉴스1 → 빨강 12).
import assert from "node:assert/strict";
import { naverCandidates, searchNames } from "../webservice/lib/automode.mjs";

const facts = { agency: "조원씨앤아이", requester: "스트레이트뉴스", media: "스트레이트뉴스 홈페이지", sample: 2001,
  surveyDays: ["2026-12-12", "2026-12-13", "2026-12-14"], designated: "2026-12-16 05:00", areaKeys: [] };
const names = searchNames(facts);
let n = 0;
const item = (title, description, pubDate = "Wed, 16 Dec 2026 15:10:00 +0900") => ({ title, description, pubDate, originallink: `https://news.example/${++n}` });
const lastRound = item("차기 대선 적합도 오세훈 3연속 1위…범여 조국, 김민석 앞질러",
  "조원씨앤아이가 스트레이트뉴스 의뢰로 지난 11월 28~30일 사흘간 전국 성인남여 2001명을 대상으로 조사해 16일 발표한 '26차 여론조사' 결과를 보면 오 시장 18.6%, 장동혁 국민의힘 대표 14.3%");
const keep = [
  // 이번 회차(12~14일)를 말하면서 지난 회차와 비교한 기사는 남긴다.
  item("李대통령 긍정평가 29.4% 첫 20%대", "조원씨앤아이가 스트레이트뉴스 의뢰로 지난 12~14일 2001명에게 물은 결과 29.4%로 지난 조사(11월 28~30일) 35.8%보다 6.4%p 떨어졌다"),
  // 조사 기간 없이 표본 수만 있는 기사도 그대로 남긴다.
  item("[속보]차기대선? 2001명에게 물은 결과…오세훈 단독선두", "스트레이트뉴스 의뢰 조원씨앤아이 조사에서 오세훈 21.0%"),
];
for (const strict of [false, true]) {
  const out = naverCandidates([lastRound, ...keep], facts, names, 7, { strict });
  const urls = new Set(out.map(a => a.url));
  assert.ok(!urls.has(lastRound.originallink), `지난 회차 기사는 빼야 함(strict=${strict})`);
  for (const it of keep) assert.ok(urls.has(it.originallink) && !out.find(a => a.url === it.originallink).weak, `남겨야 함(strict=${strict}): ${it.title}`);
}
console.log("auto_round_1218 ok");
// 이번 조사 기간과 겹치는 잘못 적은 날짜('12~13일')의 기사는 남긴다(조사일 오류를 잡아야 할 인용 기사).
{
  const typo = item("[한길리서치] 李대통령 국정 지지율 29.8%", "조원씨앤아이가 스트레이트뉴스 의뢰로 지난 12~13일 전국 만 18세 이상 남녀 2001명을 대상으로 실시했다. 긍정 29.4%");
  for (const strict of [false, true]) assert.ok(naverCandidates([typo], facts, names, 7, { strict }).length === 1, `날짜를 잘못 적은 이번 조사 기사는 남겨야 함(strict=${strict})`);
}
console.log("auto_round_1218 typo ok");
