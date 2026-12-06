// 2026-12-06 담당자 의견(강원일보 17070): 18개 시·군 공동조사의 전체 기간 '5월 18일~23일' ↔ 태백시 등록 20~21일은 빨강 아님(회색).
// 12-03 결정 유지: 하루만 더 긴 기간('26~28일' ↔ 26~27일)은 날짜 오류로 빨강.
import assert from "node:assert/strict";
import { reviewSources } from "../webservice/lib/review.mjs";

const reg = days => ({ registration: { pages: [{ method: "text", words: [], text: `등록번호 1 조사의뢰자 테스트일보 조사기관명 테스트리서치 공동조사기관명 없음 조사일시 ${days} 조사일수 2일 표본의 크기 전체 503 조사방법 무선 전화면접` }] } });
const dateOf = (text, pdfs) => reviewSources({ article: { text }, pdfs, kind: "citation" }).find(f => f.id === "check-date");

const wide = dateOf("테스트리서치가 테스트일보 의뢰로 2026년 5월 18일~23일 503명을 대상으로 조사했다.", reg("2026-05-20 10 시 00 분 ~ 20 시 57 분 조사일시 2026-05-21 10 시 00 분 ~ 19 시 41 분"));
assert.equal(wide.status, "추가 확인 필요", wide.detail);
assert.match(wide.detail, /공동조사의 전체 기간/);

const oneDay = dateOf("테스트리서치가 테스트일보 의뢰로 지난 2026년 11월 26~28일 503명을 대상으로 조사했다.", reg("2026-11-26 10 시 00 분 ~ 20 시 00 분 조사일시 2026-11-27 10 시 00 분 ~ 19 시 00 분"));
assert.equal(oneDay.status, "수치 불일치", oneDay.detail);
console.log("joint_date_1206 ok");
