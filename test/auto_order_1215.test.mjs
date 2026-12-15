// 2026-12-15 담당자: "자동 모드는 _1의 최초 공표 시점부터 찾아 줘"(17402 리얼미터·아시아경제).
// ① 같은 기관·같은 의뢰자가 여러 조사를 함께 발표한 기사(요약엔 다른 조사 날짜·표본만)도 지정일시 근처면 남긴다.
// ② 근거 약한 기사 표시(weak)가 목록 정리(cleanArticles)에서 지워지지 않는다.
import assert from "node:assert/strict";
import { naverCandidates, searchNames, cleanArticles } from "../webservice/lib/automode.mjs";

const facts = { agency: "리얼미터", requester: "아시아경제", media: "아시아경제",
  surveyDays: ["2026-12-10", "2026-12-11"], sample: 1012, designated: "2026-12-13 14:00" };
const names = searchNames(facts);
let n = 0;
const item = (title, description, pubDate) => ({ title, description, pubDate, originallink: `https://news.example/${++n}` });
const joint = item("曺탄핵 직후 李대통령 지지율 '20%대'까지 밀려…'취임 후 최저'[아경-리...",
  "아시아경제 의뢰로 여론조사업체 리얼미터가 실시해 14일 발표한 정례 여론조사(이달 7일부터 11일까지 5일간 전국 18세 이상 유권자 2515명 대상) 33.2%",
  "Mon, 14 Dec 2026 06:00:00 +0900");
const nextWeek = item("李 지지율 31%…[리얼미터]",
  "리얼미터가 아시아경제 의뢰로 14일부터 18일까지 전국 18세 이상 2520명을 대상으로 조사한 결과 31.0%",
  "Mon, 21 Dec 2026 06:00:00 +0900");
const otherRequester = item("국민 60% \"정년 연장 찬성\"",
  "리얼미터가 에너지경제신문 의뢰로 지난 8~9일 전국 1004명에게 물은 결과 60%", "Mon, 14 Dec 2026 07:00:00 +0900");
const out = naverCandidates([joint, nextWeek, otherRequester], facts, names, 7);
const urls = out.map(a => a.url);
assert.ok(urls.includes(joint.originallink), "함께 발표한 최초 기사는 남김");
assert.ok(!urls.includes(nextWeek.originallink), "다음 주 같은 의뢰자 조사는 뺌(지정일시 이틀 넘음)");
assert.ok(!urls.includes(otherRequester.originallink), "다른 의뢰자의 다른 조사는 뺌");

const cleaned = cleanArticles([{ url: "https://news.example/a", weak: true }, { url: "https://news.example/b" }], 10);
assert.equal(cleaned[0].weak, true, "weak 표시 유지");
assert.equal(cleaned[1].weak, undefined);
console.log("auto_order_1215 ok");
