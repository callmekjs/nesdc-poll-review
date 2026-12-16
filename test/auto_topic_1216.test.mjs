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
// 대통령 지지율(2026-12-16 담당자 추가)
assert.deepEqual(topicsOf("'여론조사 꽃' 대통령 지지율 36.3%…서울 26.6%, 전국 최하", "이재명 대통령 국정수행에 대한 여론의 평가는 전화면접 41.6%"), ["대통령 지지율"]);
assert.deepEqual(topicsOf("李 지지율 16주째 30%대…조기 레임덕 우려", ""), ["대통령 지지율"]);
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
