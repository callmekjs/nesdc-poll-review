// 2026-12-16 담당자 결정: 자동 모드는 정당 지지도·차기 대선 후보·차기 총선 기사만 자동 검토한다(제목·요약 기준).
import assert from "node:assert/strict";
import { topicsOf } from "../webservice/lib/automode.mjs";

assert.deepEqual(topicsOf("[정당 지지율] 민주 0.5%p↑·국힘 5.3%p↑", ""), ["정당 지지도"]);
assert.deepEqual(topicsOf("민주당 지지율 35%·국민의힘 26%", ""), ["정당 지지도"]);
assert.deepEqual(topicsOf("조희대 탄핵, 무당층 63.9% 반대", ""), ["정당 지지도"]);
assert.deepEqual(topicsOf("차기 대선 후보 적합도 1위", ""), ["차기 대선 후보"]);
assert.deepEqual(topicsOf("대권주자 선호도", ""), ["차기 대선 후보"]);
assert.deepEqual(topicsOf("2028 총선 앞두고", ""), ["차기 총선"]);
// 다른 주제: 장관 임명 찬반·기관 신뢰도
// 대통령 지지율은 12-16에 넣었다가 12-29 담당자 결정으로 뺌(선거 문항은 정당 지지도·차기 총선·차기 대선 3가지뿐)
assert.deepEqual(topicsOf("'여론조사 꽃' 대통령 지지율 36.3%…서울 26.6%, 전국 최하", "이재명 대통령 국정수행에 대한 여론의 평가는 전화면접 41.6%"), []);
assert.deepEqual(topicsOf("李 지지율 16주째 30%대…조기 레임덕 우려", ""), []);
assert.deepEqual(topicsOf("한준호 임명에 이 대통령 발언 소환", "한 장관 임명에 반대한다는 응답은 68%"), []);
assert.deepEqual(topicsOf("한준호 임명 반대 68%…진보층도 과반", "반대 응답은 전화면접 68.3%"), []);
assert.deepEqual(topicsOf("[국가기관 신뢰도] 1위 '헌재' 47% vs 꼴찌 '국회' 22%", ""), []);
// 정당 이름만 나오고 지지·% 없으면 아님
assert.deepEqual(topicsOf("민주당 원내대표 기자회견", "국회에서 열린 회견"), []);
console.log("auto_topic_1216 ok");
// 유튜브 같은 영상은 주소 모양이 달라도 같은 기사로 본다(이미 검토한 최초 공표 영상을 다시 검토하지 않게).
import { articleKey } from "../webservice/lib/automode.mjs";
assert.equal(articleKey("https://www.youtube.com/live/97l3EabS64I"), articleKey("https://www.youtube.com/watch?v=97l3EabS64I"));
assert.equal(articleKey("https://youtu.be/97l3EabS64I?si=abc"), articleKey("https://m.youtube.com/watch?v=97l3EabS64I&t=30"));
assert.notEqual(articleKey("https://www.youtube.com/watch?v=97l3EabS64I"), articleKey("https://www.youtube.com/watch?v=AAAAAAAAAAA"));
console.log("youtube key ok");
// 기관 별칭(2026-12-16 담당자): '김어준의 꽃' 등은 여론조사꽃으로 읽는다. 다른 기관 조사에는 적용하지 않는다.
import { canonicalText, aliasesOf, sameSurveyHints } from "../webservice/lib/automode.mjs";
const flower = { agency: "여론조사꽃", requester: "여론조사꽃", sample: 1006 };
assert.equal(canonicalText(flower, "김어준의 ‘꽃’도 李지지율 석달 만 최저치"), "여론조사꽃도 李지지율 석달 만 최저치");
assert.equal(canonicalText(flower, "김어준 씨가 운영하는 여론조사기관 ‘꽃’이 11~12일"), "여론조사꽃이 11~12일");
assert.equal(canonicalText(flower, "김어준씨가 운영하는 여론조사업체에서"), "여론조사꽃에서");
assert.equal(canonicalText(flower, "김어준 씨는 이날 유튜브에서"), "김어준 씨는 이날 유튜브에서");
assert.equal(canonicalText({ agency: "리얼미터" }, "김어준의 ‘꽃’"), "김어준의 ‘꽃’");
assert.deepEqual(aliasesOf(flower)[0].queries, ["꽃 여론조사", "김어준 꽃"]);
assert.equal(sameSurveyHints(flower, "김어준의 ‘꽃’이 1006명을 조사").agency, true);
console.log("agency alias ok");

// 결과 보도·사설 칼럼 나누기(2026-12-16)
{
  const { articleType } = await import("../webservice/lib/automode.mjs");
  const assert = (await import("node:assert/strict")).default;
  assert.equal(articleType("李대통령 지지율 33.2%…취임 후 최저", "표본오차는 95% 신뢰수준에서 ±2.0%포인트"), "report");
  assert.equal(articleType("[사설] 李대통령 지지율 최저치", "표본오차 ±3.1%p"), "opinion");
  assert.equal(articleType("[손성진 칼럼] MZ 세대와 미래 정치", ""), "opinion");
  assert.equal(articleType("국민주권 외치는 李정부의 국민 기만[포럼]", ""), "opinion");
  assert.equal(articleType("(시론)노무현의 '리멤버 1219'", ""), "opinion");
  assert.equal(articleType("한준호 '부적합' 54% '적합' 17%", "한국갤럽 조사에서"), "");
  console.log("article type ok");
}
// 지역 조사(17406 서대문갑): 지역 이름 없는 전국 기사·'서대문'만 지나가는 기사는 빼고, 서대문갑 조사 기사는 남긴다.
{
  const { areaKeysOf, naverCandidates } = await import("../webservice/lib/automode.mjs");
  const head = "선거구분 제23대 국회의원선거\n서울특별시 서대문구\n지역\n여론조사 명칭 갑 선거구\n조사의뢰자 전국단위 신문 : 미디어트리뷴\n조사지역 서울특별시";
  const keys = areaKeysOf(head);
  assert.deepEqual([...keys], ["서대문구", "서대문"]);
  assert.deepEqual(keys.seats, ["서대문구갑", "서대문갑"]);
  assert.deepEqual(areaKeysOf("선거구분 기타\n조사의뢰자 뉴스1\n조사지역 전국"), []);
  const facts = { agency: "리얼미터", requester: "미디어트리뷴", areaKeys: [...keys], areaSeats: keys.seats, designated: "2026-12-14 12:00", surveyDays: ["2026-12-10", "2026-12-11"], sample: 500 };
  const at = "Mon, 15 Dec 2026 09:00:00 +0900";
  const items = [
    { title: "민주당 4연승 서대문갑마저…심상찮은 수도권 민심", description: "미디어트리뷴 의뢰로 리얼미터가 지난 10~11일 실시한 조사다. 긍정평가는 31.0%", link: "https://a.kr/1", pubDate: at },
    { title: "李 지지율 20%대 진입…40대·중도층 동반 하락", description: "리얼미터 여론조사에서 긍정평가는 29.8%", link: "https://a.kr/2", pubDate: at },
    { title: "李 지지율 첫 20%대…박지원", description: "여론조사 긍정 평가 29.8%… 서울 서대문구 남가좌동 빌라 화재", link: "https://a.kr/3", pubDate: at },
  ];
  const out = naverCandidates(items, facts, ["리얼미터", "미디어트리뷴"], 7, { strict: false });
  assert.deepEqual(out.map(a => a.url), ["https://a.kr/1"]);
  console.log("auto area ok");
}
// 17407(비전코리아·올리서치): 이름 없이 다른 조사기관(한길리서치·퓨리서치)만 나오는 글은 근거 약함으로도 남기지 않는다.
{
  const { naverCandidates } = await import("../webservice/lib/automode.mjs");
  const facts = { agency: "(주)비전코리아", requester: "올리서치", areaKeys: [], designated: "2026-12-14 15:00", surveyDays: ["2026-12-13"], sample: 1047 };
  const at = "Tue, 16 Dec 2026 09:00:00 +0900";
  const items = [
    { title: "[맞수다] 탄핵 비판 여론 확산", description: "한길리서치 여론조사인데요. 긍정이 29.8% 부정평가가 68.5% 나왔습니다.", link: "https://a.kr/1", pubDate: at },
    { title: "AI 이용자의 요구", description: "설문에서 긍정 응답은 67%였고 미 여론조사기관 퓨리서치센터의", link: "https://a.kr/2", pubDate: at },
    { title: "李 지지율 하락", description: "여론조사에서 긍정평가는 31.0%로 나타났다", link: "https://a.kr/3", pubDate: at },
  ];
  assert.deepEqual(naverCandidates(items, facts, ["비전코리아", "올리서치"], 7, { strict: false }).map(a => a.url), ["https://a.kr/3"]);
  console.log("auto other pollster ok");
}
// 우리 기관 이름이 있으면 다른 기관이 함께 나와도 남긴다(17402 리얼미터: "14일 리얼미터 조사 33.2%… 한국갤럽 35%").
{
  const { naverCandidates } = await import("../webservice/lib/automode.mjs");
  const facts = { agency: "(주)리얼미터", requester: "아시아경제", areaKeys: [], designated: "2026-12-14 06:00", surveyDays: ["2026-12-10", "2026-12-11"], sample: 1012 };
  const items = [{ title: "靑, 李대통령 지지율 최저치에", description: "14일 리얼미터 조사에서 긍정 평가가 33.2%로 최저치를 기록하고, 한국갤럽 조사에서도 35%로 최저치를 나타낸 여론조사", link: "https://a.kr/9", pubDate: "Mon, 15 Dec 2026 09:00:00 +0900" }];
  assert.equal(naverCandidates(items, facts, ["리얼미터", "아시아경제"], 7, { strict: false }).length, 1);
  console.log("auto own+other ok");
}
// 지역 읽기 경계: 전국이면 명칭에 지명이 있어도 전국, 시·도는 줄임말·본래 이름 둘 다, 여러 구는 모두, 의뢰자 여럿이면 하나만 나와도 남김.
{
  const { areaKeysOf, naverCandidates } = await import("../webservice/lib/automode.mjs");
  const k = (head, region) => [...areaKeysOf(`선거구분 ${head}\n조사의뢰자 X\n조사지역 ${region}`)];
  assert.deepEqual(k("기타 지역 전국 전체 선거명 (부산광역시 해운대구 현안)", "전국"), []);
  assert.deepEqual(k("지방선거 경상남도 전체 선거명 경상남도지사선거", "경상남도"), ["경남", "경상남도"]);
  assert.deepEqual(k("국회의원선거 서울특별시 마포구, 서울특별시 서대문구", "서울특별시"), ["마포구", "마포", "서대문구", "서대문"]);
  assert.deepEqual(k("기타 선거명 현안", "경기도 성남시"), ["성남시", "성남"]);
  const facts = { agency: "한국갤럽", requester: "강원일보/강원도민일보/G1방송", areaKeys: ["태백시", "태백"], areaSeats: [], designated: "2026-12-14 06:00", surveyDays: ["2026-12-10"], sample: 500 };
  const items = [{ title: "태백시장 적합도", description: "G1방송 의뢰 여론조사 결과 김OO 후보 32.1%", link: "https://a.kr/t", pubDate: "Mon, 15 Dec 2026 09:00:00 +0900" }];
  assert.equal(naverCandidates(items, facts, ["한국갤럽"], 7, { strict: false }).length, 1);
  console.log("auto area edges ok");
}
// 시·군 조사(17070 태백, 강원 18개 시·군 공동조사): 도 전체 합산 기사는 근거 약함으로 남기고, 제목이 다른 시·군 기사는 뺀다.
{
  const { areaFit, areaKeysOf } = await import("../webservice/lib/automode.mjs");
  const k = areaKeysOf("선거구분 제9회 전국동시지방선거\n강원특별자치도 태백시\n조사의뢰자 X\n조사지역 강원특별자치도");
  const facts = { areaKeys: [...k], areaSido: k.sido, requester: "강원일보/강원도민일보/G1방송" };
  assert.equal(k.sido, "강원");
  assert.equal(areaFit(facts, "<여론> 도지사, 우상호 44.7%vs김진태 37.4% G1 방송 등 도내 4개 언론사 강원자치도지사", "<여론> 도지사, 우상호 44.7%vs김진태 37.4%"), "province"); // "G1 방송"처럼 띄어 써도 의뢰자로 알아봄
  assert.equal(areaFit(facts, "강원서 민주 41.5% 강원일보 공동 여론조사", "강원서 민주 41.5%"), "province");
  assert.equal(areaFit(facts, "[영월군 여론조사] 군수 접전 강원일보 태백·영월", "[영월군 여론조사] 군수 접전"), false);
  assert.equal(areaFit(facts, "강릉시장 김중남 43.3% 강원일보 강원 강릉시 거주", "강릉시장 김중남 43.3%"), false);
  assert.equal(areaFit(facts, "태백시장 후보 지지도 강원일보", "태백시장 후보 지지도"), "in");
  assert.equal(areaFit({ areaKeys: [] }, "아무 글", "제목"), "in"); // 전국 조사
  console.log("auto province ok");
}
