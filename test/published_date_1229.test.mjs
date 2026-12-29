// 2026-12-29 담당자 "가끔 F 공표일시가 안 나옴": 사이트마다 날짜를 두는 곳·모양이 다르다(lib/sheetrow.mjs publishedDate).
import assert from "node:assert/strict";
import { koreaDate, dateInText, publishedDate } from "../webservice/lib/sheetrow.mjs";

assert.equal(koreaDate("2026-12-04T10:52:35.0030000"), "2026-12-04", "노컷: 소수점 7자리·시간대 없음");
assert.equal(koreaDate("Wed Dec 16 09:35:01 KST 2026"), "2026-12-16");
assert.equal(koreaDate("2026.12.07 08:48:44"), "2026-12-07");
assert.equal(koreaDate("2026년 12월 7일"), "2026-12-07");
assert.equal(koreaDate("2026-12-04T23:30:00Z"), "2026-12-05", "UTC 밤은 한국 다음 날");
assert.equal(koreaDate("2026-11-20T13:41:13+09:00"), "2026-11-20");
assert.equal(koreaDate(""), "");
assert.equal(koreaDate("엉터리"), "");
// 본문 날짜: '등록일' 줄, 제목 바로 뒤 날짜(뷰스앤뉴스·JIBS)
assert.equal(publishedDate({ published_text: "박형남 기자 등록일 2026-12-07 08:38" }), "2026-12-07");
assert.equal(publishedDate({ published_text: "김민석 더욱 궁지 몰릴듯 2026-12-23 09:02:50 정치" }), "2026-12-23");
// 날짜 태그가 먼저
assert.equal(publishedDate({ published_at: "2026-12-14T10:27:20+09:00", published_text: "등록 2026.12.15" }), "2026-12-14");
// 붙여 넣은 본문: '입력' 줄이 있을 때만(조사 날짜를 공표일로 잘못 쓰지 않음)
assert.equal(publishedDate({ text: "… 입력 2026.12.16 09:30:57 수정 …" }), "2026-12-16");
assert.equal(publishedDate({ text: "2026년 12월 1일 조사에서 민주당 41%" }), "");
assert.equal(dateInText("등록 2026.12.14 10:27:20"), "2026.12.14 10:27:20");
console.log("published_date_1229 ok");
