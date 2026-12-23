// 2026-12-23 담당자: 17420(전국 정당 지지도, 1093명, 20~21일)과 17419(강릉 보궐선거, 510명, 19~20일)가 같은 한길리서치·폴리뉴스라
// 자동 찾기에서 섞임. 전국 조사는 다른 시·군·구 선거 기사를 빼고(이번 조사 근거가 있으면 남김), 지역 조사는 기존 지역 거르기 그대로.
import assert from "node:assert/strict";
import { naverCandidates, searchNames, localOther } from "../webservice/lib/automode.mjs";

const national = { agency: "한길리서치", requester: "KNA25/폴리뉴스", surveyDays: ["2026-12-20", "2026-12-21"], sample: 1093, designated: "2026-12-22 06:00", areaKeys: [] };
// 지역 선거 기사(이번 조사 근거 없음) → 뺀다
assert.equal(localOther(national, "강릉 국회의원 보궐선거, 국민의힘 62.6%·민주당 25.9%", "한길리서치가 폴리뉴스 의뢰로 조사"), "강릉");
assert.equal(localOther(national, "[여론조사] 강릉 보선 국힘 우세", "폴리뉴스·한길리서치"), "강릉");
// 제목에 지명 + 요약에 그 지역 주민 조사 표현(실제 12-22 기사)
assert.equal(localOther(national, "대형 이슈에 묻힌 강릉... 민주당 후보들 \"중앙당이 포기했나\"", "[여론조사 개요] ▲ 폴리뉴스 의뢰로 한길리서치가 2026년 12월 19~20일 강릉시 거주 만 18세 이상 남녀 510명을 대상으로"), "강릉");
assert.equal(localOther(national, "내우외환에 불안한 김민석호…일각선 '비대위설'", "한길리서치가 이날 공개한 여론조사(폴리뉴스 의뢰로 19, 20일 강릉시 거주 유권자 510명 대상 실시)에 따르면"), "강릉");
// 전국 조사 근거가 있으면 남긴다
assert.equal(localOther(national, "강릉 보선 앞두고 李 지지율 하락", "20~21일 전국 1,093명 대상"), false);
assert.equal(localOther(national, "강릉 보선 앞두고 정당 지지도", "전국 만 18세 이상"), false);
// 지역 선거 낱말이 없으면(지명만) 남긴다
assert.equal(localOther(national, "강릉 찾은 장동혁…민주 40%", "한길리서치 조사"), false);
// 시·도 이름(광주·제주)은 지명으로 보지 않는다
assert.equal(localOther(national, "광주 민심 민주 60% 보궐선거 앞두고", "한길리서치"), false);
// 지역 조사에는 쓰지 않는다
assert.equal(localOther({ ...national, areaKeys: ["강릉시", "강릉"] }, "강릉 보궐선거", ""), false);

let n = 0;
const item = (title, description) => ({ title, description, pubDate: "Mon, 22 Dec 2026 09:00:00 +0900", originallink: `https://news.example/${++n}` });
const items = [item("강릉 국회의원 보궐선거 국민의힘 62.6%…민주 25.9%", "한길리서치가 폴리뉴스 의뢰로 실시한 여론조사에서"),
  item("李 대통령 지지율 하락…민주 40.1% 국힘 35%", "폴리뉴스 의뢰 한길리서치가 20~21일 전국 1093명 대상 조사")];
const out = naverCandidates(items, national, searchNames(national));
assert.deepEqual(out.map(a => a.title), ["李 대통령 지지율 하락…민주 40.1% 국힘 35%"]);
console.log("local_mix_1223 ok");
