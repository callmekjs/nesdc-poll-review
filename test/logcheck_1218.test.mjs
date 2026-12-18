// 2026-12-18 로그 점검: 본문 대신 다른 글 읽음, 저작권 줄 뒤 다른 기사 목록, '한달 전·나흘 후 조사', 관계없는·지난 조사 날짜.
import assert from "node:assert/strict";
import { bodyLooksWrong, trimArticleTail } from "../webservice/lib/articletext.mjs";
import { articlePeriod } from "../webservice/lib/numbers.mjs";

// ① 허프포스트 '인기기사' 목록·cpbc 메뉴는 본문이 아니다. 제목과 표현이 다른 정상 기사(위키트리)는 아니라고 하지 않는다.
const sidebar = "인기기사\n1\n삼성SDI 말레이시아에 생산시설 4조8천억 규모 증설 제안 : 기존 2공장 투자계획의 3배 육박\n2\n'반명 낙인에 공천 날아갈라' 입 닫는 민주당 : 지지율 바닥에 2028 총선 위기론 확산\n3\n미국 하원, 중국산 자동차 금지법안 가결";
assert.equal(bodyLooksWrong(sidebar, "[한국갤럽] 민주당 32% 국민의힘 33%, 김민석 대표 취임 123일 만에 지지도 역전", "허프포스트코리아"), true);
assert.equal(bodyLooksWrong(sidebar, "허프포스트코리아", "허프포스트코리아"), true);
assert.equal(bodyLooksWrong("CPBC\nWYD\nVOD\nNews\n로그인\n편성표", "cpbc News : [시사천국] \"오늘이 최고 지지율\"…이재명 첫 20%대", ""), true);
const real = "차기 대통령감으로 누가 가장 적합한가 여론조사 결과\n\n차기 대통령감으로 누가 가장 적합한지를 묻는 여론조사에서 오세훈 서울시장이 1위를 차지했다. 한동훈 전 대표가 뒤를 이었다. 이번 조사는 전화면접으로 진행됐다.";
assert.equal(bodyLooksWrong(real, "“차기 대통령감은 누구?” 국민 1021명에게 물어봤더니…", "위키트리"), false);

// ② 저작권 줄 뒤 '브랜드 미디어 모아보기'(이코노미스트: "최대 24명 대상")는 자른다. 저작권 줄 뒤에 법정 기재사항이 있으면 자르지 않는다.
const body = "이재명 대통령 국정 지지율이 31%로 급락했다. ".repeat(20) + "응답률은 12.0%, 표본오차는 ±3.1%포인트다.";
const tail = "\n\nⓒ이코노미스트(https://economist.co.kr) '내일을 위한 경제뉴스 이코노미스트' 무단 전재 및 재배포 금지\n\n브랜드 미디어\n모아보기\n현대바이오 ‘페니트리움’ 치료목적 사용승인 신청…최대 24명 대상";
assert.ok(!trimArticleTail(body + tail).text.includes("24명"));
const boxAfter = body + "\n저작권자 © 무단전재 및 재배포 금지\n이번 조사의 표본오차는 ±3.1%포인트, 응답률 12%다.";
assert.ok(trimArticleTail(boxAfter).text.includes("응답률 12%"));

// ③ '한달 전 조사에서는', '나흘 후 조사에서'는 지난 조사 시점이다.
const own = { dates: [{ year: 2026, month: 12, day: 15 }, { year: 2026, month: 12, day: 17 }] };
assert.equal(articlePeriod("반대 54%로 집계됐다. 한달 전 조사에서는 찬성 ", own)?.current, false);
assert.equal(articlePeriod("당론이 됐다. 나흘 후 조사에서 반대 ", own)?.current, false);
assert.equal(articlePeriod("3개월 전 조사에서 ", own)?.current, false);
console.log("logcheck_1218 ok");
