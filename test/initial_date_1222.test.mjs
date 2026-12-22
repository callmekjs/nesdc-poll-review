// 2026-12-22 담당자: 자동 모드에서 폴리뉴스 조사의 최초 공표로 10월 27일 글이 나옴 → 최초 공표 글 날짜 확인.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { articleTime } from "../webservice/lib/automode.mjs";

const day = ms => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10);
assert.equal(day(articleTime({ published: "2026-10-27 09:00" })), "2026-10-27");
assert.equal(day(articleTime({ published: "2026.10.27" })), "2026-10-27");
assert.equal(day(articleTime({ published: "2026년 10월 27일 오후 2시" })), "2026-10-27");
assert.equal(day(articleTime({ published: "Mon, 27 Oct 2026 10:00:00 +0900" })), "2026-10-27");
assert.equal(day(articleTime({ url: "https://news.tvchosun.com/site/data/html_dir/2026/12/21/2026122190138.html" })), "2026-12-21");
assert.equal(day(articleTime({ url: "https://www.hankyung.com/article/202612212808H" })), "2026-12-21");
// 짧은 기사 번호는 날짜로 보지 않는다(폴리뉴스 idxno 등).
assert.equal(articleTime({ url: "https://www.polinews.co.kr/news/articleView.html?idxno=20261103" }), Infinity);
assert.equal(articleTime({ url: "https://www.edaily.co.kr/News/Read?newsId=02430486645680816" }), Infinity);
assert.equal(articleTime({}), Infinity);

const server = readFileSync(new URL("../webservice/server.mjs", import.meta.url), "utf8");
assert.ok(server.includes("const time = articleTime;"), "정렬·지정일시 전 판단도 같은 날짜 읽기");
assert.ok(server.includes("time(a) < designated - DAY || time(a) > designated + 30 * DAY"), "지정일시보다 하루 넘게 앞서거나 30일 넘게 뒤면 최초 아님");
assert.ok(server.includes("if (i.article && offWindow(i.article))"), "AI가 찾은 최초 글도 날짜 확인");
assert.ok(server.includes(`a.kind === "initial" && offWindow(a) ? { ...a, kind: "citation", pastInitial: true }`), "최초 매체의 지난 회차 기사는 인용 후보로");
assert.ok(/async function pagePublished[\s\S]{0,400}assertPublicUrl/.test(server), "글 화면 시각 읽기는 공개 주소만");
console.log("initial_date_1222 ok");
