// 2026-12-15 담당자 의견 7건(NBS 17399·리서치웰 17401·리얼미터 17402): 거짓 빨강 4(67%·33% 합·'리서치웰에 의뢰'·'500명을 넘긴'),
// 【표3-1】 제목으로 쪽 넘어 이어지는 표, 다른 조사 문단 숫자 연보라, 자동 모드 '1천12명'. 회색·빨강 → 초록만, 거짓 빨강 0.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { reviewSources } from "../webservice/lib/review.mjs";
import { sameSurveyHints } from "../webservice/lib/automode.mjs";

const load = reg => JSON.parse(gunzipSync(readFileSync(new URL(`./fixtures/fb-1215/case-${reg}.json.gz`, import.meta.url))).toString());
const nbs = load("17399"), rw = load("17401");
const run = (c, id) => reviewSources({ article: { text: c.articles[id] }, pdfs: c.pdfs, kind: "citation", siblings: [] });
const GREEN = "충족·일치";
const RED = ["수치 불일치", "내용 불일치", "누락 의심"];
const quoted = (list, q) => list.filter(f => f.article?.quote === q);
const reds = list => list.filter(f => RED.includes(f.status));

// 1) "30대의 경우 경제 정책을 잘못하고 있다는 응답이 67%, 부동산 정책은 72%" → 67%는 경제 정책 표
const jibs = run(nbs, "jibs");
for (const q of ["67%", "51%"]) {
  const f = quoted(jibs, q).find(x => x.status === GREEN);
  assert.ok(f && /경제 정책/.test(f.pdf.table), `${q} 경제 정책 표 초록`);
}
assert.equal(reds(jibs).length, 0, "JIBS 빨강 0");

// 2) "지지정당이 없거나 모름/무응답은 33%" = 없음 32 + 모름 1, 3) '과'로 이은 기관 목록의 의뢰자
const ohmy = run(nbs, "ohmy");
assert.equal(quoted(ohmy, "33%")[0].status, GREEN, "33% 합 초록");
assert.equal(ohmy.find(f => f.id === "check-requester").status, GREEN, "① 엠브레인퍼블릭과 … 실시");
assert.equal(reds(ohmy).length, 0, "오마이뉴스 빨강 0");

// 3) "뉴데일리가 리서치웰에 의뢰해"
const hankyung = run(rw, "hankyung");
assert.equal(hankyung.find(f => f.id === "check-agency").status, GREEN, "② 리서치웰에 의뢰해");
assert.equal(reds(hankyung).length, 0, "한국경제 빨강 0");

// 4) "응답자 과반으로 500명을 넘긴"은 표본 수가 아니다, 5) 【표3-1】·【표3-2】 제목 → 민주당 지지층 송영길 13.0% 초록
const dt = run(rw, "dt");
assert.ok(quoted(dt, "500명").every(f => !RED.includes(f.status)), "500명 빨강 아님");
assert.equal(quoted(dt, "13.0%")[0].status, GREEN, "13.0% 초록");
assert.ok(rw.pdfs.statistics.table_values.some(v => v.page === 22 && v.table_title === "차기지도자_여당그룹"), "【표3-2】 제목");
assert.ok(dt.filter(f => f.comparisonReason === "ambiguous_question").length <= 25, "여러 표 회색 48 → 25개 이하");
assert.ok(dt.filter(f => f.status === GREEN).length >= 85, "디지털타임스 초록 21 → 85개 이상");
// 남은 빨강은 기사 '호남권' 숫자 5개뿐(기사 값 − 괄호 증감 = PDF 값: 기사 오기로 보임, 담당자 확인용)
assert.deepEqual(reds(dt).map(f => f.article.quote).sort(), ["10.3%", "11.9%", "20.3%", "6.2%", "9.3%"].sort());

// 6) 리얼미터 문단 "진보당은 1.5%" → 다른 조사 문단(연보라), 초록·빨강 아님
const mw = run(rw, "mediawatch");
const p15 = quoted(mw, "1.5%")[0];
assert.ok(p15.scope === "other" && p15.outsidePdf && p15.status === "추가 확인 필요", "1.5% 다른 조사 연보라");
assert.equal(reds(mw).length, 0, "미디어워치 빨강 0");

// 7) 자동 모드 목록: '1천12명'·'1,012명' 모두 표본 수
assert.equal(sameSurveyHints({ agency: "(주)리얼미터", sample: "1012" }, "지난 10~11일 전국 성인 1천12명을 대상으로").sample, true);
assert.equal(sameSurveyHints({ agency: "(주)리얼미터", sample: "1012" }, "전국 1,012명").sample, true);
assert.equal(sameSurveyHints({ agency: "(주)리얼미터", sample: 1012 }, "전국 성인 2천515명").sample, false);
console.log("feedback_1215 ok");
